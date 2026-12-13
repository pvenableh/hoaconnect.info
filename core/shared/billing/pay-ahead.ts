/**
 * Pay ahead (docs/spec-payments-owner.md §2.9, package 2.8). Pure, integer
 * cents, no clock.
 *
 * An owner pays the next 3, 6 or 12 months of their recurring dues in one
 * payment. The months are the charges the billing worker would post on their
 * own days, made by the worker's own engine (engine.ts: `scheduleLinks`,
 * `existingScheduleKeys`, `chargesDueForPeriod`) under the worker's own key,
 * one per schedule (so one per fund) per period. They are posted by the
 * webhook only when the payment succeeds (core/server/utils/pay-ahead.ts);
 * until then they travel in the payment's metadata (`ahead_*`).
 */
import { chargeKey, chargesDueForPeriod, existingScheduleKeys, scheduleGroupOf, scheduleLinks, splitsByOwner, type BillableLink, type ScheduleChargeRow, type ScheduleLike, type UnitFacts } from "./engine";
import { linePaused, scheduleFundFor } from "./schedule-fund";
import { STRIPE_METADATA_VALUE_MAX } from "./charge-detail";
import type { QuoteCharge } from "./quote";

export const PAY_AHEAD_MONTHS = [3, 6, 12] as const;
export type AheadMonths = (typeof PAY_AHEAD_MONTHS)[number];
export const isAheadMonths = (n: unknown): n is AheadMonths => PAY_AHEAD_MONTHS.includes(n as AheadMonths);

/** A `payment_schedules` row as pay ahead reads it. */
export interface AheadSchedule extends ScheduleLike {
  fund?: unknown;
  member?: unknown;
}

/** One month (one schedule's period) paid ahead. */
export interface AheadCharge {
  /** The worker's key (engine.ts `chargeKey`). */
  key: string;
  /** schedule:unit:YYYY-MM:member, whatever the schedule's split. */
  matchKey: string;
  scheduleId: string;
  unitId: string;
  memberId: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  cents: number;
  title: string;
  /** The schedule's fund; null reads as Operating. */
  fundId: string | null;
}

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);

/** The `dedupe_key` a schedule charge carries, made by the worker or by pay ahead. */
export const duesDedupeKey = (key: string): string => `dues:${key}`;

/** schedule:unit:YYYY-MM:member — one month of one member's dues, split or not. */
export const aheadMatchKey = (scheduleId: string, unitId: string, periodStart: string, memberId: string): string =>
  `${scheduleId}:${unitId}:${periodStart.slice(0, 7)}:${memberId}`;

/**
 * The months paid ahead: from the first day of the month after `today` for
 * `months` calendar months (`end` is the last day). The current month is never
 * in it: what is posted now is in the bills.
 */
export function aheadWindow(today: string, months: number): { start: string; end: string } {
  const [y, m] = today.slice(0, 10).split("-").map(Number) as [number, number];
  const startIdx = y * 12 + (m - 1) + 1;
  const endIdx = startIdx + Math.max(1, Math.floor(months)); // first month after the window
  const at = (idx: number) => ({ y: Math.floor(idx / 12), m: (idx % 12) + 1 });
  const s = at(startIdx);
  const e = at(endIdx);
  const lastDay = new Date(Date.UTC(e.y, e.m - 1, 0)).getUTCDate();
  const prev = at(endIdx - 1);
  return { start: `${s.y}-${pad(s.m)}-01`, end: `${prev.y}-${pad(prev.m)}-${pad(lastDay)}` };
}

export interface PlanPayAheadInput {
  orgId: string;
  memberId: string;
  today: string;
  months: number;
  schedules: AheadSchedule[];
  funds: ReadonlyArray<{ id: string; organization?: unknown; kind?: string | null; status?: string | null; date_created?: string | null }>;
  /** Every billable link of the community (owners and tenants; archived and inactive members left out), as the worker reads them. */
  links: BillableLink[];
  /** The community's schedule charges with a period in the window (any member): what exists. */
  charges: ScheduleChargeRow[];
  /** The community's units, for a split by dues rate or percentage interest (engine.ts). */
  units?: readonly UnitFacts[];
  /** The `funds` feature: off, a line billing another fund is paused and cannot be paid ahead. */
  fundsOn?: boolean;
  /** Months already in a pay-ahead payment that is clearing (`aheadKeysOnTheirWay`). */
  onTheirWayKeys?: ReadonlySet<string>;
}

/** The months `months` of pay ahead would make for the member, oldest first, then by schedule. */
export function planPayAhead(input: PlanPayAheadInput): AheadCharge[] {
  if (!isAheadMonths(input.months)) return [];
  const win = aheadWindow(input.today, input.months);
  const split = new Set(input.schedules.filter((s) => splitsByOwner(s)).map((s) => s.id));
  const existingKeys = existingScheduleKeys(input.charges, (sid) => split.has(sid));
  const out: AheadCharge[] = [];
  for (const s of input.schedules) {
    if (s.status !== "active") continue;
    const target = scheduleFundFor(input.orgId, input.funds, s.fund);
    if (!target.ok || linePaused(input.funds, target.fund, input.fundsOn)) continue;
    const schedule: ScheduleLike = { ...s, amount: Number(s.amount), generate_days_ahead: 0 };
    const opts = { existingKeys, units: input.units, group: scheduleGroupOf(s, input.schedules) };
    for (const d of chargesDueForPeriod(schedule, scheduleLinks(s, input.links), win.end, opts)) {
      if (d.member !== input.memberId || d.period_start < win.start || d.period_start > win.end) continue;
      const matchKey = aheadMatchKey(s.id, d.unit, d.period_start, d.member);
      if (input.onTheirWayKeys?.has(matchKey)) continue;
      const cents = Math.round(d.amount * 100);
      if (cents <= 0) continue;
      out.push({
        key: d.key,
        matchKey,
        scheduleId: s.id,
        unitId: d.unit,
        memberId: d.member,
        periodStart: d.period_start,
        periodEnd: d.period_end,
        dueDate: d.due_date,
        cents,
        title: d.title,
        fundId: target.fund,
      });
    }
  }
  return out.sort((a, b) => (a.dueDate !== b.dueDate ? (a.dueDate < b.dueDate ? -1 : 1) : a.scheduleId < b.scheduleId ? -1 : a.scheduleId > b.scheduleId ? 1 : 0));
}

/** The choices that would make at least one month. */
export function aheadOffered(input: Omit<PlanPayAheadInput, "months">): AheadMonths[] {
  return PAY_AHEAD_MONTHS.filter((months) => planPayAhead({ ...input, months }).length > 0);
}

/** The virtual id a month has in the quote: never a charge id, never in `charge_ids`. */
export const AHEAD_ID_PREFIX = "ahead:";
export const isAheadId = (id: string): boolean => id.startsWith(AHEAD_ID_PREFIX);

/** The months as charges the quote prices like any other (one fee on the whole payment). */
export function aheadQuoteCharges(months: AheadCharge[]): QuoteCharge[] {
  return months.map((m, i) => ({
    id: `${AHEAD_ID_PREFIX}${i}`,
    fundId: m.fundId,
    remainingCents: m.cents,
    dueDate: m.dueDate,
    requestType: "monthly_dues",
    createdAt: null,
    title: m.title,
    source: "schedule",
  }));
}

// ---------------------------------------------------------------------------
// Metadata (spec §2.9.2): what the webhook posts from.
// ---------------------------------------------------------------------------

/** One month as it travels: the webhook reads the schedule's title and fund when it posts. */
export interface AheadEntry {
  scheduleId: string;
  unitId: string;
  periodStart: string;
  periodEnd: string;
  cents: number;
}

const CHUNK = /^ahead_p(\d*)$/;
/** Every metadata key pay ahead writes. */
export const AHEAD_KEY = /^ahead_(months|cents|s|u|p\d*)$/;

export function payAheadMetadata(months: number, charges: AheadCharge[]): Record<string, string> {
  if (!charges.length) return {};
  const sIds = [...new Set(charges.map((c) => c.scheduleId))];
  const uIds = [...new Set(charges.map((c) => c.unitId))];
  const out: Record<string, string> = {
    ahead_months: String(months),
    ahead_cents: String(charges.reduce((s, c) => s + c.cents, 0)),
    ahead_s: sIds.join(","),
    ahead_u: uIds.join(","),
  };
  let n = 1;
  let cur = "";
  for (const c of charges) {
    const entry = `${sIds.indexOf(c.scheduleId)}.${uIds.indexOf(c.unitId)}.${c.periodStart}.${c.periodEnd}.${c.cents}`;
    const next = cur ? `${cur};${entry}` : entry;
    if (next.length > STRIPE_METADATA_VALUE_MAX && cur) {
      out[n === 1 ? "ahead_p" : `ahead_p${n}`] = cur;
      n++;
      cur = entry;
    } else cur = next;
  }
  out[n === 1 ? "ahead_p" : `ahead_p${n}`] = cur;
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The months a payment's metadata (Stripe's, or the transaction row's) pays ahead; null when none. */
export function payAheadFromMetadata(raw: unknown): { months: number; cents: number; entries: AheadEntry[] } | null {
  const md = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sIds = typeof md.ahead_s === "string" ? md.ahead_s.split(",").filter(Boolean) : [];
  const uIds = typeof md.ahead_u === "string" ? md.ahead_u.split(",").filter(Boolean) : [];
  const parts = Object.entries(md)
    .map(([k, v]) => ({ m: CHUNK.exec(k), v }))
    .filter((p) => p.m && typeof p.v === "string" && p.v)
    .sort((a, b) => Number(a.m![1] || 1) - Number(b.m![1] || 1))
    .flatMap((p) => String(p.v).split(";"));
  const entries: AheadEntry[] = [];
  for (const part of parts) {
    const [si, ui, start, end, c] = part.split(".");
    const scheduleId = sIds[Number(si)];
    const unitId = uIds[Number(ui)];
    const cents = Number(c);
    if (!scheduleId || !unitId || !DAY.test(start ?? "") || !DAY.test(end ?? "") || !Number.isInteger(cents) || cents <= 0) continue;
    entries.push({ scheduleId, unitId, periodStart: start!, periodEnd: end!, cents });
  }
  if (!entries.length) return null;
  return { months: Number(md.ahead_months) || 0, cents: entries.reduce((s, e) => s + e.cents, 0), entries };
}

/** What a payment pays ahead, in cents (0 when it pays none). */
export function aheadCentsOf(metadata: unknown): number {
  return payAheadFromMetadata(metadata)?.cents ?? 0;
}

/** The months pending pay-ahead payments are paying, as match keys (spec §2.9.6). */
export function aheadKeysOnTheirWay(transactions: Iterable<{ status?: string | null; member?: unknown; metadata?: unknown }>): Set<string> {
  const out = new Set<string>();
  for (const tx of transactions) {
    if (tx.status !== "pending") continue;
    const md = tx.metadata && typeof tx.metadata === "object" ? (tx.metadata as Record<string, unknown>) : {};
    const member = idOf(tx.member) ?? (typeof md.member_id === "string" ? md.member_id : null);
    const plan = payAheadFromMetadata(md);
    if (!member || !plan) continue;
    for (const e of plan.entries) out.add(aheadMatchKey(e.scheduleId, e.unitId, e.periodStart, member));
  }
  return out;
}

/** A charge's match key, when it is a schedule charge. */
export function chargeMatchKey(c: { source?: string | null; source_id?: string | null; unit?: unknown; period_start?: string | null; member?: unknown }): string | null {
  const unit = idOf(c.unit);
  const member = idOf(c.member);
  if (c.source !== "schedule" || !c.source_id || !unit || !member || !c.period_start) return null;
  return aheadMatchKey(c.source_id, unit, c.period_start, member);
}

/** The worker's key for an entry (split schedules key by member), for `dedupe_key`. */
export function entryKey(e: AheadEntry, memberId: string, split: boolean): string {
  return chargeKey(e.scheduleId, e.unitId, e.periodStart.slice(0, 7), split ? memberId : null);
}

/** Words: "January–March 2027" for the months a payment covers. */
export function aheadSpan(charges: ReadonlyArray<{ periodStart: string; periodEnd: string }>): string {
  if (!charges.length) return "";
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const first = charges.reduce((a, c) => (c.periodStart < a ? c.periodStart : a), charges[0]!.periodStart);
  const last = charges.reduce((a, c) => (c.periodEnd > a ? c.periodEnd : a), charges[0]!.periodEnd);
  const [ay, am] = first.split("-").map(Number) as [number, number];
  const [by, bm] = last.split("-").map(Number) as [number, number];
  if (ay === by && am === bm) return `${MONTHS[am - 1]} ${ay}`;
  if (ay === by) return `${MONTHS[am - 1]}–${MONTHS[bm - 1]} ${ay}`;
  return `${MONTHS[am - 1]} ${ay}–${MONTHS[bm - 1]} ${by}`;
}

/** Stripe merges metadata: pay-ahead keys the new metadata drops are unset with "". */
export function clearedAheadKeys(had: Record<string, unknown>, next: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(had)) if (AHEAD_KEY.test(k) && !(k in (next ?? {}))) out[k] = "";
  return out;
}
