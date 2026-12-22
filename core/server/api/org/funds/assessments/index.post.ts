/**
 * POST /api/org/funds/assessments — publish a special assessment
 * (docs/spec-funds.md §4, Q8). Admins only. Body: { orgId, key, purpose,
 * totalAmount, split_method, co_owner_split?, installments, fund: { id } | { name, project? } }.
 *
 * The fund is an open `special_assessment` fund of the community, or a new one
 * (kind special_assessment, target = the total). Anything else is refused with
 * 400 before a write. The charges are exactly the preview's (`buildPlan`):
 * request_type assessment, source manual, in the fund, written in one create
 * and authored in one second write. `key` is the client's idempotency key,
 * stored as the charges' `source_id`: a repeat with the same key writes
 * nothing and answers `replayed: true`. Two publishes racing past that check
 * are told apart by `payment_requests.dedupe_key` (FUNDS_DEDUPE_KEYS=1,
 * core/shared/funds/dedupe.ts): the loser's create is refused, and it answers
 * as a replay. The ledger entry names no household.
 *
 * Florida with PAYMENT_OPTIONS=1: `notice` is required (422) and kept on the
 * fund (core/shared/funds/florida.ts). Without the flag it is not stored.
 */
import { deleteItem, readItems, updateItem } from "@directus/sdk";
import { buildSpecialAssessmentPublishedEntry } from "#core/shared/ledger/entries";
import { createManyAs } from "#core/server/utils/create-as";
import { notifyChargesPosted } from "#core/server/utils/payment-notify";
import { refuseNotOurs } from "#core/server/utils/quickbooks";
import { readFundRules } from "#core/server/utils/fund-rules";
import { noticeRefusal } from "#core/shared/funds/florida";
import { localIsoDate } from "#core/shared/org-timezone";
import { assessmentDedupeKey, fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";

const refuse = (statusCode: number, message: string) => createError({ statusCode, message });
const idOf = (v: any): string => String(v?.id ?? v ?? "");

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = publishAssessmentBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw refuse(400, parsed.error.issues[0]?.message ?? "Check the form.");
  const body = parsed.data;
  const { orgId } = body;
  const admin = await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "funds");

  // Charges already published under this key (the client's idempotency key).
  const priorQuery = {
    collection: "payment_requests",
    fields: ["id", "fund"],
    filter: { organization: { _eq: orgId }, source: { _eq: "manual" }, source_id: { _eq: body.key } },
    limit: -1,
  };
  const dedupe = fundsDedupeKeysOn();
  const { rows, chargeOwner } = await readAssessmentRowsWithLead(orgId, {
    funds: { collection: "finance_funds", fields: [...FUND_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["sort", "name"], limit: -1 },
    prior: priorQuery,
  });
  const funds = rows.funds!;

  if (rows.prior!.length) {
    const fundId = idOf((rows.prior![0] as any).fund);
    return { replayed: true, fund: fundOut(funds.find((f) => f.id === fundId) ?? { id: fundId }), created: rows.prior!.length, recorded: true };
  }

  // QuickBooks leads: its invoices are the assessment (spec-quickbooks.md Q6). A replay above books nothing, so it still answers.
  refuseNotOurs(chargeOwner, "charge");

  // Everything that can be refused, before the first write.
  const rules = await readFundRules(orgId);
  const noNotice = noticeRefusal(rules.law, body.notice as Parameters<typeof noticeRefusal>[1], localIsoDate("America/New_York", new Date()));
  if (noNotice) throw refuse(422, noNotice);
  const assessment_notice = rules.on && body.notice ? { sent_on: body.notice.sent_on, how: body.notice.how, meeting_on: body.notice.meeting_on ?? null } : null;
  const target = body.fund;
  let existing: any = null;
  if ("id" in target) {
    existing = funds.find((f) => f.id === target.id && (idOf(f.organization) || orgId) === orgId);
    if (!existing) throw refuse(400, "That fund isn't in this community.");
    if (existing.status === "closed") throw refuse(400, `The ${existing.name} fund is closed.`);
    if (existing.kind !== "special_assessment") throw refuse(400, `The ${existing.name} fund isn't a special assessment fund.`);
  } else {
    const named = target as { name: string; project?: string | null };
    if (fundNameTaken(funds, named.name)) throw refuse(409, "Another active fund has that name.");
    await assertProjectInOrg(orgId, named.project);
  }
  const plan = buildPlan(rows, body);
  if (!plan.charges.length) throw refuse(400, "No unit in this community has an owner to bill.");

  const fund =
    existing ??
    (await createAs(
      "finance_funds",
      {
        organization: orgId, name: "name" in target ? target.name : "", kind: "special_assessment", status: "active", owner_visible: true,
        ...(assessment_notice ? { assessment_notice } : {}),
        purpose: body.purpose, target_amount: body.totalAmount, project: ("project" in target ? target.project : null) ?? null, opening_balance: 0,
      },
      admin.userId,
      { query: { fields: [...FUND_FIELDS] } }
    ));

  if (existing && assessment_notice) {
    await getTypedDirectus().request(updateItem("finance_funds" as never, fund.id as never, { assessment_notice } as never));
  }
  const many = plan.installments.length > 1;
  let posted: unknown[];
  try {
    posted = await createManyAs(
      "payment_requests",
      plan.charges.map((c) => ({
        organization: orgId,
        member: c.memberId,
        unit: c.unitId,
        request_type: "assessment",
        title: many ? `${body.purpose} (${c.installment} of ${c.installments})` : body.purpose,
        amount: c.amountCents / 100,
        amount_paid: 0,
        amount_remaining: c.amountCents / 100,
        due_date: c.dueDate,
        status: "active",
        source: "manual",
        source_id: body.key,
        fund: fund.id,
        ...(dedupe ? { dedupe_key: assessmentDedupeKey(body.key, c.memberId, c.unitId, c.installment) } : {}),
      })),
      admin.userId
    );
  } catch (e) {
    // Do not leave a new, empty fund behind to block a retry by name.
    if (!existing) await getTypedDirectus().request(deleteItem("finance_funds" as never, fund.id)).catch(() => undefined);
    // A second publish with the same key racing the first: its charges'
    // dedupe_key is taken, so the first one's charges stand. A replay.
    if (isRecordNotUnique(e)) {
      const { collection, ...query } = priorQuery;
      const won = ((await getTypedDirectus().request(readItems(collection as never, query as any))) ?? []) as any[];
      const fundId = idOf(won[0]?.fund);
      return { replayed: true, fund: fundOut(funds.find((f) => f.id === fundId) ?? { id: fundId }), created: won.length, recorded: true };
    }
    throw e;
  }

  // One "new bill" notice per home and due day (spec-payments-owner §6.3). Never fails the publish.
  await notifyChargesPosted(getTypedDirectus() as never, { organizationId: orgId, charges: (posted ?? []) as never });

  const unitCents = plan.perUnit.map((p) => p.cents);
  let recorded = false;
  try {
    await writeAuditEntry(
      buildSpecialAssessmentPublishedEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        fund: { fundId: fund.id, name: fund.name, kind: fund.kind, purpose: fund.purpose, ownerVisible: !!fund.owner_visible },
        purpose: body.purpose,
        totalCents: plan.totalCents,
        unitCount: plan.perUnit.length,
        perUnitMinCents: Math.min(...unitCents),
        perUnitMaxCents: Math.max(...unitCents),
        installments: plan.installments,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
      })
    );
    recorded = true;
  } catch (e) {
    console.error("[funds] ledger write failed:", e);
  }
  await postLedgerFor(orgId);
  return { replayed: false, fund: fundOut(fund), plan, created: plan.charges.length, recorded };
});
