import { planAutopay, type AutopayHistory, type AutopayRun } from "./autopay";
import { LATE_FEE_DEFAULTS } from "./late-fee-defaults";
import { planLineOf } from "./payment-plan";
import { chargeKindOf, chargePartOf } from "../funds/allocate";
import {
  fundShares,
  installmentSlices,
  installmentsOf,
  ownerShares,
  splitOf,
  unitAmounts,
  type SplitRefusal,
  type SplitUnit,
} from "./split";

export { responsibleLink } from "./split";

/**
 * Billing engine — pure. No Directus, no clock, no Stripe.
 *
 * Three questions the worker (scripts/billing-worker.ts) asks every run:
 *   chargesDueForPeriod  which dues charges does a schedule owe as of today?
 *   lateFeesToApply      which overdue charges earn a late fee today?
 *   autopayRunsFor       which members get charged today, for what?
 *
 * Dates are ISO `YYYY-MM-DD` strings and all arithmetic is on their parts, so
 * the answer does not depend on the process timezone. Money is rounded to
 * cents through integer arithmetic.
 *
 * Idempotency: every draft carries a `key`. The worker inserts a draft only
 * when no charge with that key exists; `existingKeys` lets a dry-run show
 * that the second pass emits nothing.
 */

// ---------------------------------------------------------------------------
// Input shapes. Narrower than the Directus types so the worker can pass plain
// rows and tests can pass literals.
// ---------------------------------------------------------------------------

export type Cadence = "monthly" | "quarterly" | "semiannual" | "annual";
export type AmountSource = "fixed" | "per_unit_rate" | "ownership_pct";

export interface ScheduleLike {
  id: string;
  title: string;
  amount: number;
  frequency: "monthly" | "quarterly" | "annually";
  cadence?: Cadence | null;
  /** The old name for the split (split.ts `LEGACY`); read only while `split_method` is absent. */
  amount_source?: AmountSource | null;
  split_method?: string | null;
  co_owner_split?: string | null;
  /** The wizard's set of per-fund schedules; a `unit_rate` group divides each unit's rate by `fund_share_bps`. */
  schedule_group?: string | null;
  fund_share_bps?: number | null;
  /**
   * PB.9a: the period's amount (a quarter's, a year's) billed as monthly
   * installments that add up exactly, the extra cents in the cycle's last
   * month. Absent until scripts/add-installment-fields.ts runs: one charge a period.
   */
  bill_monthly?: boolean | null;
  audience?: Record<string, any> | null;
  generate_days_ahead?: number | null;
  start_date: string;
  end_date?: string | null;
  last_generated_period?: string | null;
  status?: "active" | "paused" | "completed" | "canceled" | null;
}

/** One `hoa_member_units` row, flattened to ids. */
export interface BillableLink {
  member: string;
  unit: string;
  start_date?: string | null;
  end_date?: string | null;
  ownership_percentage?: number | null;
  is_primary_unit?: boolean | null;
  /** null falls back to owner, matching residencyFor(). */
  member_type?: "owner" | "tenant" | null;
  /**
   * Multiplier for `per_unit_rate` schedules (the unit's share, square
   * footage, or whatever the org rates by). The worker fills it from the unit;
   * missing means 1.
   */
  unit_rate?: number | null;
}

export interface Period {
  /** `YYYY-MM` of the period start. Doubles as `last_generated_period`. */
  key: string;
  start: string;
  end: string;
  due: string;
  /** A monthly installment of a longer period (PB.9a): this one month is `start`–`end`. */
  installment?: Installment;
}

export interface Installment {
  /** 1-based. */
  n: number;
  of: number;
  /** The whole period the installments add up to. */
  periodStart: string;
  periodEnd: string;
}

export interface ChargeDraft {
  key: string;
  schedule: string;
  unit: string;
  member: string;
  period: string;
  period_start: string;
  period_end: string;
  due_date: string;
  amount: number;
  prorated: boolean;
  title: string;
  request_type: "monthly_dues";
  source: "schedule";
  source_id: string;
  /** A monthly installment of a longer period (PB.9a). */
  installment?: Installment;
}

/** A unit as the split reads it (the links come from the `links` argument). */
export type UnitFacts = Omit<SplitUnit, "links">;

/** One schedule of a group, in the group's order. */
export interface GroupShare {
  scheduleId: string;
  fundId: string | null;
  bps: number;
  /** The sibling's `amount` in cents (`equal`, `percent_interest`): installments split the group's whole across funds. */
  amountCents?: number;
}

export interface ChargesOpts {
  /** Keys of charges that already exist; drafts with these keys are dropped. */
  existingKeys?: Set<string> | Iterable<string>;
  /** The community's units: names, dues rates and percentage interest. */
  units?: readonly UnitFacts[];
  /** The schedule's group (`scheduleGroupOf`); absent or one entry: no fund division. */
  group?: readonly GroupShare[];
  /** A unit left out (`unit_rate` with no rate) or a whole period refused (`percent_interest` with no weight). */
  onSkip?: (refusal: SplitRefusal, periodKey: string, refused: boolean) => void;
}

export interface ChargeLike {
  id: string;
  member: string;
  unit?: string | null;
  request_type: "monthly_dues" | "assessment" | "late_fee" | "other" | "fine" | "interest" | "collection_cost" | "balance_forward";
  status?: "draft" | "active" | "paid" | "partially_paid" | "overdue" | "canceled" | null;
  amount?: number | null;
  amount_remaining?: number | null;
  due_date?: string | null;
  source?: "schedule" | "manual" | "late_fee" | "plan" | "quickbooks" | "bulk" | "violation" | "interest" | "opening" | null;
  source_id?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  title?: string | null;
  /** `fee_skips` (§19.8): a late fee or an interest month the board skipped; `part` on a balance brought forward. */
  metadata?: unknown;
}

export interface LateFeePolicy {
  enabled: boolean;
  /** Flat dollars, or a percentage of the remaining balance; the flat part of `greater_of`. */
  amount: number;
  kind?: "flat" | "percent" | "greater_of" | null;
  /** `greater_of`: the percent of the installment (the charge's `amount`, never what is left; §19.2). */
  percent?: number | null;
  repeat?: "once" | "monthly" | null;
  /** Max total late fees per charge; null = uncapped. */
  cap?: number | null;
  grace_days?: number | null;
}

export interface LateFeeDraft {
  key: string;
  charge: string;
  member: string;
  unit: string | null;
  amount: number;
  /** `once`, or `YYYY-MM` of the month the fee belongs to. */
  period: string;
  due_date: string;
  title: string;
  request_type: "late_fee";
  source: "late_fee";
  source_id: string;
}

export interface MethodLike {
  id: string;
  member: string;
  is_autopay?: boolean | null;
  /** Dropped from use (autopay runs on charge due dates); the field stays. */
  autopay_day?: number | null;
  status?: "active" | "disabled" | null;
  /** The saved method's type: autopay prices through the quote with it. */
  type?: "card" | "us_bank_account" | null;
  autopay_scope?: "dues" | "all" | null;
  autopay_ceiling?: number | null;
  /** Reg E 1005.10(b): no authorization, no run. */
  autopay_authorized_at?: string | null;
}

// ---------------------------------------------------------------------------
// Date helpers (ISO string parts only).
// ---------------------------------------------------------------------------

interface Ymd {
  y: number;
  m: number;
  d: number;
}

function parse(iso: string): Ymd {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return { y: y!, m: m!, d: d! };
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function toISO({ y, m, d }: Ymd): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function firstOfMonth(iso: string): Ymd {
  const { y, m } = parse(iso);
  return { y, m, d: 1 };
}

function addMonths({ y, m, d }: Ymd, n: number): Ymd {
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return { y: ny, m: nm, d: Math.min(d, daysInMonth(ny, nm)) };
}

/** Days since the Unix epoch; the only place a Date is built from parts. */
function dayNumber(iso: string): number {
  const { y, m, d } = parse(iso);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

function addDays(iso: string, n: number): string {
  const t = (dayNumber(iso) + n) * 86_400_000;
  const dt = new Date(t);
  return toISO({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });
}

function monthKey(iso: string): string {
  const { y, m } = parse(iso);
  return `${y}-${pad(m)}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The words a charge title uses for a period: "December 2026" for one month,
 * "October–December 2026" (or "November 2026–April 2027") for a longer one.
 * The key ("2026-12") stays the period's identity; people read this.
 */
export function periodLabel(start: string, end: string): string {
  const a = parse(start);
  const b = parse(end);
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y) return `${MONTHS[a.m - 1]}–${MONTHS[b.m - 1]} ${a.y}`;
  return `${MONTHS[a.m - 1]} ${a.y}–${MONTHS[b.m - 1]} ${b.y}`;
}

/**
 * A monthly installment in a charge title: "April 2027 (1 of 3 for
 * April–June 2027)".
 */
export function installmentLabel(start: string, i: Installment): string {
  return `${periodLabel(start, start)} (${installmentPart(i)})`;
}

/** "1 of 3 for April–June 2027". */
export const installmentPart = (i: Installment): string => `${i.n} of ${i.of} for ${periodLabel(i.periodStart, i.periodEnd)}`;

/** "Nov 1, 2026" for a due date in a title. */
function dayLabel(iso: string): string {
  const { y, m, d } = parse(iso);
  return `${MONTHS[m - 1]!.slice(0, 3)} ${d}, ${y}`;
}

function cents(n: number): number {
  return Math.round(n * 100);
}

function fromCents(c: number): number {
  return c / 100;
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

const CADENCE_MONTHS: Record<Cadence, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

const LEGACY_CADENCE: Record<ScheduleLike["frequency"], Cadence> = {
  monthly: "monthly",
  quarterly: "quarterly",
  annually: "annual",
};

export function cadenceOf(s: Pick<ScheduleLike, "cadence" | "frequency">): Cadence {
  return s.cadence ?? LEGACY_CADENCE[s.frequency] ?? "monthly";
}

/** How many monthly installments a period bills in: 1 unless `bill_monthly` on a longer cadence. */
export function installmentCount(s: Pick<ScheduleLike, "cadence" | "frequency" | "bill_monthly">): number {
  return s.bill_monthly === true ? CADENCE_MONTHS[cadenceOf(s)] : 1;
}

/**
 * Every billing period from the start, in order: the schedule's periods, or
 * under `bill_monthly` each month of them as an installment. Stops past
 * `end_date` and after `until` (a billing period starting later is left out).
 */
function* billingPeriods(s: Pick<ScheduleLike, "cadence" | "frequency" | "bill_monthly" | "start_date" | "end_date">, until?: string): Generator<Period> {
  const step = CADENCE_MONTHS[cadenceOf(s)];
  const count = installmentCount(s);
  let start = firstOfMonth(s.start_date);
  // Bound the walk: a schedule cannot owe more than a few thousand periods.
  for (let i = 0; i < 5000; i++) {
    const startISO = toISO(start);
    const next = addMonths(start, step);
    const endISO = addDays(toISO(next), -1);
    for (let k = 0; k < count; k++) {
      const monthStart = count === 1 ? startISO : toISO(addMonths(start, k));
      if (until && monthStart > until) return;
      if (s.end_date && monthStart > s.end_date.slice(0, 10)) return;
      if (count === 1) yield { key: monthKey(startISO), start: startISO, end: endISO, due: startISO };
      else {
        const monthEnd = addDays(toISO(addMonths(start, k + 1)), -1);
        yield { key: monthKey(monthStart), start: monthStart, end: monthEnd, due: monthStart, installment: { n: k + 1, of: count, periodStart: startISO, periodEnd: endISO } };
      }
    }
    start = next;
  }
}

/**
 * Every period of the schedule whose due date is within `generate_days_ahead`
 * of `asOf`, after `last_generated_period`, and not past `end_date`.
 * Periods are whole calendar months anchored on the month of `start_date`;
 * dues are due on the period's first day.
 */
export function periodsFor(s: ScheduleLike, asOf: string): Period[] {
  const ahead = Math.max(0, Math.floor(s.generate_days_ahead ?? 14));
  const horizon = addDays(asOf.slice(0, 10), ahead);
  const floor = s.last_generated_period ?? "";
  return [...billingPeriods(s, horizon)].filter((p) => p.key > floor);
}

/**
 * When the schedule next bills: the due date of the first period the worker
 * has not charged yet (after `last_generated_period`), or null when it is not
 * active or has run past `end_date`. The worker records progress only in
 * `last_generated_period`; `next_payment_date` is set once, to the start date,
 * and a schedule three months in still read "Next: Sep 1".
 */
export function nextDueDate(
  s: Pick<ScheduleLike, "cadence" | "frequency" | "bill_monthly" | "start_date" | "end_date" | "last_generated_period" | "status">,
): string | null {
  if (s.status && s.status !== "active") return null;
  if (!s.start_date) return null;
  const floor = s.last_generated_period ?? "";
  for (const p of billingPeriods(s)) if (p.key > floor) return p.due;
  return null;
}

// ---------------------------------------------------------------------------
// Charges
// ---------------------------------------------------------------------------

export function chargeKey(schedule: string, unit: string, period: string, member?: string | null): string {
  return member ? `${schedule}:${unit}:${period}:${member}` : `${schedule}:${unit}:${period}`;
}

const idOfRef = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);

/**
 * Links for a schedule: the community's billable links, narrowed by the
 * schedule's audience ({ all: true } or { units: [ids] }) and, for a legacy
 * per-member schedule, by its `member`. The billing worker and pay ahead
 * (pay-ahead.ts) call this one function, so both bill the same people.
 */
export function scheduleLinks(schedule: { audience?: unknown; member?: unknown }, links: BillableLink[]): BillableLink[] {
  const audience = schedule.audience && typeof schedule.audience === "object" ? (schedule.audience as Record<string, unknown>) : null;
  const units: string[] | null = Array.isArray(audience?.units) ? (audience!.units as unknown[]).map(String) : null;
  const member = idOfRef(schedule.member);
  return links.filter((l) => (!units || units.includes(l.unit)) && (!member || l.member === member));
}

/** A schedule charge as the key reader needs it. */
export interface ScheduleChargeRow {
  member?: unknown;
  unit?: unknown;
  source?: string | null;
  source_id?: string | null;
  period_start?: string | null;
  status?: string | null;
}

/**
 * The keys of the schedule charges that exist (canceled ones do not count):
 * what `chargesDueForPeriod` must not make again. The worker and pay ahead
 * read existing charges through this one function.
 */
export function existingScheduleKeys(charges: Iterable<ScheduleChargeRow>, splitSchedules: (scheduleId: string) => boolean): Set<string> {
  const keys = new Set<string>();
  for (const c of charges) {
    if (c.status === "canceled") continue;
    const unit = idOfRef(c.unit);
    if (c.source !== "schedule" || !c.source_id || !unit || !c.period_start) continue;
    keys.add(chargeKey(c.source_id, unit, c.period_start.slice(0, 7), splitSchedules(c.source_id) ? idOfRef(c.member) : null));
  }
  return keys;
}

function isOwner(l: BillableLink): boolean {
  return (l.member_type ?? "owner") === "owner";
}

/** The link overlaps the period (starts on or before its end, ends on or after its start). */
function activeIn(l: BillableLink, p: Period): boolean {
  const start = l.start_date?.slice(0, 10);
  const end = l.end_date?.slice(0, 10);
  if (start && start > p.end) return false;
  if (end && end < p.start) return false;
  return true;
}

function inAudience(l: BillableLink, audience: ScheduleLike["audience"]): boolean {
  if (!audience || audience.all) return true;
  if (Array.isArray(audience.units)) return audience.units.includes(l.unit);
  return true;
}

/** Fraction of the period the link covers, when it starts inside it. */
function prorationFor(l: BillableLink, p: Period): { fraction: number; prorated: boolean } {
  const start = l.start_date?.slice(0, 10);
  if (!start || start <= p.start) return { fraction: 1, prorated: false };
  const total = dayNumber(p.end) - dayNumber(p.start) + 1;
  const covered = dayNumber(p.end) - dayNumber(start) + 1;
  return { fraction: covered / total, prorated: true };
}

/**
 * Split `totalCents` across links by ownership percentage. Equal shares when
 * any percentage is missing. Rounding remainder goes to the first link so the
 * shares always sum to the total.
 */
export function splitCents(totalCents: number, links: BillableLink[]): number[] {
  const allKnown = links.every((l) => typeof l.ownership_percentage === "number" && l.ownership_percentage > 0);
  const weights = allKnown ? links.map((l) => l.ownership_percentage as number) : links.map(() => 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const shares = weights.map((w) => Math.floor((totalCents * w) / sum));
  const remainder = totalCents - shares.reduce((a, b) => a + b, 0);
  shares[0] = shares[0]! + remainder;
  return shares;
}

/**
 * The group a schedule belongs to, as the split reads it: every sibling,
 * paused ones included (their cut is still theirs), in id order. Undefined for
 * a schedule with no group.
 */
export function scheduleGroupOf(
  schedule: { schedule_group?: string | null },
  all: ReadonlyArray<{ id: string; schedule_group?: string | null; fund?: unknown; fund_share_bps?: number | null; amount?: unknown }>,
): GroupShare[] | undefined {
  if (!schedule.schedule_group) return undefined;
  return all
    .filter((s) => s.schedule_group === schedule.schedule_group)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((s) => ({ scheduleId: s.id, fundId: idOfRef(s.fund), bps: Number(s.fund_share_bps ?? 0), amountCents: Math.round(Number(s.amount ?? 0) * 100) || 0 }));
}

/** Whether a schedule makes one charge per co-owner (its charge keys then carry the member). */
export function splitsByOwner(schedule: Parameters<typeof splitOf>[0]): boolean {
  return splitOf(schedule).coOwner === "ownership";
}

export function chargesDueForPeriod(
  schedule: ScheduleLike,
  links: BillableLink[],
  asOf: string,
  opts: ChargesOpts = {},
): ChargeDraft[] {
  if (schedule.status && schedule.status !== "active") return [];
  const existing = opts.existingKeys instanceof Set ? opts.existingKeys : new Set(opts.existingKeys ?? []);
  const split = splitOf(schedule);
  // A row not yet rewritten billed `per_unit_rate` as the amount per unit (no unit carried a rate).
  const method = split.legacy && split.method === "unit_rate" ? "equal" : split.method;
  const baseCents = cents(Number(schedule.amount) || 0);
  const months = CADENCE_MONTHS[cadenceOf(schedule)];
  const facts = new Map((opts.units ?? []).map((u) => [u.unitId, u]));
  const shareAt = opts.group?.findIndex((g) => g.scheduleId === schedule.id) ?? -1;
  const out: ChargeDraft[] = [];

  const byUnit = new Map<string, BillableLink[]>();
  for (const l of links) {
    if (!isOwner(l) || !inAudience(l, schedule.audience)) continue;
    const list = byUnit.get(l.unit) ?? [];
    list.push(l);
    byUnit.set(l.unit, list);
  }

  const grouped = shareAt >= 0 && opts.group!.length > 1;
  for (const p of periodsFor(schedule, asOf)) {
    const title = `${schedule.title} — ${p.installment ? installmentLabel(p.start, p.installment) : periodLabel(p.start, p.end)}`;
    const draft = (l: BillableLink, amountCents: number, member?: string): ChargeDraft | null => {
      const key = chargeKey(schedule.id, l.unit, p.key, member);
      if (existing.has(key)) return null;
      const { fraction, prorated } = prorationFor(l, p);
      const amount = Math.round(amountCents * fraction);
      if (amount <= 0) return null;
      return {
        key,
        schedule: schedule.id,
        unit: l.unit,
        member: l.member,
        period: p.key,
        period_start: p.start,
        period_end: p.end,
        due_date: p.due,
        amount: fromCents(amount),
        prorated,
        title,
        request_type: "monthly_dues",
        source: "schedule",
        source_id: schedule.id,
        ...(p.installment ? { installment: p.installment } : {}),
      };
    };

    const active: SplitUnit[] = [];
    for (const [unitId, unitLinks] of byUnit) {
      const now = unitLinks.filter((l) => activeIn(l, p));
      if (!now.length) continue;
      const u = facts.get(unitId);
      active.push({ unitId, label: u?.label ?? unitId, duesRateCents: u?.duesRateCents ?? null, weight: u?.weight ?? null, links: now });
    }
    if (!active.length) continue;

    const result = unitAmounts(method, baseCents, active, months);
    if ("refused" in result) {
      opts.onSkip?.(result.refused, p.key, true);
      continue;
    }
    for (const refusal of result.skipped) opts.onSkip?.(refusal, p.key, false);
    // Installments of a group: every sibling's period amount for each unit, so
    // the installment of the whole is split across the funds (installmentSlices).
    const siblings =
      p.installment && grouped && method !== "unit_rate"
        ? opts.group!.map((g, j) => (j === shareAt ? result : unitAmounts(method, g.amountCents ?? 0, active, months)))
        : null;

    for (const u of active) {
      let unitCents = result.amounts.get(u.unitId);
      if (unitCents == null) continue;
      if (p.installment) {
        const i = p.installment;
        if (method === "unit_rate" && grouped) unitCents = installmentSlices(fundShares(unitCents, opts.group!), i.of, i.n - 1)[shareAt]!;
        else if (siblings) {
          const shares = siblings.map((r) => ("refused" in r ? 0 : (r.amounts.get(u.unitId) ?? 0)));
          unitCents = installmentSlices(shares, i.of, i.n - 1)[shareAt]!;
        } else unitCents = installmentsOf(unitCents, i.of)[i.n - 1]!;
      } else if (method === "unit_rate" && grouped) unitCents = fundShares(unitCents, opts.group!)[shareAt]!;
      for (const share of ownerShares(unitCents, u.links, split.coOwner)) {
        const link = u.links.find((l) => l.member === share.memberId)!;
        const d = draft(link, share.cents, split.coOwner === "ownership" ? share.memberId : undefined);
        if (d) out.push(d);
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Late fees
// ---------------------------------------------------------------------------

const OPEN_STATUSES = new Set(["active", "partially_paid", "overdue"]);

function isOpen(c: ChargeLike): boolean {
  return OPEN_STATUSES.has(c.status ?? "") && Number(c.amount_remaining ?? 0) > 0;
}

/** A skip the board made on the "will post" list (§19.8), stored on the parent charge. */
export interface FeeSkip {
  kind: "late_fee" | "interest";
  /** A late fee's period (`once` or `YYYY-MM`); an interest month (`YYYY-MM`). */
  period: string;
  by?: string | null;
  at?: string | null;
}

/** The skips stamped on a charge's `metadata.fee_skips`. */
export function feeSkipsOf(c: { metadata?: unknown }): FeeSkip[] {
  let m = c.metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return [];
    }
  }
  const list = m && typeof m === "object" ? (m as { fee_skips?: unknown }).fee_skips : null;
  return Array.isArray(list) ? list.filter((x): x is FeeSkip => !!x && typeof x === "object" && typeof (x as FeeSkip).period === "string") : [];
}

/** No late fee on these parents (§19.2, D-76): fees and interest are not installments, nor is a balance brought forward. */
const NO_LATE_FEE = new Set(["late_fee", "interest", "collection_cost", "balance_forward"]);

/** The fee on one late installment, before the cap: flat, percent of what is left, or the greater of flat and percent of the installment. */
export function lateFeeCents(policy: Pick<LateFeePolicy, "amount" | "kind" | "percent">, charge: Pick<ChargeLike, "amount" | "amount_remaining">): number {
  const kind = policy.kind ?? LATE_FEE_DEFAULTS.kind;
  if (kind === "percent") return Math.round((cents(Number(charge.amount_remaining ?? 0)) * policy.amount) / 100);
  if (kind === "greater_of") {
    const flat = cents(Number(policy.amount) || 0);
    const pct = Math.round((cents(Number(charge.amount ?? 0)) * (Number(policy.percent) || 0)) / 100);
    return Math.max(flat, pct);
  }
  return cents(policy.amount);
}

/** One installment of a payment plan: its lines, and the line a late fee on it is posted on. */
interface PlanInstallmentGroup {
  /** Its lines still counted (not canceled). */
  lines: ChargeLike[];
  /** Every line it ever had, waived ones too: the fees already on any of them count (7.3). */
  ids: string[];
  /** The first line in apply order that may carry a fee; none: the installment never earns one. */
  carrier: ChargeLike | null;
}

/**
 * Which installment a plan line belongs to: its plan and `plan_line.n`
 * (as `installmentsOf` and `planState` read it), so two installments an
 * ending moved onto one day stay two; the due date for a line with no
 * `plan_line`.
 */
export function planInstallmentKeyOf(c: Pick<ChargeLike, "source_id" | "due_date" | "metadata">): string {
  const n = planLineOf(c.metadata)?.n;
  return `${c.source_id}|${n != null ? `n${n}` : String(c.due_date ?? "").slice(0, 10)}`;
}

/** A plan line that may carry the installment's late fee: a charge, a brought-forward balance's assessments part included (§4.2). */
const mayCarryFee = (c: ChargeLike) => chargeKindOf(c.request_type, chargePartOf(c.metadata)) === "charge";

/**
 * A plan's installments (docs/spec-payment-plans.md §4.2): its lines
 * (`source: 'plan'`) of one plan and one `plan_line.n` are one installment.
 * Lines keep their apply order in `metadata.plan_line.k`. A line waived in
 * full (canceled) no longer counts toward it, but the fees already posted on
 * it still do (`closed`: the canceled plan lines, which `charges` leaves out).
 */
function planInstallmentGroups(charges: ChargeLike[], closed: Iterable<ChargeLike> = []): Map<string, PlanInstallmentGroup> {
  const groups = new Map<string, PlanInstallmentGroup>();
  const lineOrder = (c: ChargeLike) => planLineOf(c.metadata)?.k ?? Number.MAX_SAFE_INTEGER;
  const seen = new Set<string>();
  for (const c of [...charges, ...closed]) {
    if (c.source !== "plan" || !c.source_id || !c.due_date || c.status === "draft" || seen.has(c.id)) continue;
    seen.add(c.id);
    const key = planInstallmentKeyOf(c);
    const g = groups.get(key) ?? { lines: [], ids: [], carrier: null };
    g.ids.push(c.id);
    if (c.status !== "canceled") g.lines.push(c);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.lines.sort((a, b) => lineOrder(a) - lineOrder(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    g.carrier = g.lines.find(mayCarryFee) ?? null;
  }
  return groups;
}

/**
 * `charges` must include every non-canceled charge for the org, paid late fees
 * included: a fee already applied for a period is how duplicates are avoided.
 *
 * A payment plan's installment is one late installment however many lines it
 * has (§4.2, D-184): one fee, computed on the installment (flat; percent of
 * what is left of it; the greater of flat and percent of its whole amount),
 * posted on its first line in apply order that may carry one; repeat and cap
 * per installment.
 */
export function lateFeesToApply(
  charges: ChargeLike[],
  policy: LateFeePolicy,
  asOf: string,
  /** Charges with a bank payment on its way (pending-payments.ts): never late while it clears. */
  onTheirWay: Iterable<string> = [],
  /** Plan lines waived in full (canceled): a fee already on one still counts for its installment. */
  closedPlanLines: Iterable<ChargeLike> = [],
): LateFeeDraft[] {
  if (!policy.enabled || !(Number(policy.amount) > 0 || (policy.kind === "greater_of" && Number(policy.percent) > 0))) return [];
  const clearing = new Set(onTheirWay);
  const today = asOf.slice(0, 10);
  const grace = Math.max(0, Math.floor(policy.grace_days ?? LATE_FEE_DEFAULTS.graceDays));
  const repeat = policy.repeat ?? LATE_FEE_DEFAULTS.repeat;
  const period = repeat === "monthly" ? monthKey(today) : "once";
  const capCents = typeof policy.cap === "number" && policy.cap > 0 ? cents(policy.cap) : null;

  // Existing fees per original charge: total applied, and the periods fed.
  const feeTotals = new Map<string, number>();
  const feePeriods = new Map<string, Set<string>>();
  for (const c of charges) {
    if (c.request_type !== "late_fee" || !c.source_id || c.status === "canceled") continue;
    feeTotals.set(c.source_id, (feeTotals.get(c.source_id) ?? 0) + cents(Number(c.amount ?? 0)));
    const fed = feePeriods.get(c.source_id) ?? new Set<string>();
    fed.add("once");
    if (c.period_start) fed.add(monthKey(c.period_start));
    feePeriods.set(c.source_id, fed);
  }

  // A plan installment's fees count together, whichever of its lines carries them.
  const installments = planInstallmentGroups(charges, closedPlanLines);
  const installmentOf = new Map<string, PlanInstallmentGroup>();
  for (const g of installments.values()) for (const c of g.lines) installmentOf.set(c.id, g);

  const out: LateFeeDraft[] = [];
  for (const c of charges) {
    // A balance brought forward never earns a late fee (D-76): it is not an
    // installment, and its old fees are already its own fees part. Nor do
    // interest and collection costs (§19.2).
    if (!c.due_date) continue;
    const plan = installmentOf.get(c.id);
    // A plan installment draws its fee on its carrier only, which may be a
    // brought-forward balance's assessments part: in a plan it is an installment.
    if (c.source === "plan" ? !plan || plan.carrier !== c : NO_LATE_FEE.has(c.request_type)) continue;
    // The charge, or a plan installment's open lines: open, and not all on their way.
    const open = plan ? plan.lines.filter(isOpen) : isOpen(c) ? [c] : [];
    if (!open.length || open.every((x) => clearing.has(x.id))) continue;
    const late = addDays(c.due_date.slice(0, 10), grace) < today;
    if (!late) continue;
    const parents = plan ? plan.ids : [c.id];
    if (parents.some((id) => feePeriods.get(id)?.has(period))) continue;
    // Skipped on the "will post" list (§19.8): nothing for that period.
    if (feeSkipsOf(c).some((k) => k.kind === "late_fee" && k.period === period)) continue;

    const basis = plan
      ? {
          amount: fromCents(plan.lines.reduce((s, x) => s + cents(Number(x.amount ?? 0)), 0)),
          amount_remaining: fromCents(open.reduce((s, x) => s + cents(Number(x.amount_remaining ?? 0)), 0)),
        }
      : c;
    let feeCents = lateFeeCents(policy, basis);
    const charged = parents.reduce((s, id) => s + (feeTotals.get(id) ?? 0), 0);
    if (capCents !== null) feeCents = Math.min(feeCents, capCents - charged);
    if (feeCents <= 0) continue;

    const line = plan ? planLineOf(c.metadata) : null;
    out.push({
      key: `late_fee:${c.id}:${period}`,
      charge: c.id,
      member: c.member,
      unit: c.unit ?? null,
      amount: fromCents(feeCents),
      period,
      due_date: today,
      title: plan
        ? `Late fee — payment plan${line ? ` ${line.n} of ${line.of}` : ""}, due ${dayLabel(c.due_date)}`
        : `Late fee — ${period === "once" ? `due ${dayLabel(c.due_date)}` : periodLabel(today, today)}`,
      request_type: "late_fee",
      source: "late_fee",
      source_id: c.id,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Autopay
// ---------------------------------------------------------------------------

/**
 * Runs for `asOf`, per charge due date and never early (core/shared/billing/
 * autopay.ts holds the rules: scope, ceiling, the 10-day notice, the retry).
 * `alreadyCharged` holds member ids with an autopay attempt today; the worker
 * knows that, the engine does not.
 */
export function autopayRunsFor(
  asOf: string,
  methods: MethodLike[],
  openCharges: ChargeLike[],
  alreadyCharged: Iterable<string> = [],
  /** Charges with a bank payment on its way (pending-payments.ts): never charged a second time. */
  onTheirWay: Iterable<string> = [],
  history: AutopayHistory = {},
): AutopayRun[] {
  return planAutopay(asOf, methods, openCharges, history, { alreadyCharged, onTheirWay }).runs;
}

export { planAutopay, autopayNotices } from "./autopay";
export type { AutopayRun, AutopayHistory, AutopayAttempt, AutopayNotice, AutopayNoticeRecord } from "./autopay";
