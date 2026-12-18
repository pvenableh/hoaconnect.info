/**
 * The collections desk (docs/spec-payments-desk.md §5). Pure: the route reads
 * once and hands the rows here. No second money maths: the figures are
 * `summariseMoney`'s, the households are `whoPaid`'s, and this file only says
 * how late each one is.
 *
 * Stages come from a household's oldest open due charge (D-24). A charge is
 * left out of that clock while a bank payment on it is on its way, and while
 * its home's paid-ahead credit is waiting to post (PB.A): neither is late. Both
 * are still owed, so the stages' cents plus the current households' add up to
 * the summary's outstanding (books check rule 13).
 */
import { calendarDayOf } from "../calendar-day";
import { cents } from "./charge-corrections";
import { figureRows, summariseMoney, type ChargeRowOut, type CollectedLine, type MoneySummary, type SummaryAllocation, type SummaryCharge, type SummaryFund } from "./summary";
import { daysPast, whoPaid } from "./who-paid";

export type DeskStage = "current" | "reminded" | "past_grace" | "sixty";
export type LateStage = Exclude<DeskStage, "current">;

export const LATE_STAGES: readonly LateStage[] = ["reminded", "past_grace", "sixty"];

export const STAGE_WORDS: Record<DeskStage, string> = {
  current: "Current",
  reminded: "Reminded",
  past_grace: "Past grace",
  sixty: "60+ days",
};

/** D-24: `d` days past due against the community's grace days. */
export function stageOf(daysLate: number, graceDays: number): DeskStage {
  if (daysLate <= 0) return "current";
  if (daysLate >= 60) return "sixty";
  return daysLate <= graceDays ? "reminded" : "past_grace";
}

export interface LastReminder {
  at: string;
  how: "auto" | "manual";
}

/** The newest stamp in a charge's `metadata.reminders`: the worker's stages, or a hand reminder. */
export function lastReminderOf(metadata: unknown): LastReminder | null {
  const m = metadata && typeof metadata === "object" ? (metadata as { reminders?: unknown }).reminders : null;
  if (!m || typeof m !== "object") return null;
  let best: LastReminder | null = null;
  for (const [key, value] of Object.entries(m as Record<string, unknown>)) {
    const manual = key === "manual";
    const at = manual && value && typeof value === "object" ? (value as { at?: unknown }).at : value;
    // The worker marks a stage it passed over "skipped" (billing-worker.ts): no reminder, and no date (4.6).
    if (typeof at !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(at)) continue;
    if (!best || at > best.at) best = { at, how: manual ? "manual" : "auto" };
  }
  return best;
}

export interface DeskCharge extends SummaryCharge {
  title?: string | null;
  metadata?: unknown;
  member?: { id?: string; first_name?: string | null; last_name?: string | null } | string | null;
  unit?: { id?: string; unit_number?: string | null } | string | null;
}

export interface DeskInput {
  /** The community's wall-clock day. */
  today: string;
  /** "YYYY-MM"; defaults to today's month. */
  month?: string | null;
  allocations: readonly SummaryAllocation[];
  charges: readonly DeskCharge[];
  funds?: readonly SummaryFund[];
  mode?: "test" | "live" | null;
  /** QuickBooks leads: the app's own charges stay out of the board totals. */
  leads?: boolean;
  graceDays: number;
  /** Charge ids with a pending bank payment. */
  onItsWay?: ReadonlySet<string>;
  /** Charge ids whose home's paid-ahead credit has not posted (PB.A). */
  held?: ReadonlySet<string>;
  /** Member ids with an email address. */
  withEmail?: ReadonlySet<string>;
  /** Member ids with autopay on. */
  autopay?: ReadonlySet<string>;
  /** `books_start_date` once the books are open (4.11). */
  booksStart?: string | null;
}

export interface DeskHousehold {
  key: string;
  memberId: string | null;
  name: string;
  unitLabels: string[];
  /** The homes those charges are on, by id: what a payment plan is asked for. */
  homes: Array<{ id: string; label: string }>;
  owedCents: number;
  /** The earliest due day among the charges that can be late; else among all of them. */
  oldestDue: string | null;
  daysLate: number;
  stage: DeskStage;
  lastReminder: LastReminder | null;
  onItsWayCents: number;
  heldCents: number;
  autopay: boolean;
  /** Has an email address to send to. */
  email: boolean;
  chargeIds: string[];
}

export interface Desk {
  month: { key: string; start: string; end: string };
  figures: {
    billedCents: number;
    collectedCents: number;
    ratePercent: number | null;
    rateCollectedCents: number;
    outstandingCents: number;
    byFund: Array<{ fundId: string | null; name: string; cents: number }>;
  };
  /** The rows each figure is made of. */
  ids: { billed: string[]; collected: string[]; rate: string[]; outstanding: string[] };
  stages: Array<{ stage: LateStage; households: number; cents: number }>;
  households: DeskHousehold[];
  /** "31 of 40 households paid" this month. */
  paid: { billed: number; paid: number };
  lines: CollectedLine[];
  chargeRows: ChargeRowOut[];
  graceDays: number;
  /** Set when the whole month is before the community's start date: no month figures (D-77). */
  booksStart: string | null;
}

export function collectionsDesk(input: DeskInput): Desk {
  const onItsWay = input.onItsWay ?? new Set<string>();
  const held = input.held ?? new Set<string>();
  const today = input.today;
  // `summariseMoney` cuts the month from the day it is given.
  const monthDay = input.month && input.month !== today.slice(0, 7) ? `${input.month}-01` : today;
  const summary: MoneySummary = summariseMoney({
    today: monthDay,
    allocations: input.allocations,
    charges: input.charges,
    funds: input.funds,
    mode: input.mode ?? null,
    leads: input.leads,
  });
  const { lines, chargeRows } = figureRows(summary, input.allocations, input.charges, input.funds ?? []);
  const who = whoPaid({ chargeRows, billedIds: summary.billed.ids, outstandingIds: summary.outstanding.ids, today });
  const rowById = new Map(chargeRows.map((r) => [r.id, r]));
  const chargeById = new Map(input.charges.map((c) => [String(c.id), c]));

  const households: DeskHousehold[] = who.unpaid.map((h) => {
    let oldestLate: string | null = null;
    let oldestAny: string | null = null;
    let owed = 0;
    let way = 0;
    let waiting = 0;
    let lastReminder: LastReminder | null = null;
    const units = new Set<string>();
    const homes = new Map<string, string>();
    for (const id of h.chargeIds) {
      const row = rowById.get(id);
      const left = cents(row?.remaining ?? row?.amount);
      owed += left;
      if (row?.unit) units.add(row.unit);
      const home = chargeById.get(id)?.unit;
      if (row?.unit && home && typeof home === "object" && home.id) homes.set(String(home.id), row.unit);
      const due = row?.due ?? null;
      if (due && (!oldestAny || due < oldestAny)) oldestAny = due;
      if (onItsWay.has(id)) way += left;
      else if (held.has(id)) waiting += left;
      else if (due && (!oldestLate || due < oldestLate)) oldestLate = due;
      const reminded = lastReminderOf(chargeById.get(id)?.metadata);
      if (reminded && (!lastReminder || reminded.at > lastReminder.at)) lastReminder = reminded;
    }
    const daysLate = daysPast(oldestLate, today);
    return {
      key: h.key,
      memberId: h.memberId,
      name: h.name,
      unitLabels: [...units].sort((a, b) => a.localeCompare(b, "en-US", { numeric: true })),
      homes: [...homes].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, "en-US", { numeric: true })),
      owedCents: owed,
      oldestDue: oldestLate ?? oldestAny,
      daysLate,
      stage: stageOf(daysLate, input.graceDays),
      lastReminder,
      onItsWayCents: way,
      heldCents: waiting,
      autopay: !!h.memberId && !!input.autopay?.has(h.memberId),
      email: !!h.memberId && !!input.withEmail?.has(h.memberId),
      chargeIds: h.chargeIds,
    };
  });
  households.sort((a, b) => b.daysLate - a.daysLate || b.owedCents - a.owedCents || a.name.localeCompare(b.name));

  const booksStart = calendarDayOf(input.booksStart);
  return {
    month: summary.month,
    figures: {
      billedCents: cents(summary.billed.amount),
      collectedCents: cents(summary.collected.amount),
      ratePercent: summary.rate.percent,
      rateCollectedCents: cents(summary.rate.collected),
      outstandingCents: cents(summary.outstanding.amount),
      byFund: summary.outstanding.byFund.map((f) => ({ fundId: f.fundId, name: f.name, cents: cents(f.amount) })),
    },
    ids: {
      billed: summary.billed.ids,
      collected: summary.collected.ids,
      rate: summary.rate.chargeIds,
      outstanding: summary.outstanding.ids,
    },
    stages: LATE_STAGES.map((stage) => {
      const rows = households.filter((h) => h.stage === stage);
      return { stage, households: rows.length, cents: rows.reduce((s, h) => s + h.owedCents, 0) };
    }),
    households,
    paid: { billed: who.billed, paid: who.paid },
    lines,
    chargeRows,
    graceDays: input.graceDays,
    booksStart: booksStart && summary.month.end < booksStart ? booksStart : null,
  };
}

/** The stage a tab line opens on: the longest late that has anyone, else Current. */
export function defaultStage(stages: Desk["stages"]): DeskStage {
  for (const s of [...stages].reverse()) if (s.households) return s.stage;
  return "current";
}

