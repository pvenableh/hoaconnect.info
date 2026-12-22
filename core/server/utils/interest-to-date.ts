/**
 * Interest brought up to the day (docs/spec-payments-desk.md §19.3; §16 item
 * 11; spec-payments-owner §5.7.2). Before a quote or an online intent, each of
 * the household's charges that earns interest has its days since the last
 * posted line posted as `interest` charges, so the quote prices only posted
 * lines and stays the one source of the amount, and the webhook books them
 * like any line. Lines are cut at month ends with the worker's keys
 * (interest.ts), and each key is the row's `dedupe_key`: a replay, a second
 * tab or the worker racing posts nothing twice.
 *
 * Also reads what the "will post" list needs (`readCollectionInputs`), with
 * the same reads the worker makes.
 */
import { postLedgerSafely } from "#core/server/utils/ledger-post";
import { createItem, readItems } from "@directus/sdk";
import { COLLECTION_RULE_FIELDS, interestAllocationsOf, interestRow } from "#core/shared/billing/collection-rules";
import { interestPolicyOf, interestToPost, type InterestDraft } from "#core/shared/billing/interest";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { heldHomes, isHeldCharge } from "#core/shared/money/paid-ahead";
import { heldByPlans, planRowOf } from "#core/shared/billing/payment-plan-run";
import { lateFeeFundFor } from "#core/shared/billing/schedule-fund";
import { asApplyOrder, ORDER_RULES } from "#core/shared/funds/allocate";
import { ALLOC_CHARGE_FIELDS } from "#core/server/utils/allocations";
import { fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";
import type { ChargeLike } from "#core/shared/billing/engine";
import { dayInZone } from "#core/shared/billing/dues-plan";
import { BILLING_TIMEZONE } from "#core/server/utils/dues-setup";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

const COLLECTION_CHARGE_FIELDS = [
  "id", "member", "unit", "request_type", "status", "amount", "amount_paid", "amount_remaining", "due_date",
  "source", "source_id", "period_start", "period_end", "title", "metadata", "fund", "date_created",
];

export interface CollectionInputs {
  org: Record<string, any>;
  charges: ChargeLike[];
  /** Canceled interest lines (waived): they still mark their days posted. */
  waivedInterest: ChargeLike[];
  /** Canceled payment plan lines: a late fee on one still counts for its installment. */
  closedPlanLines: ChargeLike[];
  allocations: ReturnType<typeof interestAllocationsOf>;
  /** Bank payments clearing and held paid-ahead homes (the worker's set, before autopay notices). */
  onTheirWay: Set<string>;
  operatingFundId: string | null;
  lead: boolean;
  /** Held-credit rows (allocations with no charge), with `names`. */
  creditRows?: any[];
  /** Member names and unit labels, with `names`. */
  people?: Map<string, string>;
  units?: Map<string, string>;
}

/**
 * The rows the worker plans fees and interest from, for the community or one
 * household: every non-canceled charge, every allocation with a charge, the
 * pending payments, the held paid-ahead lines, the funds. One batched read.
 */
export async function readCollectionInputs(orgId: string, opts: { memberId?: string; org?: Record<string, any>; names?: boolean } = {}): Promise<CollectionInputs> {
  const own = opts.memberId ? { member: { _eq: opts.memberId } } : {};
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      ...(opts.org ? {} : { org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", ...COLLECTION_RULE_FIELDS], limit: 1 } }),
      charges: { collection: "payment_requests", filter: { organization: { _eq: orgId }, status: { _neq: "canceled" }, ...own }, fields: COLLECTION_CHARGE_FIELDS, limit: -1 },
      waived: {
        collection: "payment_requests",
        filter: { organization: { _eq: orgId }, status: { _eq: "canceled" }, request_type: { _eq: "interest" }, ...own },
        fields: ["id", "request_type", "status", "source_id", "period_end"],
        limit: -1,
      },
      closedPlan: {
        collection: "payment_requests",
        filter: { organization: { _eq: orgId }, status: { _eq: "canceled" }, source: { _eq: "plan" }, ...own },
        fields: ["id", "request_type", "status", "source", "source_id", "due_date", "metadata"],
        limit: -1,
      },
      allocations: {
        collection: "payment_allocations",
        filter: { organization: { _eq: orgId }, payment_request: { _nnull: true }, ...own },
        fields: ["payment_request", "amount", "date"],
        limit: -1,
      },
      pending: { collection: "payment_transactions", filter: { organization: { _eq: orgId }, status: { _eq: "pending" }, ...own }, fields: [...PENDING_TX_FIELDS, "member"], limit: -1 },
      held: {
        collection: "opening_adjustments",
        filter: { organization: { _eq: orgId }, kind: { _eq: "owner" }, status: { _eq: "proposed" }, ...own },
        fields: ["id", "kind", "status", "amount", "member", "unit", "approval.lines"],
        limit: -1,
      },
      funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "kind", "status", "date_created"], limit: -1 },
      // What an asked payment plan covers is held while the board decides (7.1b).
      plans: { collection: "payment_plans", filter: { organization: { _eq: orgId }, status: { _eq: "asked" }, ...own }, fields: ["id", "status", "covered"], limit: -1 },
      ...(opts.names
        ? {
            credits: {
              collection: "payment_allocations",
              filter: { organization: { _eq: orgId }, payment_request: { _null: true }, ...own },
              fields: ["transaction", "member", "payment_request", "amount", "date"],
              limit: -1,
            },
            people: { collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: ["id", "first_name", "last_name"], limit: -1 },
            units: { collection: "hoa_units", filter: { organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: -1 },
          }
        : {}),
    },
    orgId,
  );
  const charges = ((read.charges ?? []) as any[]).map((c) => ({
    ...c,
    id: String(c.id),
    member: idOf(c.member)!,
    unit: idOf(c.unit),
    amount: c.amount == null ? null : Number(c.amount),
    amount_remaining: c.amount_remaining == null ? null : Number(c.amount_remaining),
  })) as ChargeLike[];
  const onTheirWay = chargesOnTheirWay((read.pending ?? []) as any[], charges as any[]);
  const held = heldHomes((read.held ?? []) as any[]);
  for (const c of charges) if (isHeldCharge(c, held)) onTheirWay.add(c.id);
  for (const id of heldByPlans(((read.plans ?? []) as any[]).map(planRowOf))) onTheirWay.add(id);
  return {
    org: opts.org ?? ((read.org ?? [])[0] as Record<string, any>) ?? {},
    charges,
    waivedInterest: ((read.waived ?? []) as any[]).map((c) => ({ ...c, id: String(c.id), source_id: idOf(c.source_id) })) as ChargeLike[],
    closedPlanLines: ((read.closedPlan ?? []) as any[]).map((c) => ({ ...c, id: String(c.id), source_id: idOf(c.source_id) })) as ChargeLike[],
    allocations: interestAllocationsOf((read.allocations ?? []) as any[]),
    onTheirWay,
    operatingFundId: lateFeeFundFor((read.funds ?? []) as any[]),
    lead,
    ...(opts.names
      ? {
          creditRows: (read.credits ?? []) as any[],
          people: new Map(((read.people ?? []) as any[]).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ") || "Member"])),
          units: new Map(((read.units ?? []) as any[]).map((u) => [String(u.id), String(u.unit_number ?? "")])),
        }
      : {}),
  };
}

/** Interest a payment received on `on` will post first: the drafts, nothing written (the record sheet lists them). */
export async function previewInterest(orgId: string, memberId: string, on: string): Promise<{ drafts: InterestDraft[]; inputs: CollectionInputs | null }> {
  const inputs = await readCollectionInputs(orgId, { memberId });
  if (inputs.lead || inputs.org.interest_enabled !== true) return { drafts: [], inputs: null };
  return { drafts: interestToPost(inputs.charges, inputs.allocations, interestPolicyOf(inputs.org), interestDay(on), { onTheirWay: inputs.onTheirWay, mode: "to_date", waived: inputs.waivedInterest }), inputs };
}

/** The day interest runs to for a payment received on `on`: never past today (a recorder ahead of UTC may enter tomorrow). */
export const interestDay = (on: string, today: string = dayInZone(BILLING_TIMEZONE())) => (on < today ? on : today);

/** A posted line's preview key (interest.ts's): the month when it ends one, else "to:<day>". */
export function interestKeyOf(c: { source_id?: unknown; period_end?: string | null }): string | null {
  const parent = idOf(c.source_id);
  const end = c.period_end ? String(c.period_end).slice(0, 10) : null;
  if (!parent || !end) return null;
  const next = new Date(`${end}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1 ? `interest:${parent}:${end.slice(0, 7)}` : `interest:${parent}:to:${end}`;
}

/**
 * The offline record's step (§19.3): post the household's interest to the day
 * received, so it is owed before the money is split. Returns the lines just
 * posted or named by the split, as charge rows to add to those already read,
 * and the split with each preview key (the record sheet's, for a line that was
 * not posted yet) as that line's id.
 */
export async function interestForRecord<R extends { id?: unknown }>(
  orgId: string,
  memberId: string,
  receivedOn: string,
  read: readonly R[],
  picks: unknown,
): Promise<{ charges: R[]; picks: unknown }> {
  const list = Array.isArray(picks) ? (picks as Array<{ chargeId?: unknown }>) : null;
  const keyed = !!list?.some((l) => String(l?.chargeId ?? "").startsWith("interest:"));
  const { posted } = await interestToDate(orgId, memberId, [], interestDay(receivedOn));
  if (!posted.length && !keyed) return { charges: [...read], picks };
  const rows = ((await getTypedDirectus().request(
    readItems("payment_requests" as never, {
      filter: { organization: { _eq: orgId }, member: { _eq: memberId }, request_type: { _eq: "interest" }, status: { _in: ["active", "partially_paid", "overdue"] } } as never,
      fields: [...ALLOC_CHARGE_FIELDS, "title", "member", "unit", "source_id", "period_end"] as never,
      limit: -1,
    } as never),
  )) ?? []) as unknown as Array<R & { id: unknown; source_id?: unknown; period_end?: string | null }>;
  const have = new Set(read.map((c) => String(c.id)));
  const byKey = new Map(rows.map((c) => [interestKeyOf(c), String(c.id)]));
  const mapped = list?.map((l) => {
    const key = String(l?.chargeId ?? "");
    if (!key.startsWith("interest:")) return l;
    const id = byKey.get(key);
    if (!id) throw createError({ statusCode: 409, statusMessage: "The interest this household owes changed. Check where the money goes, then record it again." });
    return { ...l, chargeId: id };
  });
  return { charges: [...read, ...rows.filter((c) => !have.has(String(c.id)))], picks: mapped ?? picks };
}

/** Write interest drafts; a key already posted is not written again. Each draft with the id written (or found). */
export async function postInterestDrafts(orgId: string, drafts: InterestDraft[], fundId: string | null, dueDate: string): Promise<Array<{ draft: InterestDraft; id: string }>> {
  const directus = getTypedDirectus();
  const dedupe = fundsDedupeKeysOn();
  const out: Array<{ draft: InterestDraft; id: string }> = [];
  for (const d of drafts) {
    try {
      const row = (await directus.request(createItem("payment_requests" as never, interestRow(orgId, d, fundId, dueDate, dedupe) as never, { fields: ["id"] } as never))) as { id: string };
      out.push({ draft: d, id: String(row.id) });
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
      const [found] = ((await directus.request(
        readItems("payment_requests" as never, { filter: { dedupe_key: { _eq: d.key } } as never, fields: ["id"] as never, limit: 1 }),
      )) ?? []) as Array<{ id: string }>;
      if (found) out.push({ draft: d, id: String(found.id) });
    }
  }
  if (out.length) await postLedgerSafely(orgId);
  return out;
}

/**
 * Post the household's interest through today, then the charge ids to price:
 * the ticked ids, plus each open interest line on a ticked charge (or every
 * open interest line, under an order that pins interest; D-61). With interest
 * off, nothing is read past the community row and the ids come back as sent.
 */
export async function interestToDate(orgId: string, memberId: string, chargeIds: string[], today: string = dayInZone(BILLING_TIMEZONE())): Promise<{ chargeIds: string[]; posted: string[] }> {
  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", ...COLLECTION_RULE_FIELDS] as never, limit: 1 }),
  )) ?? []) as Array<Record<string, any>>;
  if (!org || org.interest_enabled !== true) return { chargeIds, posted: [] };

  const inputs = await readCollectionInputs(orgId, { memberId, org });
  // QuickBooks leads: nothing is posted here; the quote's read refuses.
  if (inputs.lead) return { chargeIds, posted: [] };
  const drafts = interestToPost(inputs.charges, inputs.allocations, interestPolicyOf(org), today, { onTheirWay: inputs.onTheirWay, mode: "to_date", waived: inputs.waivedInterest });
  const posted = drafts.length ? await postInterestDrafts(orgId, drafts, inputs.operatingFundId, today) : [];

  const ticked = new Set(chargeIds);
  const pins = ORDER_RULES[asApplyOrder(org.allocation_order)].pinned.includes("interest");
  const open = (c: ChargeLike) => ["active", "partially_paid", "overdue"].includes(String(c.status)) && Number(c.amount_remaining ?? 0) > 0;
  const lines = [
    ...inputs.charges.filter((c) => c.request_type === "interest" && open(c)).map((c) => ({ id: c.id, parent: String(c.source_id ?? "") })),
    ...posted.map((p) => ({ id: p.id, parent: p.draft.parent })),
  ];
  const add = lines.filter((l) => !ticked.has(l.id) && (pins || ticked.has(l.parent))).map((l) => l.id);
  return { chargeIds: [...chargeIds, ...new Set(add)], posted: posted.map((p) => p.id) };
}
