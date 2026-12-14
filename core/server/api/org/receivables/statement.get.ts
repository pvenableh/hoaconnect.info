/**
 * GET /api/org/receivables/statement?orgId=&unitId= | &memberId=&from=&to= —
 * the rows `buildStatement` turns into an account statement, plus the
 * statement itself (docs/spec-receivables.md §3, §4, Decided 9). A caller with
 * receivables read sees any unit or household. Any other active member sees
 * only their own: charges where they are the member and the allocation rows
 * of their own membership (credit included). Asking for someone else's
 * household is a 403; a unit shows just their own charges on it.
 *
 * One Directus request (readItemsBatch): the shared specs, the charges (not
 * draft), the approved waivers, every allocation row for the subject with the payment's
 * method and reference, and for a unit its number. Who the caller is decides
 * which of those rows are kept; nothing is returned until it is known.
 * `from` defaults to January 1 of this year, `to` to today. The payment's
 * method and reference are read only once the receivables fields exist
 * (RECEIVABLES_FIELDS=1); before that every line says "Payment".
 *
 * Each charge carries its `amount_paid`: a charge paid before payments were
 * split into allocation rows shows that payment as its own line, so the
 * statement's closing matches aging for the same household and day, apart
 * from held credit.
 *
 * An owner's statement of their own account for a period ending today or later
 * also carries `balance`, the three balance lines (spec-payments-owner §5A.4).
 * A household's statement (the owner's own, or one staff who may record
 * payments read: Copy Pay Link's access) carries `payLink` while it owes
 * anything today (spec-pay-link §8.2). Staff who only read get no link.
 */
import { planMovesOf, waiversOf } from "#core/shared/money/my-account";
import { buildStatement, type AllocRow, type StatementCharge, type StatementFee } from "#core/shared/receivables/statement";
import { ownerBalanceFromRows, type LeadLink } from "#core/shared/money/owner-balance";
import type { PendingTx } from "#core/shared/money/my-account";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { isStripeLiveMode } from "#core/server/utils/stripe";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { fromStart } from "#core/shared/money/statement-period";
import { statementPayLink } from "#core/server/utils/statement-pay-link";

export default defineEventHandler(async (event) => {
  const { orgId, userId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const memberParam = queryId(q.memberId, "memberId");
  const unitId = queryId(q.unitId, "unitId");
  if (memberParam && unitId) throw createError({ statusCode: 400, message: "Pass memberId or unitId, not both." });
  const today = todayDay();
  const from = queryDay(q.from, "from") ?? `${today.slice(0, 4)}-01-01`;
  const to = queryDay(q.to, "to") ?? today;
  if (from > to) throw createError({ statusCode: 400, message: "from is after to." });

  // With no subject the read is the caller's own household: a manager gets a 400 below.
  const org = { organization: { _eq: orgId } };
  const subject = unitId
    ? { unit: { _eq: unitId } }
    : memberParam
      ? { member: { _eq: memberParam } }
      : { member: { user: { _eq: userId } } };
  const allocSubject = unitId
    ? {
        _or: [
          { payment_request: { unit: { _eq: unitId } } },
          { payment_request: { _null: true }, member: { units: { unit_id: { _eq: unitId } } } },
        ],
      }
    : memberParam
      ? { member: { _eq: memberParam } }
      : { member: { user: { _eq: userId } } };

  // The balance lines are the caller's household only; asked for with the rest so it costs no second read.
  const wantsBalance = !unitId && to >= today;
  const batch = await readBatchWithLead<string>(readItemsBatch, {
    ...receivablesSpecs(orgId),
    charges: {
      collection: "payment_requests",
      // Canceled ones too: a full waiver cancels its charge, and the statement shows both.
      fields: [...CHARGE_FIELDS, "source_id"],
      filter: { ...org, status: { _nin: ["draft"] }, ...subject },
      sort: ["due_date", "date_created"],
      limit: -1,
    },
    allocations: {
      collection: "payment_allocations",
      fields: [
        "id", "kind", "payment_request", "fund", "member", "amount", "date", "refund_ref", "transaction.id",
        ...(receivablesFieldsOn() ? ["transaction.method", "transaction.reference", "transaction.notes"] : []),
        // The owner's processing fee.
        "transaction.convenience_fee",
      ],
      filter: { ...org, ...allocSubject },
      sort: ["date"],
      limit: -1,
    },
    // An approved waiver shows as its own line (spec-payments-owner §5.1, D-15).
    waivers: {
      collection: "money_approvals",
      fields: ["charge", "kind", "state", "amount", "decided_at"],
      filter: { ...org, kind: { _eq: "waive" }, state: { _eq: "approved" }, charge: subject },
      limit: -1,
    },
    // What an approved payment plan moved off a charge shows as its own line (7.1b).
    plans: {
      collection: "payment_plans",
      fields: ["id", "approved_at", "moved"],
      filter: {
        ...org,
        status: { _in: ["active", "paid_off", "ended"] },
        ...(unitId ? { unit: { _eq: unitId } } : memberParam ? { member: { _eq: memberParam } } : { member: { user: { _eq: userId } } }),
      },
      limit: -1,
    },
    ...(unitId ? { unit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { id: { _eq: unitId }, ...org }, limit: 1 } } : {}),
    // A test community's statement says so (spec-payments-exact §7); in this same request.
    paymentsMode: { collection: "hoa_organizations", fields: ["payments_test_mode", "books_start_date"], filter: { id: { _eq: orgId } }, limit: 1 },
    // A household's pending payments: the balance lines, and whether the pay link is offered.
    ...(!unitId
      ? {
          pending: {
            collection: "payment_transactions",
            fields: ["id", "status", "member", "amount", "convenience_fee", "date_created", "pending_since", "payment_request", "metadata"],
            filter: { ...org, status: { _eq: "pending" }, ...(memberParam ? { member: { _eq: memberParam } } : { member: { user: { _eq: userId } } }) },
            limit: 200,
          },
        }
      : {}),
  }, orgId, ["cdc_since", "status"]);
  const read = batch.read as Record<string, any[]>;
  const { access, ownMemberId } = await receivablesViewer(event, orgId, read, { owner: true });

  if (ownMemberId && memberParam && memberParam !== ownMemberId) {
    throw createError({ statusCode: 403, message: "You can only download your own statement." });
  }
  if (!ownMemberId && !memberParam && !unitId) throw createError({ statusCode: 400, message: "Pass memberId or unitId." });

  const funds = fundContext(read.funds ?? []);
  const mine = (m: unknown) => !ownMemberId || idOf(m) === ownMemberId;
  const charges: StatementCharge[] = (read.charges as any[])
    .filter((c) => mine(c.member))
    .map((c) => ({
      id: String(c.id),
      title: c.title ?? null,
      amount: c.amount,
      fundId: idOf(c.fund),
      dueDate: c.due_date ?? null,
      createdAt: c.date_created ?? null,
      status: c.status ?? null,
      memberId: idOf(c.member),
      memberName: c.member ? memberName(c.member) : null,
      unitId: idOf(c.unit),
      amountPaid: c.amount_paid,
      paidAt: c.paid_at ?? null,
      requestType: c.request_type ?? null,
      description: c.description ?? null,
      source: c.source ?? null,
      sourceId: c.source_id ?? null,
    }));
  const allocations: AllocRow[] = (read.allocations as any[])
    .filter((a) => mine(a.member))
    .map((a) => ({
      kind: a.kind,
      chargeId: idOf(a.payment_request),
      fundId: idOf(a.fund),
      amount: a.amount,
      date: String(a.date ?? "").slice(0, 10),
      transactionId: idOf(a.transaction),
      method: a.transaction?.method ?? null,
      reference: a.transaction?.reference ?? null,
      refundRef: a.refund_ref ?? null,
      note: a.transaction?.method === "credit_memo" ? (a.transaction.notes ?? null) : null,
    }));

  // One fee line per payment, on the day of its first payment row.
  const fees: StatementFee[] = [];
  const feeSeen = new Set<string>();
  for (const a of read.allocations as any[]) {
    const tx = idOf(a.transaction);
    if (!tx || feeSeen.has(tx) || !mine(a.member) || a.kind === "refund") continue;
    feeSeen.add(tx);
    if (Number(a.transaction?.convenience_fee) > 0) {
      fees.push({ transactionId: tx, date: String(a.date ?? "").slice(0, 10), amount: a.transaction.convenience_fee, method: a.transaction?.method ?? null, reference: a.transaction?.reference ?? null });
    }
  }

  let subjectOut: { kind: "unit" | "member"; id: string; name: string };
  if (unitId) {
    const u = read.unit?.[0];
    if (!u) throw createError({ statusCode: 404, message: "No such unit in this community." });
    subjectOut = { kind: "unit", id: unitId, name: u.unit_number ? `Unit ${u.unit_number}` : "Unit" };
  } else {
    const id = ownMemberId ?? memberParam!;
    const m = (read.members ?? []).find((x: any) => String(x.id) === id);
    if (!m) throw createError({ statusCode: 404, message: "No such member in this community." });
    subjectOut = { kind: "member", id, name: memberName(m) };
  }

  const owing = unitId
    ? null
    : ownerBalanceFromRows(
        {
          charges,
          allocations,
          pending: ((read.pending ?? []) as Array<PendingTx & { member?: unknown }>).filter((t) => mine(t.member)),
          quickbooks: batch.lead ? ((batch.link ?? {}) as LeadLink) : null,
          operatingFundId: funds.operatingId,
        },
        { today, now: new Date().toISOString() },
      );
  const balance = wantsBalance && ownMemberId ? owing : null;

  const waivers = [...waiversOf((read.waivers ?? []) as any[], charges), ...planMovesOf((read.plans ?? []) as any[], charges)];
  // A period from before the community's start date is read from it (D-77).
  const period = fromStart(from, to, ((read as any).paymentsMode ?? [])[0]?.books_start_date, today);
  const statement = buildStatement({ charges, allocations, fees, waivers, from: period.from, to: period.to, operatingFundId: funds.operatingId });
  // None for a unit's statement: it may hold more than one household.
  const mayLink = !!ownMemberId || access.canRecord;
  const payLink = owing && !batch.lead && mayLink ? await statementPayLink(orgId, subjectOut.id, owing.leftCents) : null;
  return {
    subject: subjectOut,
    from: period.from,
    to: period.to,
    startNote: period.note,
    operatingFundId: funds.operatingId,
    fundNames: Object.fromEntries(funds.names),
    statement,
    ...(balance ? { balance } : {}),
    ...(payLink ? { payLink } : {}),
    // Stripe test mode: no real money moved through this community's payments.
    testMode: modeOfOrg(((read as any).paymentsMode ?? [])[0], isStripeLiveMode()) === "test",
  };
});
