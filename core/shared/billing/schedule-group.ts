/**
 * The schedules route's input and rows (docs/spec-payments-desk.md §3.2, §3.4).
 * A group is one "dues" decision: one `payment_schedules` row per fund, all
 * sharing everything but the fund and its amount (or, under `unit_rate`, its
 * share of each unit's rate in basis points). Pure.
 */
import type { Cadence } from "./engine";
import type { CoOwnerSplit, SplitMethod } from "./split";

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
  start_date: string;
  end_date?: string | null;
  generate_days_ahead?: number;
  funds: GroupFundLine[];
}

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

/**
 * One row per fund line. `deskFields` false: the Phase 4 columns don't exist
 * yet, so only today's are written (one fund, `equal`).
 */
export function scheduleRows(input: GroupInput, ctx: { orgId: string; userId: string; groupId: string; deskFields: boolean }): Array<Record<string, unknown>> {
  const who = input.who;
  return input.funds.map((line) => ({
    organization: ctx.orgId,
    title: input.title,
    status: "active",
    amount: input.split_method === "unit_rate" ? 0 : line.amount,
    frequency: frequencyOf(input.cadence),
    cadence: input.cadence,
    start_date: input.start_date,
    next_payment_date: input.start_date,
    end_date: input.end_date ?? null,
    generate_days_ahead: input.generate_days_ahead ?? 14,
    fund: line.fundId,
    member: "member" in who ? who.member : null,
    audience: "member" in who ? null : who,
    amount_source: amountSourceOf(input.split_method, input.co_owner_split),
    ...(ctx.deskFields
      ? {
          split_method: input.split_method,
          co_owner_split: input.co_owner_split,
          schedule_group: ctx.groupId,
          fund_share_bps: input.split_method === "unit_rate" ? (line.bps ?? 10_000) : null,
          created_by: ctx.userId,
        }
      : {}),
  }));
}
