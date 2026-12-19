/**
 * The schedules route's input and rows (docs/spec-payments-desk.md §3.2, §3.4).
 * A group is one "dues" decision: one `payment_schedules` row per fund, all
 * sharing everything but the fund and its amount (or, under `unit_rate`, its
 * share of each unit's rate in basis points). Pure.
 */
import { cadenceOf, type Cadence } from "./engine";
import { splitOf, type CoOwnerSplit, type SplitMethod } from "./split";

export interface GroupFundLine {
  fundId: string | null;
  /** Dollars, under `equal` and `percent_interest`. */
  amount?: number;
  /** Basis points of each unit's rate, under `unit_rate`. */
  bps?: number;
}

export interface GroupInput {
  title: string;
  who: { all: true } | { units: string[] } | { member: string };
  split_method: SplitMethod;
  co_owner_split: CoOwnerSplit;
  cadence: Cadence;
  /** PB.9a: a quarter's or a year's amount billed as monthly installments that add up exactly. */
  bill_monthly?: boolean;
  start_date: string;
  end_date?: string | null;
  generate_days_ahead?: number;
  funds: GroupFundLine[];
}

/** Whether a group bills monthly installments: asked for, on a cadence longer than a month. */
export const billsMonthly = (input: Pick<GroupInput, "bill_monthly" | "cadence">): boolean => input.bill_monthly === true && input.cadence !== "monthly";

/** Why the fund lines don't add up, or null. */
export function fundLinesRefusal(method: SplitMethod, lines: readonly GroupFundLine[]): string | null {
  const funds = lines.map((l) => l.fundId ?? "");
  if (new Set(funds).size !== funds.length) return "Each fund can appear only once.";
  if (method === "unit_rate") {
    if (lines.length === 1 && lines[0]!.bps == null) return null;
    if (lines.some((l) => !(Number.isInteger(l.bps) && l.bps! > 0))) return "Give each fund a share of the dues.";
    return lines.reduce((s, l) => s + l.bps!, 0) === 10_000 ? null : "The fund shares must add up to 100%.";
  }
  return lines.every((l) => (l.amount ?? 0) > 0) ? null : "Use an amount over zero.";
}

/** `frequency` is the older display field; the worker reads `cadence`. It has no semiannual choice. */
export function frequencyOf(cadence: Cadence): "monthly" | "quarterly" | "annually" {
  if (cadence === "monthly") return "monthly";
  return cadence === "annual" ? "annually" : "quarterly";
}

/** The old `amount_source` for a split, so a reader without the new fields still splits the same way. */
export function amountSourceOf(method: SplitMethod, coOwner: CoOwnerSplit): "fixed" | "per_unit_rate" | "ownership_pct" {
  if (method === "unit_rate") return "per_unit_rate";
  return coOwner === "ownership" ? "ownership_pct" : "fixed";
}

/** One row per fund line. */
export function scheduleRows(input: GroupInput, ctx: { orgId: string; userId: string; groupId: string }): Array<Record<string, unknown>> {
  const who = input.who;
  return input.funds.map((line) => ({
    organization: ctx.orgId,
    title: input.title,
    status: "active",
    amount: input.split_method === "unit_rate" ? 0 : line.amount,
    frequency: frequencyOf(input.cadence),
    cadence: input.cadence,
    // Only when asked: a row never names the field before scripts/add-installment-fields.ts adds it.
    ...(billsMonthly(input) ? { bill_monthly: true } : {}),
    start_date: input.start_date,
    next_payment_date: input.start_date,
    end_date: input.end_date ?? null,
    generate_days_ahead: input.generate_days_ahead ?? 14,
    fund: line.fundId,
    member: "member" in who ? who.member : null,
    audience: "member" in who ? null : who,
    amount_source: amountSourceOf(input.split_method, input.co_owner_split),
    split_method: input.split_method,
    co_owner_split: input.co_owner_split,
    schedule_group: ctx.groupId,
    fund_share_bps: input.split_method === "unit_rate" ? (line.bps ?? 10_000) : null,
    created_by: ctx.userId,
  }));
}

// ── Groups as the Recurring tab lists them (§4.5) ──────────────────────────

/** A row of GET /api/org/money/schedules. */
export interface ScheduleListRow {
  id: string;
  title?: string | null;
  status?: string | null;
  amount?: number | string | null;
  cadence?: Cadence | null;
  frequency?: string | null;
  bill_monthly?: boolean | null;
  start_date?: string | null;
  end_date?: string | null;
  next_due?: string | null;
  /** Why this line posts nothing (its fund is not offered now). */
  paused_note?: string | null;
  audience?: { all?: boolean; units?: string[] } | null;
  member?: unknown;
  home_label?: string;
  amount_source?: string | null;
  split_method?: string | null;
  co_owner_split?: string | null;
  schedule_group?: string | null;
  fund_share_bps?: number | null;
  generate_days_ahead?: number | null;
  /** The save-time check's stamp, sent back when the dues are edited. */
  date_updated?: string | null;
  fund?: unknown;
}

export interface DuesGroup {
  /** The group's id, or the lone schedule's. */
  id: string;
  rows: ScheduleListRow[];
  title: string;
  who: string;
  status: "active" | "paused" | "canceled" | "completed";
  method: SplitMethod;
  coOwner: CoOwnerSplit;
  cadence: Cadence;
  /** Billed as monthly installments (PB.9a). */
  billMonthly: boolean;
  nextDue: string | null;
  /** Why some of its lines post nothing, one sentence set per paused fund. */
  pausedNotes: string[];
  /** `equal`: what a home owes each period. `percent_interest`: the community's total. `unit_rate`: null. */
  amountCents: number | null;
  funds: string[];
}

const fundName = (f: unknown): string => (f && typeof f === "object" ? String((f as { name?: unknown }).name ?? "") : "") || "Operating";

function whoOf(row: ScheduleListRow, memberName: (m: unknown) => string): string {
  if (row.member) return memberName(row.member);
  const units = row.audience?.units;
  if (!Array.isArray(units)) return "Every home";
  if (units.length === 1) return row.home_label ?? "1 home";
  return `${units.length} homes`;
}

/** One entry per `schedule_group`, in the rows' order; a schedule with none is a group of one. */
export function groupSchedules(rows: readonly ScheduleListRow[], memberName: (m: unknown) => string): DuesGroup[] {
  const groups = new Map<string, ScheduleListRow[]>();
  for (const r of rows) {
    const key = r.schedule_group || r.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([id, members]) => {
    // Id order is the split's fund order (engine.ts `scheduleGroupOf`).
    const sorted = [...members].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const first = sorted[0]!;
    const { method, coOwner } = splitOf(first);
    const has = (s: string) => sorted.some((r) => r.status === s);
    return {
      id,
      rows: sorted,
      title: String(first.title ?? "Recurring charge"),
      who: whoOf(first, memberName),
      status: has("active") ? "active" : has("paused") ? "paused" : has("completed") ? "completed" : "canceled",
      method,
      coOwner,
      cadence: cadenceOf({ cadence: first.cadence, frequency: (first.frequency ?? "monthly") as "monthly" }),
      billMonthly: first.bill_monthly === true,
      pausedNotes: [...new Set(sorted.map((r) => r.paused_note).filter((n): n is string => !!n))],
      nextDue: sorted.map((r) => r.next_due).filter((d): d is string => !!d).sort()[0] ?? null,
      amountCents: method === "unit_rate" ? null : sorted.reduce((t, r) => t + Math.round(Number(r.amount ?? 0) * 100), 0),
      funds: sorted.map((r) => fundName(r.fund)),
    };
  });
}
