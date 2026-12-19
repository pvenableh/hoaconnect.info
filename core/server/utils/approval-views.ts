/**
 * What the Approvals page reads (docs/spec-money-approvals.md): each
 * approval with its subject, the rule's view now, who has decided, who it
 * waits on, who is excluded, and `canDecide` for the caller. `canDecide` is
 * for showing the buttons only: POST .../decide checks the rule again and
 * never reads it from the client.
 *
 * Reads never write. An open approval whose board changed under it reads as
 * it is stored until the board change settles it (resettleCommunity).
 */
import type { Seat } from "#core/shared/money/approval-rule";
import { HOA_ADMIN_OFFICE, OFFICE_LABELS, progressLabel } from "#core/shared/money/approval-rule";
import { readItems } from "@directus/sdk";
import { openLateFeesTotal, type LateFeeFacts } from "#core/shared/money/charge-corrections";
import { namesByUser } from "#core/shared/members/display-name";
import { adjustmentOf, openingDocumentLabel, openingPhraseOf } from "#core/shared/money/opening";
import { batchAmount, batchHomes, batchPhrase, openingBatchOf } from "#core/shared/money/paid-ahead";
import { openingBatchLines } from "#core/shared/money/opening-balances";
import { creditAskOf, creditPhrase, refundAskOf, refundPhrase } from "./approval-execute";

const person = (id: string, names: Map<string, string>, seats: readonly Seat[]) => {
  const { label } = officeLabelOf(seats, id);
  return { userId: id, name: names.get(id) ?? "A board member", office: label };
};

async function gatherByIds(orgId: string, approvals: ApprovalRow[], seatsArg?: readonly Seat[]): Promise<Gathered> {
  // Every read below depends only on the approvals and the org, never on each
  // other, so they go out in one round trip. The names of the people already
  // known (requesters, exclusions, seats) ride in that trip too; only a
  // decider outside them needs a second read, after the decisions.
  const expenseIds = [...new Set(approvals.map((a) => a.expense).filter((x): x is string => !!x))];
  // A waiver's charge names a household: these routes are money:read only
  // (every board seat, admins), the people who read the charges already.
  const chargeIds = [...new Set(approvals.map((a) => a.charge).filter((x): x is string => !!x))];
  const transferIds = [...new Set(approvals.map((a) => a.transfer).filter((x): x is string => !!x))];
  const openingIds = [...new Set(approvals.map((a) => a.opening_adjustment).filter((x): x is string => !!x))];
  const householdIds = [
    ...new Set(approvals.flatMap((a) => (a.kind === "move" ? [a.proposed?.member, a.proposed?.from_member] : [])).filter((x): x is string => !!x)),
  ];
  const seatsRead = seatsArg ? Promise.resolve(seatsArg) : loadCurrentSeats(orgId);
  const known = new Set<string>();
  for (const a of approvals) {
    if (a.requested_by) known.add(a.requested_by);
    a.excluded.forEach((u) => known.add(u));
  }
  const knownNames = seatsRead.then((rows) => {
    const ids = new Set(known);
    rows.forEach((s) => ids.add(s.userId));
    return namesFor(orgId, ids).then((names) => ({ ids, names }));
  });
  const askedIds = approvals.filter((a) => a.kind === "credit" || a.kind === "refund").map((a) => a.id);
  const [seats, decisions, expenses, charges, feesByCharge, households, transfers, openings, first, askedRows] = await Promise.all([
    seatsRead,
    loadDecisions(approvals.map((a) => a.id)),
    expenseIds.length
      ? getTypedDirectus()
          .request(
            readItems("payment_expenses", {
              filter: { id: { _in: expenseIds }, organization: { _eq: orgId } } as any,
              fields: ["id", "title", "vendor", "amount", "status", "category", "paid_without_approval", "expense_date"] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
    chargeIds.length
      ? getTypedDirectus()
          .request(
            readItems("payment_requests", {
              filter: { id: { _in: chargeIds }, organization: { _eq: orgId } } as any,
              fields: ["id", "title", "amount", "amount_remaining", "status", "member.first_name", "member.last_name", "member.email"] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
    // A full waiver takes its charge's unpaid late fees; a move names both households.
    lateFeesOf(orgId, chargeIds),
    householdIds.length
      ? getTypedDirectus()
          .request(
            readItems("hoa_members", {
              filter: { id: { _in: householdIds }, organization: { _eq: orgId } } as any,
              fields: ["id", "first_name", "last_name", "email"] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
    // A transfer names two funds, not a household.
    transferIds.length
      ? getTypedDirectus()
          .request(
            readItems("fund_transfers" as any, {
              filter: { id: { _in: transferIds }, organization: { _eq: orgId } } as any,
              fields: ["id", "organization", "amount", "reason", "status", "kind", "from_fund.name", "to_fund.name"] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
    // An opening adjustment names a fund or a household (4.11).
    openingIds.length
      ? getTypedDirectus()
          .request(
            readItems("opening_adjustments" as any, {
              filter: { id: { _in: openingIds }, organization: { _eq: orgId } } as any,
              fields: [...OPENING_SUBJECT] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
    knownNames,
    // A credit names a household, a refund its payment (4.4a).
    askedIds.length
      ? getTypedDirectus()
          .request(
            readItems("money_approvals" as any, {
              filter: { id: { _in: askedIds }, organization: { _eq: orgId } } as any,
              fields: ["id", ...ASKED_NESTED] as any,
              limit: -1,
            })
          )
          .then((r) => ((r ?? []) as any[]))
      : Promise.resolve([] as any[]),
  ]);
  const expenseById = new Map(expenses.map((e) => [String(e.id), e]));
  const chargeById = new Map(charges.map((c) => [String(c.id), c]));
  const householdName = new Map(households.map((m) => [String(m.id), chargeHousehold(m)]));

  const stray = new Set<string>();
  for (const list of decisions.values()) for (const d of list) if (d.decided_by && !first.ids.has(d.decided_by)) stray.add(d.decided_by);
  const names = stray.size ? new Map([...first.names, ...(await namesFor(orgId, stray))]) : first.names;

  const transferById = new Map(transfers.map((t) => [String(t.id), t]));
  const openingById = new Map(openings.map((o) => [String(o.id), o]));
  return { seats, decisions, expenseById, chargeById, transferById, openingById, askedById: askedOf(askedRows, orgId), feesByCharge, householdName, names };
}

/** The same facts from `readApprovalList`; only a full waiver's late fees still need a read of their own. */
async function gatherFromList(approvals: ApprovalRow[], list: ApprovalList): Promise<Gathered> {
  const fullWaiverCharges = [...new Set(approvals.filter((a) => a.kind === "waive" && a.amount == null).map((a) => a.charge).filter((x): x is string => !!x))];
  const feesByCharge = new Map(fullWaiverCharges.flatMap((c) => (list.owedLateFees.has(c) ? [[c, list.owedLateFees.get(c)!] as const] : [])));
  const householdName = new Map(list.members.map((m) => [String(m.id), chargeHousehold(m)]));
  const names = namesByUser(list.members.filter((m) => !!m.user));
  return { seats: list.seats, decisions: list.decisions, expenseById: list.expenseById, chargeById: list.chargeById, transferById: list.transferById, openingById: list.openingById, askedById: list.askedById, feesByCharge, householdName, names };
}

/** Everything `describeApprovals` reads besides the approvals themselves. */
interface Gathered {
  seats: readonly Seat[];
  decisions: Map<string, DecisionRow[]>;
  expenseById: Map<string, any>;
  chargeById: Map<string, any>;
  transferById: Map<string, any>;
  openingById: Map<string, any>;
  askedById: Map<string, { member: any | null; transaction: any | null }>;
  feesByCharge: Map<string, LateFeeFacts[]>;
  householdName: Map<string, string | null>;
  names: Map<string, string>;
}

const EXPENSE_NESTED = [
  "expense.id", "expense.organization", "expense.title", "expense.vendor", "expense.amount", "expense.status",
  "expense.category", "expense.paid_without_approval", "expense.expense_date",
] as const;
const CHARGE_NESTED = [
  "charge.id", "charge.organization", "charge.title", "charge.amount", "charge.amount_remaining", "charge.status",
  "charge.member.first_name", "charge.member.last_name", "charge.member.email",
] as const;
/** An opening adjustment's fields, read on its own or nested under its approval (4.11). */
const OPENING_SUBJECT = [
  "id", "organization", "kind", "amount", "fees_amount", "year", "reason", "document", "status", "past_year", "client_key", "fund.name", "member.first_name", "member.last_name", "member.email",
] as const;
const OPENING_NESTED = OPENING_SUBJECT.map((f) => `opening_adjustment.${f}`);
/** A credit's household and a refund's payment (4.4a). */
const ASKED_NESTED = [
  "member.id", "member.organization", "member.first_name", "member.last_name", "member.email",
  "transaction.id", "transaction.organization", "transaction.amount", "transaction.last4", "transaction.stripe_payment_method",
  "transaction.date_created", "transaction.member.first_name", "transaction.member.last_name", "transaction.member.email",
] as const;

/** The credit's household and the refund's payment of each approval row, only when they are the community's own. */
function askedOf(raw: readonly any[], orgId: string): Map<string, { member: any | null; transaction: any | null }> {
  const own = (x: any) => (x && typeof x === "object" && String(x.organization?.id ?? x.organization ?? "") === orgId ? x : null);
  const out = new Map<string, { member: any | null; transaction: any | null }>();
  for (const r of raw) {
    const member = own(r.member);
    const transaction = own(r.transaction);
    if (member || transaction) out.set(String(r.id), { member, transaction });
  }
  return out;
}

/** What the queue shows of a credit or a refund: the phrase, the lines, and how carrying it out went. */
function askedSubject(a: ApprovalRow, asked: { member: any | null; transaction: any | null }) {
  const amountCents = Math.round((Number(a.amount) || 0) * 100);
  const execution = {
    executedAt: a.executed_at ?? null,
    error: typeof a.execution?.error === "string" ? (a.execution.error as string) : null,
    stripeRefundId: typeof a.execution?.stripeRefundId === "string" ? (a.execution.stripeRefundId as string) : null,
  };
  if (a.kind === "credit") {
    const household = chargeHousehold(asked.member) ?? "a household";
    return {
      type: "credit" as const,
      id: a.id,
      memberId: asked.member ? String(asked.member.id) : null,
      household,
      phrase: creditPhrase(amountCents, household),
      amount: amountCents / 100,
      applyNow: creditAskOf(a.lines).applyNow,
      execution,
    };
  }
  const t = asked.transaction;
  const household = chargeHousehold(t?.member) ?? "a household";
  const ask = refundAskOf(a.lines);
  return {
    type: "refund" as const,
    id: a.id,
    transactionId: t ? String(t.id) : null,
    household,
    phrase: refundPhrase(amountCents, household, t ?? {}),
    amount: amountCents / 100,
    lines: ask?.lines ?? [],
    feeCents: ask?.feeCents ?? 0,
    execution,
  };
}
const TRANSFER_NESTED = [
  "transfer.id", "transfer.organization", "transfer.amount", "transfer.reason", "transfer.status", "transfer.kind", "transfer.from_fund.name", "transfer.to_fund.name",
] as const;

/** What the list route starts from the org alone, in one round trip (see `readApprovalList`). */
export interface ApprovalList {
  rows: ApprovalRow[];
  seats: Seat[];
  decisions: Map<string, DecisionRow[]>;
  expenseById: Map<string, any>;
  chargeById: Map<string, any>;
  transferById: Map<string, any>;
  openingById: Map<string, any>;
  /** A credit's household and a refund's payment, by approval (4.4a). */
  askedById: Map<string, { member: any | null; transaction: any | null }>;
  members: any[];
  /** Late fees with something still owed, by charge: a full waiver's cost, read without waiting for its charge. */
  owedLateFees: Map<string, LateFeeFacts[]>;
}

/**
 * The approvals, every decision, every membership with its board terms, each
 * approval's expense/charge subject and the late fees still owed, all started
 * at once from the org: none of them needs another's answer. They go as ONE
 * request (readItemsBatch, GraphQL): Directus spends ~40ms of CPU on each
 * authenticated request and serves them in turn, so four REST reads take
 * ~230ms where one batch takes ~105ms.
 * The subjects ride in the approvals read as nested fields; the decisions are
 * filtered by their approval's community instead of by id; the names, the
 * households and the board seats (`seatsOfMembers`, loadCurrentSeats' rule)
 * come from one read of the community's memberships, whose `role` also lets
 * the route answer money:read without reads of its own (moneyReadFromList).
 * `describeApprovals` picks out what the page shows.
 */
export async function readApprovalList(orgId: string, approvalFilter: Record<string, unknown>): Promise<ApprovalList> {
  const read = await readItemsBatch({
    approvals: {
      collection: "money_approvals",
      filter: { organization: { _eq: orgId }, ...approvalFilter },
      fields: [...APPROVAL_FIELDS, ...EXPENSE_NESTED, ...CHARGE_NESTED, ...TRANSFER_NESTED, ...OPENING_NESTED, ...ASKED_NESTED],
      sort: ["-date_created"],
      limit: -1,
    },
    decisions: {
      collection: "money_approval_decisions",
      filter: orgDecisionsFilter(orgId, approvalFilter),
      fields: DECISION_FIELDS,
      sort: ["date_created"],
      limit: -1,
    },
    // The seats and the money:read answer come from these rows.
    members: orgMembersSpec(orgId),
    lateFees: { collection: "payment_requests", filter: owedLateFeesFilter(orgId), fields: LATE_FEE_FIELDS, limit: -1 },
  });
  const raw = read.approvals;
  const members = read.members;
  const decisions = decisionsByApproval(read.decisions);
  const owedLateFees = lateFeesByCharge(read.lateFees);
  const seats = seatsOfMembers(members, orgId);
  // The subject must be the community's own, as the id-filtered reads required.
  const expenseById = new Map<string, any>();
  const chargeById = new Map<string, any>();
  const transferById = new Map<string, any>();
  const openingById = new Map<string, any>();
  for (const r of raw) {
    const o = r.opening_adjustment && typeof r.opening_adjustment === "object" ? r.opening_adjustment : null;
    if (o && String(o.organization?.id ?? o.organization ?? "") === orgId) openingById.set(String(o.id), o);
    const e = r.expense && typeof r.expense === "object" ? r.expense : null;
    if (e && String(e.organization?.id ?? e.organization ?? "") === orgId) expenseById.set(String(e.id), e);
    const c = r.charge && typeof r.charge === "object" ? r.charge : null;
    if (c && String(c.organization?.id ?? c.organization ?? "") === orgId) chargeById.set(String(c.id), c);
    const t = r.transfer && typeof r.transfer === "object" ? r.transfer : null;
    if (t && String(t.organization?.id ?? t.organization ?? "") === orgId) transferById.set(String(t.id), t);
  }
  const rows = raw.map(normaliseApproval).filter((a) => a.organization === orgId);
  return { rows, seats, decisions, expenseById, chargeById, transferById, openingById, askedById: askedOf(raw, orgId), members, owedLateFees };
}

export async function describeApprovals(
  orgId: string,
  approvals: ApprovalRow[],
  userId: string | null,
  seatsArg?: readonly Seat[],
  list?: ApprovalList
) {
  const g = list ? await gatherFromList(approvals, list) : await gatherByIds(orgId, approvals, seatsArg);
  const { seats, decisions, expenseById, chargeById, transferById, openingById, askedById, feesByCharge, householdName, names } = g;
  // Payment plans are read only when the list holds one (7.1b).
  const plans = approvals.some((a) => a.kind === "plan") ? await (await import("./payment-plans")).planSubjectsFor(orgId, approvals) : null;
  // An opening list's lines, home by home, so the board sees what it approves: read only when the list holds one.
  const batchIds = approvals.filter((a) => a.kind === "opening" && openingBatchOf(a.lines)).map((a) => a.id);
  const batchLines = new Map<string, any[]>();
  if (batchIds.length) {
    const rows = ((await getTypedDirectus()
      .request(
        readItems("opening_adjustments" as any, {
          filter: { approval: { _in: batchIds }, organization: { _eq: orgId } } as any,
          fields: ["approval", "amount", "fees_amount", "reason", "fund.name", "unit.unit_number", "member.first_name", "member.last_name"] as any,
          limit: -1,
        })
      )
      .catch(() => [])) ?? []) as any[];
    for (const r of rows) {
      const id = String(r.approval?.id ?? r.approval ?? "");
      batchLines.set(id, [...(batchLines.get(id) ?? []), r]);
    }
  }
  // A one-seat board's credit waits on the HOA Admins (Decided 13); the list read has them already.
  const standIns = list ? hoaAdminIdsOf(list.members) : await loadStandIns(orgId, approvals, seats);

  return approvals.map((a) => {
    const own = decisions.get(a.id) ?? [];
    const view = readViewOf(a, seats, own, standIns);
    const e = a.expense ? expenseById.get(a.expense) : null;
    const c = a.charge ? chargeById.get(a.charge) : null;
    const t = a.transfer ? transferById.get(a.transfer) : null;
    const o = a.opening_adjustment ? openingById.get(a.opening_adjustment) : null;
    const asked = a.kind === "credit" || a.kind === "refund" ? askedById.get(a.id) ?? null : null;
    return {
      id: a.id,
      kind: a.kind,
      round: a.round,
      state: view.state,
      mode: view.mode,
      needed: view.needed,
      approvals: view.approvals,
      rejections: view.rejections,
      remaining: view.remaining,
      progress: progressLabel(view),
      smallBoard: view.smallBoard,
      adminStandIn: view.adminStandIn,
      reason: a.reason,
      date_created: a.date_created,
      decided_at: a.decided_at,
      requested_by: a.requested_by ? { userId: a.requested_by, name: names.get(a.requested_by) ?? "Someone" } : null,
      excluded: a.excluded.map((u) => ({ userId: u, name: names.get(u) ?? "Someone" })),
      waiting_on: view.waitingOn.map((u) => ({
        ...person(u, names, seats),
        ...(view.adminStandIn ? { office: OFFICE_LABELS[HOA_ADMIN_OFFICE]! } : {}),
      })),
      decisions: own.map((d) => ({
        id: d.id,
        decision: d.decision,
        note: d.note,
        date_created: d.date_created,
        office: OFFICE_LABELS[d.office ?? ""] ?? null,
        name: d.decided_by ? names.get(d.decided_by) ?? "A board member" : "A former board member",
      })),
      subject: a.kind === "plan"
        ? plans?.get(a.id) ?? null
        : asked
        ? askedSubject(a, asked)
        : o
        ? (() => {
            const adj = adjustmentOf(o);
            const household = o.member && typeof o.member === "object" ? chargeHousehold(o.member) : null;
            // A batch (PB.A's paid-ahead credits, PB.7's balances brought forward) is one approval for the whole list.
            const batch = openingBatchOf(a.lines);
            return {
              type: "opening" as const,
              id: adj.id,
              kind: adj.kind,
              phrase: batch ? batchPhrase(batch, null) : openingPhraseOf(adj, { fund: o.fund?.name ?? null, household }),
              amount: batch ? batchAmount(batch) / 100 : (adj.amountCents + adj.feesCents) / 100,
              ...(batch ? { homes: batchHomes(batch), lines: openingBatchLines(batchLines.get(a.id) ?? []) } : {}),
              reason: adj.reason,
              documentId: adj.documentId,
              documentLabel: openingDocumentLabel(adj),
              status: adj.status,
            };
          })()
        : t
        ? {
            type: "transfer" as const,
            id: String(t.id),
            transferKind: t.kind === "bank_move" ? ("bank_move" as const) : ("fund_move" as const),
            from: t.from_fund?.name ?? null,
            to: t.to_fund?.name ?? null,
            amount: t.amount == null ? null : Number(t.amount),
            reason: t.reason ?? null,
            status: t.status ?? null,
          }
        : e
        ? {
            type: "expense" as const,
            id: String(e.id),
            title: e.title ?? "",
            vendor: e.vendor ?? null,
            amount: e.amount == null ? null : Number(e.amount),
            status: e.status ?? null,
            paid_without_approval: e.paid_without_approval === true,
          }
        : c
          ? {
              type: "charge" as const,
              id: String(c.id),
              title: c.title ?? "",
              amount: c.amount == null ? null : Number(c.amount),
              amount_remaining: c.amount_remaining == null ? null : Number(c.amount_remaining),
              status: c.status ?? null,
              household: chargeHousehold(c.member),
              // A partial waiver's cut; null for all that remains.
              waive_amount: a.kind === "waive" ? a.amount : null,
              // What a full waiver would take with it, as it stands now.
              late_fees: a.kind === "waive" && a.amount == null ? openLateFeesTotal({ lateFees: feesByCharge.get(String(c.id)) ?? [] }) : 0,
              move:
                a.kind === "move"
                  ? {
                      from: householdName.get(a.proposed?.from_member ?? "") ?? null,
                      to: householdName.get(a.proposed?.member ?? "") ?? null,
                    }
                  : null,
            }
          : null,
      canDecide: callerCanDecide(a, view, userId),
    };
  });
}

export type ApprovalItem = Awaited<ReturnType<typeof describeApprovals>>[number];
