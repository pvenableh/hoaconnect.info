/**
 * Whether the homes carry a project evenly (docs/plan-nested-projects.md §4.6).
 * Pure; cents in and out.
 *
 * A home that pays over time has paid less so far and owes the rest, so homes
 * are compared on paid and owed together, each against its own share: its
 * percentage interest (the voting weight set in Homes), or one share each
 * until every home has one. Some with and some without cannot be compared.
 *
 * The share is of what the project cost. When homes as a whole did not pay for
 * that (reserves paid part, or it was collected before it was spent) every
 * home would look wrong, so the share is then of what the middle home carries.
 *
 * What a home owes was true on one day. What it paid after that day comes off
 * it, or the same money would count as paid and as owed.
 */
import type { HomeCharge, HomeCost, HomePayment } from "./home-costs";

/** What someone typed for one home. */
export interface HomeOwed {
  unitId: string;
  owed: number;
  /** The day it was true, YYYY-MM-DD. */
  on: string;
}

export interface HomeStanding {
  unitId: string;
  label: string;
  paid: number;
  /** Still owed today. */
  owed: number;
  /** Paid and owed together, and that out of what the project cost, one decimal. */
  total: number;
  pct: number | null;
  /** Its share of the project, one decimal: what `pct` should be. */
  sharePct: number;
  /** What that share comes to; null with too few homes to compare. */
  expected: number | null;
  /** Cents under (negative) or over that. */
  offBy: number | null;
  /** Too far off for rounding, interest or a small extra to explain. */
  uneven: boolean;
  /** Oldest first. */
  payments: Array<{ date: string; cents: number; note: string | null }>;
  charges: Array<Omit<HomeCharge, "unitId">>;
}

/** A tenth either way: interest and a window or door of one's own stay inside it. */
const CLOSE = 0.1;
/** With money from fewer homes than this there is nothing to compare. */
const ENOUGH = 3;

const oneDecimal = (part: number) => Math.round(part * 1000) / 10;

/** Each home's part of the whole, 0 to 1. */
export function sharesOf(homes: ReadonlyArray<{ unitId: string; weight: number | null }>): Map<string, number> {
  const set = homes.length > 0 && homes.every((h) => (h.weight ?? 0) > 0);
  const sum = homes.reduce((n, h) => n + (set ? h.weight! : 1), 0);
  return new Map(homes.map((h) => [h.unitId, (set ? h.weight! : 1) / sum]));
}

/** What all homes together should carry; null with too few homes to say. */
function wholeOf(rows: ReadonlyArray<{ unitId: string; total: number }>, shares: ReadonlyMap<string, number>, costCents: number): number | null {
  const s = rows.filter((r) => r.total > 0 && shares.get(r.unitId)).map((r) => r.total / shares.get(r.unitId)!).sort((a, b) => a - b);
  if (s.length < ENOUGH) return null;
  const at = Math.floor(s.length / 2);
  const middle = s.length % 2 ? s[at]! : (s[at - 1]! + s[at]!) / 2;
  return Math.abs(costCents - middle) <= middle * CLOSE ? costCents : middle;
}

/** Every home with a share, also one that paid nothing. */
export function standingOf(costs: readonly HomeCost[], typed: readonly HomeOwed[], payments: readonly HomePayment[], labels: ReadonlyMap<string, string>, shares: ReadonlyMap<string, number>, costCents: number, charges: readonly HomeCharge[] = []): HomeStanding[] {
  const paidOf = new Map(costs.map((c) => [c.unitId, c.cents]));
  const typedOf = new Map(typed.map((t) => [t.unitId, t]));
  const rows = [...labels].filter(([id]) => shares.has(id)).map(([unitId, label]) => {
    const t = typedOf.get(unitId);
    const since = t ? payments.reduce((n, p) => (p.unitId === unitId && p.date > t.on ? n + p.cents : n), 0) : 0;
    const paid = paidOf.get(unitId) ?? 0;
    const owed = t ? Math.max(0, t.owed - Math.max(0, since)) : 0;
    return {
      unitId,
      label,
      paid,
      owed,
      total: paid + owed,
      payments: payments.filter((p) => p.unitId === unitId).map((p) => ({ date: p.date, cents: p.cents, note: p.note ?? null })).sort((a, b) => a.date.localeCompare(b.date)),
      charges: charges.filter((c) => c.unitId === unitId).map(({ title, due, cents }) => ({ title, due, cents })).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "")),
    };
  });
  const whole = wholeOf(rows, shares, costCents);
  return rows
    .map((r) => {
      const share = shares.get(r.unitId)!;
      const expected = whole == null ? null : Math.round(whole * share);
      const offBy = expected == null ? null : r.total - expected;
      return { ...r, pct: costCents > 0 ? oneDecimal(r.total / costCents) : null, sharePct: oneDecimal(share), expected, offBy, uneven: offBy != null && Math.abs(offBy) > expected! * CLOSE };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
}
