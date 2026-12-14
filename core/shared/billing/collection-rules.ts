/**
 * A community's collection rules (docs/spec-payments-desk.md §19; plan
 * Decided 12): the Florida presets, the interest rate history the route
 * keeps, and what the billing worker will post. Pure.
 *
 * `planFeesAndInterest` is the one answer to "what posts today": the billing
 * worker posts it and `GET /api/org/money/will-post` lists it for tomorrow,
 * so the list is what the worker does.
 *
 * What a payment will cover, in words, is `coversSentence` (covers.ts, 2.0b),
 * which reads lines already in the community's apply order (§16 item 10).
 */
import { chargePartOf, heldCreditByTransaction, planCreditApplications, type ApplyOrder } from "../funds/allocate";
import { lateFeesToApply, type ChargeLike, type LateFeeDraft } from "./engine";
import { interestPolicyOf, interestToPost, MAX_INTEREST_RATE, type InterestAllocation, type InterestDraft, type InterestPolicyFields, type RateChange } from "./interest";
import { lateFeePolicyOf, type LateFeeKind } from "./late-fee-defaults";

export type CollectionPreset = "fl_condo" | "fl_hoa";

export interface PresetValues {
  late_fee_kind: LateFeeKind;
  late_fee_amount: number;
  late_fee_percent: number;
  late_fee_repeat: "once" | "monthly";
  late_fee_cap: number | null;
  interest_enabled: boolean;
  interest_rate: number;
  allocation_order: ApplyOrder;
}

/**
 * From § 718.116(3) (condominiums) and § 720.3085(3) (homeowners'
 * associations), read 2026-12-12 (§19.1): a late fee up to the greater of $25
 * or 5% of each late installment, 18% a year simple when the declaration sets
 * no rate, and interest, then late fees, then costs, then the assessment.
 * `late_fee_enabled` is not set: only the declaration or bylaws allow a fee,
 * so the sheet asks. Grace stays as the community set it.
 */
export const PRESETS: Record<CollectionPreset, PresetValues> = {
  fl_condo: {
    late_fee_kind: "greater_of",
    late_fee_amount: 25,
    late_fee_percent: 5,
    late_fee_repeat: "once",
    late_fee_cap: null,
    interest_enabled: true,
    interest_rate: 18,
    allocation_order: "interest_first",
  },
  fl_hoa: {
    late_fee_kind: "greater_of",
    late_fee_amount: 25,
    late_fee_percent: 5,
    late_fee_repeat: "once",
    late_fee_cap: null,
    interest_enabled: true,
    interest_rate: 18,
    allocation_order: "interest_first",
  },
};

/** The collection rules on `hoa_organizations`: written only by PATCH /api/org/money/collection-rules, read by its GET. */
export const COLLECTION_RULE_SETTINGS = [
  "late_fee_enabled",
  "late_fee_amount",
  "late_fee_kind",
  "late_fee_percent",
  "late_fee_repeat",
  "late_fee_cap",
  "payment_grace_period_days",
  "returned_payment_fee",
  "interest_enabled",
  "interest_rate",
  "allocation_order",
  "collection_rules_preset",
] as const;

export const PRESET_NAMES: Record<CollectionPreset, string> = {
  fl_condo: "Florida condominium",
  fl_hoa: "Florida homeowners' association",
};

/** The body a route writes: the preset's values first, the body's own values win. */
export function withPreset<T extends Record<string, unknown>>(preset: CollectionPreset | null | undefined, sent: T): Partial<PresetValues> & T {
  return preset ? { ...PRESETS[preset], ...Object.fromEntries(Object.entries(sent).filter(([, v]) => v !== undefined)) } as Partial<PresetValues> & T : sent;
}

/**
 * `interest_rate_history` after a change (§19.3, §19.6): a new entry from
 * today when the rate in force changes (the switch, or the rate while on);
 * off is rate 0. A second change the same day replaces that day's entry.
 * Null: nothing to append.
 */
export function nextRateHistory(history: readonly RateChange[], after: { enabled: boolean; rate: number | null }, today: string): RateChange[] | null {
  const was = history.length ? history[history.length - 1]!.rate : 0;
  const now = after.enabled ? Number(after.rate ?? 0) : 0;
  if (was === now) return null;
  return [...history.filter((h) => h.from !== today), { from: today, rate: now }];
}

/** "Interest turned on at 18% a year", "Interest rate 18% → 10% a year", "Interest turned off". */
export function interestChangeWords(before: { enabled: boolean; rate: number | null }, after: { enabled: boolean; rate: number | null }): string | null {
  const pct = (n: number | null) => `${Number(n ?? 0)}%`;
  if (!before.enabled && after.enabled) return `interest turned on at ${pct(after.rate)} a year`;
  if (before.enabled && !after.enabled) return "interest turned off";
  if (Number(before.rate ?? 0) !== Number(after.rate ?? 0)) return `interest rate ${before.rate == null ? "none" : pct(before.rate)} → ${pct(after.rate)} a year`;
  return null;
}

export { MAX_INTEREST_RATE };

/** One line of the desk's "will post" list (GET /api/org/money/will-post). */
export interface WillPostRow {
  kind: "late_fee" | "interest";
  parentId: string;
  parentTitle: string;
  memberId: string;
  name: string;
  unitId: string | null;
  unit: string | null;
  cents: number;
  /** What a skip names: `once` or `YYYY-MM` for a late fee; `YYYY-MM` for interest. */
  period: string;
  /** "Late fee $25.00 on Monthly dues — December 2026", "Interest $6.58 on …, Dec 1–31". */
  label: string;
  /** Autopay may take or hold the charge, in which case this does not post. */
  mayBeHeld?: boolean;
}

export interface FeesAndInterest {
  lateFees: LateFeeDraft[];
  interest: InterestDraft[];
}

/**
 * What posts on `asOf`: late fees (engine.ts) and the month's interest lines
 * (interest.ts), from the community's row. `charges`: every non-canceled
 * charge of the community; `allocations`: every allocation with a charge;
 * `onTheirWay`: charges with a bank payment clearing, a held paid-ahead home
 * or an autopay notice holding them.
 */
export function planFeesAndInterest(input: {
  org: InterestPolicyFields;
  charges: readonly ChargeLike[];
  allocations: readonly InterestAllocation[];
  asOf: string;
  onTheirWay?: Iterable<string>;
  /** Canceled (waived) interest lines: their days are not posted again. */
  waivedInterest?: readonly ChargeLike[];
  /** Canceled payment plan lines: a late fee already on one still counts for its installment. */
  closedPlanLines?: readonly ChargeLike[];
}): FeesAndInterest {
  const onTheirWay = new Set(input.onTheirWay ?? []);
  return {
    lateFees: lateFeesToApply([...input.charges], lateFeePolicyOf(input.org), input.asOf, onTheirWay, input.closedPlanLines ?? []),
    interest: interestToPost(input.charges, input.allocations, interestPolicyOf(input.org), input.asOf, { onTheirWay, mode: "month", waived: input.waivedInterest }),
  };
}

const OPEN = new Set(["active", "overdue", "partially_paid"]);
const refId = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

/**
 * The worker applies held credit before late fees (its step 1b): the will-post
 * list plays the same step in memory, so a household whose credit will pay a
 * charge is not listed for its fee. Returns the charges after the credit and
 * the allocations it adds (dated `asOf`).
 */
export function heldCreditInMemory<C extends ChargeLike & { fund?: unknown; amount_paid?: unknown; date_created?: string | null }>(
  charges: readonly C[],
  creditRows: ReadonlyArray<{ transaction?: unknown; member?: unknown; payment_request?: unknown; amount: unknown; date?: string | null }>,
  order: ApplyOrder,
  operatingFundId: string | null,
  asOf: string,
): { charges: C[]; allocations: InterestAllocation[] } {
  const credits = heldCreditByTransaction([...creditRows]);
  if (!credits.length || !operatingFundId) return { charges: [...charges], allocations: [] };
  const open = charges.filter((c) => OPEN.has(String(c.status)) && c.member);
  const plans = planCreditApplications(
    credits,
    open.map((c) => ({
      id: c.id,
      memberId: String(c.member),
      fundId: refId(c.fund),
      remainingCents: Math.max(0, Math.round(Number(c.amount ?? 0) * 100) - Math.round(Number(c.amount_paid ?? 0) * 100)),
      dueDate: c.due_date ?? null,
      requestType: c.request_type ?? null,
      part: chargePartOf(c.metadata),
      createdAt: c.date_created ?? null,
    })),
    order,
    operatingFundId,
  );
  const credited = new Map<string, number>();
  for (const p of plans) for (const l of p.lines) if (l.chargeId) credited.set(l.chargeId, (credited.get(l.chargeId) ?? 0) + l.amountCents);
  return {
    charges: charges.map((c) => {
      const got = credited.get(c.id);
      return got ? { ...c, amount_remaining: Math.max(0, Math.round(Number(c.amount_remaining ?? 0) * 100) - got) / 100 } : c;
    }),
    allocations: [...credited].map(([charge, cents]) => ({ charge, date: asOf.slice(0, 10), cents })),
  };
}

/** Allocation rows (Directus shape) as interest reads them: rows with a charge, dollars to cents. */
export function interestAllocationsOf(rows: ReadonlyArray<{ payment_request?: unknown; date?: string | null; amount?: unknown }>): InterestAllocation[] {
  const out: InterestAllocation[] = [];
  for (const r of rows) {
    const charge = r.payment_request && typeof r.payment_request === "object" ? (r.payment_request as { id?: string }).id : r.payment_request;
    if (!charge || !r.date) continue;
    out.push({ charge: String(charge), date: String(r.date).slice(0, 10), cents: Math.round(Number(r.amount ?? 0) * 100) });
  }
  return out;
}

/** The row an interest draft is written as (Operating, due the run's day). */
export function interestRow(orgId: string, d: InterestDraft, fundId: string | null, dueDate: string, dedupe: boolean) {
  const amount = d.cents / 100;
  return {
    status: "active",
    organization: orgId,
    member: d.member,
    unit: d.unit,
    request_type: "interest",
    title: d.title,
    amount,
    amount_paid: 0,
    amount_remaining: amount,
    due_date: dueDate,
    period_start: d.from,
    period_end: d.to,
    source: "interest",
    source_id: d.parent,
    fund: fundId,
    ...(dedupe ? { dedupe_key: d.key } : {}),
  };
}

/** The org fields the worker, the will-post route and the to-the-day posting read. */
export const COLLECTION_RULE_FIELDS = [
  "late_fee_enabled",
  "late_fee_amount",
  "late_fee_kind",
  "late_fee_percent",
  "late_fee_repeat",
  "late_fee_cap",
  "payment_grace_period_days",
  "interest_enabled",
  "interest_rate",
  "interest_rate_history",
  "allocation_order",
] as const;
