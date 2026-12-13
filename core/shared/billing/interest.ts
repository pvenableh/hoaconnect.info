/**
 * Interest on late assessments (docs/spec-payments-desk.md §19.3, D-43; plan
 * Decided 12). Pure: no Directus, no clock. Dates are ISO `YYYY-MM-DD`; money
 * is integer cents.
 *
 * - Simple, Actual/365: for each day d in (after, through], add
 *   unpaid_d × rate_d; a line is round(Σ / 36500) (cents × percent), half up,
 *   once per line. Rates go in hundredths of a percent so the sum stays whole.
 * - unpaid_d is the charge's amount less what was allocated to it on or before
 *   d (payments and credits applied; refunds add back).
 * - Only on `monthly_dues` and `assessment` charges (and a balance brought
 *   forward's assessments part, §21), never on interest, late fees, collection
 *   costs, fines or other charges (D-41: the cautious reading of
 *   § 718.116(3) and § 720.3085(3)).
 * - Interest starts the day after the due date. A charge paid in full within
 *   grace earns none; once past grace it counts from the day after the due
 *   date. A rate counts from its `from` day; before the first change the rate
 *   is 0, so turning interest on never reaches into the past.
 * - Lines are cut at month ends: a month's line is keyed
 *   `interest:<charge>:<YYYY-MM>`, a part month posted to the day
 *   `interest:<charge>:to:<date>`. The worker and the to-the-day posting cut
 *   the same months, so two of them racing write one row (the key is the
 *   charge's `dedupe_key`), and each starts after the last posted
 *   `period_end`, so ranges never overlap.
 */
import { feeSkipsOf, type ChargeLike } from "./engine";
import { lateFeeSettingsOf, type LateFeePolicyFields } from "./late-fee-defaults";

/** A rate in force from `from` (inclusive), percent a year. */
export interface RateChange {
  from: string;
  rate: number;
}

export interface InterestBase {
  chargeId: string;
  dueDate: string;
  amountCents: number;
  /** Allocations to the charge, by date; refunds negative. */
  paid: Array<{ date: string; cents: number }>;
}

/** The highest rate the settings take (D-41: the statutes' fallback, "the rate allowed by law" is not a number the app knows). */
export const MAX_INTEREST_RATE = 18;

// ── Dates ──────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const day = (iso: string) => iso.slice(0, 10);
const dayNo = (iso: string) => {
  const [y, m, d] = day(iso).split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000);
};
const fromDayNo = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => fromDayNo(dayNo(iso) + n);
/** The last day of the month `iso` is in. */
export const monthEnd = (iso: string) => {
  const [y, m] = day(iso).split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
};
const monthOf = (iso: string) => day(iso).slice(0, 7);

/** "Dec 1–31", "Dec 5", "Nov 30–Dec 3" (a line never spans a year end: it is cut at month ends). */
export function rangeLabel(first: string, last: string): string {
  const [, am, ad] = day(first).split("-").map(Number);
  const [, bm, bd] = day(last).split("-").map(Number);
  if (day(first) === day(last)) return `${MONTHS[am! - 1]} ${ad}`;
  if (am === bm) return `${MONTHS[am! - 1]} ${ad}–${bd}`;
  return `${MONTHS[am! - 1]} ${ad}–${MONTHS[bm! - 1]} ${bd}`;
}

// ── Rates ──────────────────────────────────────────────────────────────────

/** `interest_rate_history` as stored (an array, or JSON of one): valid entries, oldest first. */
export function rateHistoryOf(raw: unknown): RateChange[] {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is RateChange => !!r && typeof r === "object" && /^\d{4}-\d{2}-\d{2}/.test(String((r as RateChange).from)) && Number.isFinite(Number((r as RateChange).rate)))
    .map((r) => ({ from: day(String(r.from)), rate: Math.min(MAX_INTEREST_RATE, Math.max(0, Number(r.rate))) }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** The rate on `d`, in hundredths of a percent: the last change on or before it; 0 before the first. */
function rateBpsOn(d: string, history: readonly RateChange[]): number {
  let rate = 0;
  for (const h of history) {
    if (h.from <= d) rate = h.rate;
    else break;
  }
  return Math.round(rate * 100);
}

/**
 * Interest on one charge for the days in (`after`, `through`], in cents,
 * rounded once (half up). `history` oldest first.
 */
export function interestFor(base: InterestBase, after: string, through: string, history: readonly RateChange[]): number {
  const start = dayNo(after) + 1;
  const end = dayNo(through);
  if (end < start || base.amountCents <= 0) return 0;
  const paid = [...base.paid].map((p) => ({ n: dayNo(p.date), cents: p.cents })).sort((a, b) => a.n - b.n);
  const sorted = [...history].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  let i = 0;
  let paidSoFar = 0;
  while (i < paid.length && paid[i]!.n < start) paidSoFar += paid[i++]!.cents;
  let sum = 0;
  for (let n = start; n <= end; n++) {
    while (i < paid.length && paid[i]!.n <= n) paidSoFar += paid[i++]!.cents;
    const unpaid = Math.max(0, base.amountCents - paidSoFar);
    if (unpaid > 0) sum += unpaid * rateBpsOn(fromDayNo(n), sorted);
  }
  // Σ cents × (percent × 100) / (365 × 100 × 100), half up.
  return Math.floor((sum + 1_825_000) / 3_650_000);
}

// ── Policy ─────────────────────────────────────────────────────────────────

export interface InterestPolicyFields extends LateFeePolicyFields {
  interest_enabled?: boolean | null;
  interest_rate?: number | string | null;
  interest_rate_history?: unknown;
}

export interface InterestPolicy {
  enabled: boolean;
  history: RateChange[];
  graceDays: number;
}

/** What a community row means for interest: on, its rates over time, and the late-fee grace (one grace for both). */
export function interestPolicyOf(org: InterestPolicyFields): InterestPolicy {
  return { enabled: org.interest_enabled === true, history: rateHistoryOf(org.interest_rate_history), graceDays: lateFeeSettingsOf(org).graceDays };
}

// ── Posting ────────────────────────────────────────────────────────────────

/** An allocation as interest reads it: the charge it touched, its day, signed cents. */
export interface InterestAllocation {
  charge: string;
  date: string;
  cents: number;
}

export interface InterestDraft {
  /** `interest:<charge>:<YYYY-MM>` or `interest:<charge>:to:<date>`: the row's `dedupe_key`. */
  key: string;
  parent: string;
  member: string;
  unit: string | null;
  /** The first day counted (`period_start`). */
  from: string;
  /** The last day counted (`period_end`). */
  to: string;
  cents: number;
  /** The month the days are in (`YYYY-MM`): what a skip names. */
  month: string;
  title: string;
}

const CLOSED = new Set(["canceled", "draft"]);

/** A part of a balance brought forward (`metadata.part`). */
function partOf(c: { metadata?: unknown }): string | null {
  let m = c.metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  return m && typeof m === "object" ? (((m as { part?: unknown }).part as string | undefined) ?? null) : null;
}

/** Interest runs on dues and assessments only (and a balance brought forward's assessments part). */
export function earnsInterest(c: Pick<ChargeLike, "request_type" | "status" | "source" | "due_date" | "metadata">): boolean {
  if (CLOSED.has(String(c.status ?? "")) || c.source === "quickbooks" || !c.due_date) return false;
  if (c.request_type === "monthly_dues" || c.request_type === "assessment") return true;
  return c.request_type === "balance_forward" && partOf(c) !== "fees";
}

const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100);

/**
 * The interest lines to post as of `asOf`. `mode: "month"` (the worker) posts
 * every whole month not yet posted, up to the end of last month;
 * `mode: "to_date"` (before a quote, an intent or a recorded payment) posts
 * those and the days of this month through `asOf`.
 *
 * `charges` must hold every non-canceled charge of the community (the posted
 * interest lines are how a range is not posted twice); `allocations` every
 * allocation row with a charge. Never posts on a charge in `onTheirWay` (a
 * bank payment clearing, an autopay notice holding it), on a skipped month,
 * or with interest off.
 */
export function interestToPost(
  charges: readonly ChargeLike[],
  allocations: readonly InterestAllocation[],
  policy: InterestPolicy,
  asOf: string,
  opts: { onTheirWay?: Iterable<string>; mode?: "month" | "to_date" } = {},
): InterestDraft[] {
  if (!policy.enabled || !policy.history.length) return [];
  const today = day(asOf);
  const clearing = new Set(opts.onTheirWay ?? []);
  const grace = Math.max(0, Math.floor(policy.graceDays));
  const through = opts.mode === "to_date" ? today : addDays(`${monthOf(today)}-01`, -1);

  const lastEnd = new Map<string, string>();
  for (const c of charges) {
    if (c.request_type !== "interest" || !c.source_id || CLOSED.has(String(c.status ?? "")) || !c.period_end) continue;
    const end = day(c.period_end);
    const was = lastEnd.get(c.source_id);
    if (!was || end > was) lastEnd.set(c.source_id, end);
  }
  const paidBy = new Map<string, Array<{ date: string; cents: number }>>();
  for (const a of allocations) {
    const list = paidBy.get(a.charge) ?? [];
    list.push({ date: day(a.date), cents: a.cents });
    paidBy.set(a.charge, list);
  }

  const out: InterestDraft[] = [];
  for (const c of charges) {
    if (!earnsInterest(c) || clearing.has(c.id)) continue;
    const due = day(c.due_date!);
    const amountCents = cents(c.amount);
    const paid = (paidBy.get(c.id) ?? []).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const allocated = paid.reduce((s, p) => s + p.cents, 0);
    const owedNow = cents(c.amount_remaining);
    // A charge settled outside the allocations (an old row): its history is not known, so no interest is guessed.
    if (owedNow <= 0 && allocated < amountCents) continue;

    // When it was paid off (the last day the running total reached the amount).
    let paidOff: string | null = null;
    let run = 0;
    for (const p of paid) {
      const before = run;
      run += p.cents;
      if (run >= amountCents && before < amountCents) paidOff = p.date;
      if (run < amountCents) paidOff = null;
    }
    const lateFrom = addDays(due, grace);
    if (paidOff && paidOff <= lateFrom) continue; // paid in full within grace: none
    if (!paidOff && !(lateFrom < today)) continue; // not late yet

    const skipped = new Set(feeSkipsOf(c).filter((k) => k.kind === "interest").map((k) => k.period));
    const base: InterestBase = { chargeId: c.id, dueDate: due, amountCents, paid };
    const until = paidOff && paidOff < through ? paidOff : through;
    let cursor = lastEnd.get(c.id) ?? due;
    if (cursor < due) cursor = due;
    while (cursor < until) {
      const first = addDays(cursor, 1);
      const end = monthEnd(first);
      const to = end < until ? end : until;
      const month = monthOf(first);
      if (skipped.has(month)) {
        // Skipped for good: the next line starts after the month (§19.8).
        cursor = end;
        continue;
      }
      const amount = interestFor(base, cursor, to, policy.history);
      if (amount > 0) {
        out.push({
          key: to === end ? `interest:${c.id}:${month}` : `interest:${c.id}:to:${to}`,
          parent: c.id,
          member: c.member,
          unit: c.unit ?? null,
          from: first,
          to,
          cents: amount,
          month,
          title: `Interest on ${c.title || "charge"}, ${rangeLabel(first, to)}`,
        });
      }
      cursor = to;
    }
  }
  return out;
}
