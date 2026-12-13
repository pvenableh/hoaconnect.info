/**
 * What a dues schedule bills, worked out the same way for the billing worker
 * and the dues wizard's preview (docs/spec-payments-desk.md §4.3): the worker's
 * `generate` and `planDuesRun` both call `scheduleDrafts`, and both build their
 * units and links with the two readers here, so the preview is the worker's
 * first run.
 *
 * Pure, with relative imports only: the standalone worker loads it.
 */
import {
  chargesDueForPeriod,
  periodsFor,
  scheduleGroupOf,
  scheduleLinks,
  type BillableLink,
  type ChargeDraft,
  type ChargesOpts,
  type Installment,
  type ScheduleLike,
  type UnitFacts,
} from "./engine";
import { linePaused, scheduleFundFor } from "./schedule-fund";
import { financeLevelOf, levelIncludes, levelLabel } from "../finance/levels";
import type { SplitRefusal } from "./split";

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v);

/** `hoa_units` rows as the split reads them. */
export function unitFactsOf(rows: ReadonlyArray<any>): UnitFacts[] {
  return rows.map((u) => ({
    unitId: String(u.id),
    label: String(u.unit_number ?? ""),
    duesRateCents: u.dues_rate == null || u.dues_rate === "" ? null : Math.round(Number(u.dues_rate) * 100),
    weight: u.voting_weight == null || u.voting_weight === "" ? null : Number(u.voting_weight),
  }));
}

/** `hoa_member_units` rows of the community's active members, archived links left out. */
export function billableLinksOf(rows: ReadonlyArray<any>, activeMembers: { has(id: string): boolean }): BillableLink[] {
  return rows
    .filter((l) => l.status !== "archived")
    .map((l) => ({
      member: idOf(l.member_id)!,
      unit: idOf(l.unit_id)!,
      start_date: l.start_date,
      end_date: l.end_date,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit,
      member_type: l.member_type,
    }))
    .filter((l) => l.member && l.unit && activeMembers.has(l.member));
}

export interface ScheduleDraftsInput {
  orgId: string;
  /** The schedule row as Directus returns it. */
  schedule: any;
  /** Every schedule of the community (a `unit_rate` group divides by its siblings' shares). */
  schedules: ReadonlyArray<any>;
  funds: ReadonlyArray<any>;
  units: readonly UnitFacts[];
  links: BillableLink[];
  asOf: string;
  existingKeys?: ChargesOpts["existingKeys"];
  onSkip?: ChargesOpts["onSkip"];
  /** The `funds` feature (`featureOn`): off, a line billing another fund is paused. */
  fundsOn?: boolean;
}

export type ScheduleDrafts = { ok: true; fund: string | null; drafts: ChargeDraft[] } | { ok: false; reason: string; paused?: boolean };

/** The charges one schedule makes as of a day, and the fund they land in. */
export function scheduleDrafts(input: ScheduleDraftsInput): ScheduleDrafts {
  const s = input.schedule;
  // A closed fund, or one that is not this community's, takes no new charges.
  const target = scheduleFundFor(input.orgId, input.funds as any[], s.fund);
  if (target.ok === false) return { ok: false, reason: target.reason };
  if (linePaused(input.funds as any[], target.fund, input.fundsOn)) {
    return { ok: false, paused: true, reason: "funds are off here, so it is paused" };
  }
  const schedule: ScheduleLike = { ...s, amount: Number(s.amount) };
  return {
    ok: true,
    fund: target.fund,
    drafts: chargesDueForPeriod(schedule, scheduleLinks(s, input.links), input.asOf, {
      existingKeys: input.existingKeys,
      units: input.units,
      group: scheduleGroupOf(s, input.schedules as any[]),
      onSkip: input.onSkip,
    }),
  };
}

// ── A paused line (plan-payments-easy Decided 13) ──────────────────────────

/**
 * Where a paused line's `last_generated_period` moves to, or null to leave it:
 * the newest period already due on `asOf`. Without this the engine would bill
 * every month of the pause once funds are back. A period not yet due stays,
 * so the line resumes from the next due date.
 */
export function pausedWatermark(schedule: any, asOf: string): string | null {
  const day = asOf.slice(0, 10);
  return periodsFor(schedule, day).filter((p) => p.due <= day).at(-1)?.key ?? null;
}

/** Why a paused line posts nothing, for the schedule's note. */
export function pausedNote(fundName: string, modules: unknown): string {
  const level = financeLevelOf(modules);
  const why = levelIncludes(level, "funds") ? "Funds are turned off" : `The ${levelLabel(level)} level doesn't include funds`;
  return `${fundName} bills are paused. ${why}, so nothing posts to ${fundName}. When funds are back they start from the next due date, and the months in between are never billed.`;
}

// ── The preview ────────────────────────────────────────────────────────────

export interface DuesCharge {
  scheduleId: string;
  unitId: string;
  memberId: string;
  fundId: string | null;
  cents: number;
  dueDate: string;
  period: string;
  prorated: boolean;
}

export interface DuesPeriod {
  /** `YYYY-MM` of the period start. */
  key: string;
  start: string;
  end: string;
  due: string;
  /** A monthly installment of a longer period (PB.9a). */
  installment?: Installment;
  charges: DuesCharge[];
  byFund: Array<{ fundId: string | null; cents: number }>;
  totalCents: number;
}

export interface DuesPlan {
  periods: DuesPeriod[];
  /** Homes left out, and why. */
  skipped: SplitRefusal[];
  /** The whole run is refused (percentage interest missing somewhere). */
  refused: SplitRefusal | null;
  /** Funds whose lines are paused: they post nothing. */
  paused?: string[];
}

const audienceUnits = (s: any): string[] | null => (Array.isArray(s?.audience?.units) ? s.audience.units.map(String) : null);

/**
 * The charges the worker would make on `asOf` from these schedules (one group's
 * rows), and the homes it would leave out. Writes nothing.
 */
export function planDuesRun(
  orgId: string,
  rows: ReadonlyArray<any>,
  units: readonly UnitFacts[],
  links: BillableLink[],
  funds: ReadonlyArray<any>,
  asOf: string,
  existingKeys?: ChargesOpts["existingKeys"],
  fundsOn?: boolean,
): DuesPlan {
  const periods = new Map<string, DuesPeriod>();
  const skips = new Map<SplitRefusal["reason"], Set<string>>();
  const skip = (reason: SplitRefusal["reason"], unitIds: string[]) => {
    const set = skips.get(reason) ?? new Set<string>();
    for (const id of unitIds) set.add(id);
    skips.set(reason, set);
  };
  let refused: SplitRefusal | null = null;
  const paused: string[] = [];

  // A paused schedule is still previewed: the preview answers "what would it bill".
  const active = rows.map((r) => ({ ...r, status: "active" }));
  for (const schedule of active) {
    const run = scheduleDrafts({
      orgId,
      schedule,
      schedules: active,
      funds,
      units,
      links,
      asOf,
      existingKeys,
      fundsOn,
      onSkip: (refusal, _period, wholeRun) => {
        if (wholeRun) refused = refusal;
        else if (refusal.reason !== "no_owner") skip(refusal.reason, refusal.unitIds);
      },
    });
    if (run.ok === false) {
      if (run.paused) paused.push(String(idOf(schedule.fund)));
      continue;
    }
    for (const d of run.drafts) {
      const p = periods.get(d.period) ?? {
        key: d.period,
        start: d.period_start,
        end: d.period_end,
        due: d.due_date,
        ...(d.installment ? { installment: d.installment } : {}),
        charges: [],
        byFund: [],
        totalCents: 0,
      };
      const cents = Math.round(d.amount * 100);
      p.charges.push({ scheduleId: d.schedule, unitId: d.unit, memberId: d.member, fundId: run.fund, cents, dueDate: d.due_date, period: d.period, prorated: d.prorated });
      p.totalCents += cents;
      const f = p.byFund.find((x) => x.fundId === run.fund);
      if (f) f.cents += cents;
      else p.byFund.push({ fundId: run.fund, cents });
      periods.set(d.period, p);
    }
  }

  // Homes with no owner never reach the engine (it walks owner links), so name them here.
  const first = active[0];
  if (first && !first.member) {
    const owned = new Set(links.filter((l) => (l.member_type ?? "owner") === "owner" && !(l.end_date && String(l.end_date).slice(0, 10) < asOf)).map((l) => l.unit));
    const wanted = audienceUnits(first) ?? units.map((u) => u.unitId);
    const none = wanted.filter((id) => !owned.has(id));
    if (none.length) skip("no_owner", none);
  }

  return {
    periods: [...periods.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    skipped: refused ? [] : [...skips].map(([reason, ids]) => ({ reason, unitIds: [...ids] })),
    refused,
    paused,
  };
}

// ── Days ───────────────────────────────────────────────────────────────────

/** `YYYY-MM-DD` shifted by whole days. */
export function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + by)).toISOString().slice(0, 10);
}

/**
 * The day a preview plans as of, so it shows a whole cycle of installments
 * (PB.9a: $533.33, $533.33, $533.34), not only the first: the run that posts
 * the `count`th one, when that is later than `postsOn`.
 */
export function previewAsOf(firstDue: string, count: number, daysAhead: number, postsOn: string): string {
  if (count <= 1) return postsOn;
  const [y, m] = firstDue.slice(0, 7).split("-").map(Number);
  const last = new Date(Date.UTC(y!, m! - 1 + count - 1, 1)).toISOString().slice(0, 10);
  const day = shiftDay(last, -daysAhead);
  return day > postsOn ? day : postsOn;
}

/** Dues are due on the first day of a period (engine.ts `periodsFor`). */
export const firstOfMonthDay = (day: string): string => `${day.slice(0, 7)}-01`;

/** The day the worker first posts a bill due on `due`: `daysAhead` before it, never before today. */
export function firstRunDay(due: string, daysAhead: number, today: string): string {
  const posts = shiftDay(due, -daysAhead);
  return posts > today ? posts : today;
}

/** The calendar day in a time zone (the worker's `BILLING_TZ` rule). */
export function dayInZone(timeZone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
