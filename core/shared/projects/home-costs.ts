/**
 * What a project cost each home (docs/plan-nested-projects.md §4.5). Pure;
 * cents in and out.
 *
 * A home's cost is what was paid into the project's funds for it, less what was
 * given back. Its percentage is that out of what the whole project has cost.
 * An owner is shown only their own homes, only what was paid while they owned
 * each one, and nothing while any of those payments is in a month the board has
 * not shared: part of an amount would read as all of it.
 */
import type { Ownership } from "../money/earlier-history";
import type { HomeStanding } from "./home-owed";

export interface HomePayment {
  /** Null when the payment names no home. */
  unitId: string | null;
  /** YYYY-MM-DD. */
  date: string;
  cents: number;
  /** From before the books start, so owners see it only once its month is shared. */
  past: boolean;
  /** What someone noted on it; for whoever reads the books only. */
  note?: string | null;
}

/** An invoice to a home for one of the project's funds. */
export interface HomeCharge {
  unitId: string;
  title: string;
  due: string | null;
  cents: number;
}

export interface HomeCost {
  unitId: string;
  label: string;
  cents: number;
  /** Out of what the project cost, one decimal; null while nothing was spent. */
  pct: number | null;
}

export interface HomeCostsAnswer {
  /** `all`: every home, for whoever reads the books. `own`: the caller's homes. */
  view: "all" | "own";
  homes: HomeCost[];
  /** The funds it was paid into. */
  funds: string[];
  /** Payments into those funds that name no home yet, so a figure may be low. */
  mayBeLow: boolean;
  /** Why owners do not see theirs yet; only for `all`. */
  blockers: string[];
  /** Every home with what it owes, and the day that was typed for; only for `all`. */
  standing?: { homes: HomeStanding[]; on: string | null; canEdit: boolean };
}

const pctOf = (cents: number, cost: number): number | null => (cost > 0 ? Math.round((cents / cost) * 1000) / 10 : null);
const byNumber = (a: HomeCost, b: HomeCost) => a.label.localeCompare(b.label, "en", { numeric: true });

/** Every home with money in the project's funds. */
export function costByHome(payments: readonly HomePayment[], labels: ReadonlyMap<string, string>, costCents: number): HomeCost[] {
  const by = new Map<string, number>();
  for (const p of payments) if (p.unitId && labels.has(p.unitId)) by.set(p.unitId, (by.get(p.unitId) ?? 0) + p.cents);
  return [...by]
    .filter(([, cents]) => cents > 0)
    .map(([unitId, cents]) => ({ unitId, label: labels.get(unitId)!, cents, pct: pctOf(cents, costCents) }))
    .sort(byNumber);
}

const owned = (date: string, spans: readonly Ownership[]): boolean => spans.some((s) => !!s.start && date >= s.start && (!s.end || date <= s.end));

/** The caller's own homes, each left out while a payment of theirs is in a month not shared. */
export function costOfMyHomes(payments: readonly HomePayment[], mine: ReadonlyMap<string, Ownership[]>, sharedMonths: ReadonlySet<string>, labels: ReadonlyMap<string, string>, costCents: number): HomeCost[] {
  const theirs = payments.filter((p) => p.unitId && owned(p.date, mine.get(p.unitId) ?? []));
  const held = new Set(theirs.filter((p) => p.past && !sharedMonths.has(p.date.slice(0, 7))).map((p) => p.unitId));
  return costByHome(theirs.filter((p) => !held.has(p.unitId)), labels, costCents);
}

/** What stands between owners and their own figure, in the board's words. */
export function ownerBlockers(x: { visible: boolean; unsharedYears: readonly number[]; homesWithoutStart: number }): string[] {
  const years = [...new Set(x.unsharedYears)].sort();
  const list = years.length > 1 ? `${years.slice(0, -1).join(", ")} and ${years.at(-1)}` : String(years[0] ?? "");
  return [
    ...(x.visible ? [] : ["This project is hidden from residents."]),
    ...(years.length ? [`${list} ${years.length === 1 ? "is" : "are"} not shared with owners in Past Years.`] : []),
    ...(x.homesWithoutStart ? [`${x.homesWithoutStart} ${x.homesWithoutStart === 1 ? "home has" : "homes have"} an owner with no start date.`] : []),
  ];
}
