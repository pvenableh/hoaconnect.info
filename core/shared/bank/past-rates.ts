/**
 * Past rates: what each home owed, month by month, before the books start
 * (docs/spec-past-books.md §6.1). Pure, in cents. Worksheet records only: they
 * never become payment schedules and the billing worker never reads them.
 *
 *   - A rate runs from its `fromMonth` until a later rate of its own stream
 *     replaces it for that home. Replacement is per stream and per home: a
 *     later dues rate replaces the earlier dues rate; an assessment never
 *     replaces dues, and two assessments run side by side. A `once` rate
 *     replaces nothing and is replaced by nothing: it bills its month.
 *   - `quarterly` bills the `fromMonth` and every third month after; `yearly`
 *     each anniversary month; `monthly` every month.
 *   - Installments (PB.9a): `quarterly_monthly` and `yearly_monthly` are a
 *     quarter's or a year's amount billed every month in equal whole cents,
 *     the extra cents in the cycle's last month ($1,600 → $533.33, $533.33,
 *     $533.34). The cycle runs from the `fromMonth`. Fund lines are split per
 *     installment (`installmentSlices`) so each fund's installments add up to
 *     its share of the period.
 *   - Each month is billed once: a dues rate that replaces one whose last
 *     bill still covers the month (a quarter billed in April, installments
 *     from May) starts billing after that bill's period ends.
 *   - `equal`: `amountCents` per home per period. `unit_rate`: the home's
 *     `dues_rate` (monthly) × the months in the period. `percent_interest`:
 *     `amountCents` is the total per period, shared by today's weights (past
 *     weights are assumed unchanged; a home whose weight changed is an
 *     override). `unitAmounts` names a home's own amount under any method.
 *   - Fund lines are fixed cents (Σ = the rate's amount) or basis points
 *     (Σ = 10,000), split with `fundShares`, the live engine's remainder rule.
 *     Fixed cents on a home whose amount differs are scaled the same way.
 *   - An override replaces a home's owed total for a month (null: owes
 *     nothing); its lines scale by the rate's shares.
 */
import { byUnitLabel, fundShares, installmentSlices, weightedShares } from "../billing/split";
import type { UnitFacts } from "../billing/engine";

export type RateStream = "dues" | "assessment";
export type RateFrequency = "monthly" | "quarterly" | "yearly" | "quarterly_monthly" | "yearly_monthly" | "once";
export type RateMethod = "equal" | "unit_rate" | "percent_interest";
export type RateScope = "all" | "group" | "unit";

export const RATE_STREAMS: readonly RateStream[] = ["dues", "assessment"];
export const RATE_FREQUENCIES: readonly RateFrequency[] = ["monthly", "quarterly", "yearly", "quarterly_monthly", "yearly_monthly", "once"];

/** How the Rates sheet names each frequency. */
export const RATE_FREQUENCY_TEXT: Readonly<Record<RateFrequency, string>> = {
  monthly: "Every month",
  quarterly: "Every quarter",
  yearly: "Every year",
  quarterly_monthly: "A quarter's amount, billed monthly",
  yearly_monthly: "A year's amount, billed monthly",
  once: "Once",
};
export const RATE_METHODS: readonly RateMethod[] = ["equal", "unit_rate", "percent_interest"];
export const RATE_SCOPES: readonly RateScope[] = ["all", "group", "unit"];

export interface RateFundLine {
  fundId: string;
  cents?: number;
  bps?: number;
}

export interface PastRate {
  id: string;
  /** YYYY-MM. */
  fromMonth: string;
  scope: RateScope;
  unitIds: string[];
  method: RateMethod;
  amountCents: number;
  unitAmounts: Record<string, number> | null;
  frequency: RateFrequency;
  dueDate: string | null;
  title: string;
  fundLines: RateFundLine[];
  stream: RateStream;
  basis: "record" | "from_payments";
}

export interface OwedLine {
  /** Null for an override on a month no rate covers. */
  rateId: string | null;
  stream: RateStream;
  fundId: string | null;
  cents: number;
  /** YYYY-MM-DD: the 1st of the month, or a once-only rate's due date. */
  due: string;
  title: string;
}

export interface OwedMonth {
  month: string;
  lines: OwedLine[];
  /** The month's total was typed for this home. */
  overridden: boolean;
}

/** Per home, per month: the owed total in cents, or null when it owes nothing. */
export type Overrides = Record<string, Record<string, number | null>>;

// ── Months ──────────────────────────────────────────────────────────────────

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const index = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const fromIndex = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

export const addMonths = (ym: string, n: number): string => fromIndex(index(ym) + n);

/** `from` to `to`, both included. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let i = index(from); i <= index(to); i++) out.push(fromIndex(i));
  return out;
}

/** The months a rate's amount is for. */
const PERIOD_MONTHS: Record<RateFrequency, number> = { monthly: 1, quarterly: 3, yearly: 12, quarterly_monthly: 3, yearly_monthly: 12, once: 1 };

/** Installments a period's amount is billed in: 3 or 12 for the `_monthly` frequencies, else 1. */
export const installmentsPer = (f: RateFrequency): number => (f === "quarterly_monthly" || f === "yearly_monthly" ? PERIOD_MONTHS[f] : 1);

/** The months one bill of the rate covers: the period, or one month for an installment. */
const coversMonths = (f: RateFrequency): number => (installmentsPer(f) > 1 ? 1 : PERIOD_MONTHS[f]);

/** Whether a rate bills `month` (it is in force and the period falls there). */
export function billsIn(rate: Pick<PastRate, "fromMonth" | "frequency">, month: string): boolean {
  const gap = index(month) - index(rate.fromMonth);
  if (gap < 0) return false;
  if (rate.frequency === "once") return gap === 0;
  return gap % coversMonths(rate.frequency) === 0;
}

/** Which installment of its cycle `month` is (0-based), for a rate billed in installments. */
export const installmentIndex = (rate: Pick<PastRate, "fromMonth" | "frequency">, month: string): number =>
  (index(month) - index(rate.fromMonth)) % installmentsPer(rate.frequency);

export const coversUnit = (rate: Pick<PastRate, "scope" | "unitIds">, unitId: string): boolean => rate.scope === "all" || rate.unitIds.includes(unitId);

// ── A rate's refusal (on save) ──────────────────────────────────────────────

export type RateRefusal =
  | "bad_month" | "bad_stream" | "bad_scope" | "no_homes" | "bad_method" | "bad_amount" | "bad_frequency" | "bad_due_date" | "no_title"
  | "bad_fund_lines" | "fund_lines_do_not_add_up";

export const RATE_REFUSAL_TEXT: Readonly<Record<RateRefusal, string>> = {
  bad_month: "Choose the month the rate starts.",
  bad_stream: "Choose dues or an assessment.",
  bad_scope: "Choose who owes it.",
  no_homes: "Choose the homes it is for.",
  bad_method: "Choose how it is shared.",
  bad_amount: "Enter the amount.",
  bad_frequency: "Choose how often.",
  bad_due_date: "A once-only charge's due date is in its month.",
  no_title: "Give the rate a name.",
  bad_fund_lines: "Each fund line needs a fund and either cents or a share, not both kinds.",
  fund_lines_do_not_add_up: "The fund lines do not add up to the amount.",
};

/**
 * Why a rate cannot be saved, or null. Fund lines may be empty (a rate taken
 * from payments has none until a person sets them).
 */
export function rateRefusal(rate: PastRate, ctx: { units: ReadonlySet<string>; funds: ReadonlySet<string> }): RateRefusal | null {
  if (!MONTH.test(rate.fromMonth)) return "bad_month";
  if (!RATE_STREAMS.includes(rate.stream)) return "bad_stream";
  if (!RATE_SCOPES.includes(rate.scope)) return "bad_scope";
  if (rate.scope !== "all" && (!rate.unitIds.length || rate.unitIds.some((u) => !ctx.units.has(u)))) return "no_homes";
  if (rate.scope === "unit" && rate.unitIds.length !== 1) return "no_homes";
  if (!RATE_METHODS.includes(rate.method)) return "bad_method";
  if (!RATE_FREQUENCIES.includes(rate.frequency)) return "bad_frequency";
  const own = Object.entries(rate.unitAmounts ?? {});
  if (own.some(([u, c]) => !ctx.units.has(u) || !Number.isInteger(c) || c < 0)) return "bad_amount";
  if (rate.method !== "unit_rate" && !(Number.isInteger(rate.amountCents) && rate.amountCents > 0) && !own.length) return "bad_amount";
  if (rate.dueDate != null && (rate.frequency !== "once" || rate.dueDate.slice(0, 7) !== rate.fromMonth)) return "bad_due_date";
  if (!rate.title.trim()) return "no_title";
  const lines = rate.fundLines;
  if (lines.length) {
    const byCents = lines.every((l) => l.cents != null && l.bps == null);
    const byBps = lines.every((l) => l.bps != null && l.cents == null);
    if ((!byCents && !byBps) || lines.some((l) => !ctx.funds.has(l.fundId))) return "bad_fund_lines";
    const values = lines.map((l) => (byCents ? l.cents! : l.bps!));
    if (values.some((v) => !Number.isInteger(v) || v < 0)) return "bad_fund_lines";
    const sum = values.reduce((s, v) => s + v, 0);
    if (byBps ? sum !== 10_000 : rate.method !== "equal" || sum !== rate.amountCents) return "fund_lines_do_not_add_up";
  }
  return null;
}

// ── What a home owed ────────────────────────────────────────────────────────

/** A home's amount for one period of a rate, or null when the rate leaves it out. */
function homeAmounts(rate: PastRate, units: readonly UnitFacts[]): Map<string, number> {
  const inScope = [...units].filter((u) => coversUnit(rate, u.unitId)).sort(byUnitLabel);
  const out = new Map<string, number>();
  if (rate.method === "percent_interest") {
    const shares = weightedShares(rate.amountCents, inScope.map((u) => u.weight ?? 0));
    inScope.forEach((u, i) => out.set(u.unitId, shares[i]!));
  } else {
    for (const u of inScope) {
      if (rate.method === "equal") out.set(u.unitId, rate.amountCents);
      else if (u.duesRateCents != null && u.duesRateCents >= 0) out.set(u.unitId, u.duesRateCents * PERIOD_MONTHS[rate.frequency]);
    }
  }
  for (const [u, c] of Object.entries(rate.unitAmounts ?? {})) if (inScope.some((x) => x.unitId === u)) out.set(u, c);
  return out;
}

/**
 * Each home's dues for one bill in `month`: the dues rate in force then,
 * whether or not it bills that month (assessments and once-only rates aside).
 * Homes with none are left out.
 */
export function duesPerBill(rates: readonly PastRate[], units: readonly UnitFacts[], month: string): Array<{ unitId: string; cents: number }> {
  const amounts = new Map(rates.map((r) => [r.id, homeAmounts(r, units)]));
  const list = rates.map((r, at) => ({ r, at }));
  return units.flatMap((u) => {
    const rate = duesInForce(list, u.unitId, month)?.r;
    let cents = rate && amounts.get(rate.id)!.get(u.unitId);
    if (!rate || cents == null || cents <= 0) return [];
    const of = installmentsPer(rate.frequency);
    if (of > 1) cents = installmentSlices([cents], of, installmentIndex(rate, month))[0]!;
    return [{ unitId: u.unitId, cents }];
  });
}

/**
 * A home's amount across the rate's funds; no fund lines → one line with no
 * fund. With `installment` (PB.9a), `cents` is the period's amount and the
 * lines are that installment's: each fund's installments add up to its
 * period share, and each installment's lines to the installment.
 */
export function rateFundSplit(
  rate: Pick<PastRate, "fundLines">,
  cents: number,
  installment?: { index: number; of: number },
): Array<{ fundId: string | null; cents: number }> {
  const lines = rate.fundLines;
  const period = lines.length ? fundShares(cents, lines.map((l) => ({ fundId: l.fundId, bps: l.bps ?? l.cents ?? 0 }))) : [cents];
  const shares = installment && installment.of > 1 ? installmentSlices(period, installment.of, installment.index) : period;
  if (!lines.length) return [{ fundId: null, cents: shares[0]! }];
  return lines.map((l, i) => ({ fundId: l.fundId, cents: shares[i]! }));
}

/**
 * The rates in force for a home in a month: per stream, the recurring rate
 * with the latest `fromMonth` (a home's own rate before a group's, a group's
 * before everyone's, then the later in the list); assessments all together;
 * every once-only rate of that month.
 */
export function ratesFor(rates: readonly PastRate[], unitId: string, month: string): PastRate[] {
  const mine = rates.map((r, at) => ({ r, at })).filter(({ r }) => coversUnit(r, unitId) && r.fromMonth <= month);
  const once = mine.filter(({ r }) => r.frequency === "once");
  const recurring = mine.filter(({ r }) => r.frequency !== "once");
  const dues = duesInForce(recurring, unitId, month);
  const assessments = recurring.filter(({ r }) => r.stream === "assessment");
  return [...(dues && !coveredBefore(rates, dues.r, unitId, month) ? [dues] : []), ...assessments, ...once]
    .sort((a, b) => a.at - b.at)
    .map(({ r }) => r)
    .filter((r) => billsIn(r, month));
}

const SPECIFIC: Record<RateScope, number> = { unit: 2, group: 1, all: 0 };

/** The recurring dues rate in force for a home in a month (whether or not it bills that month). */
function duesInForce(list: ReadonlyArray<{ r: PastRate; at: number }>, unitId: string, month: string): { r: PastRate; at: number } | undefined {
  return list
    .filter(({ r }) => r.stream === "dues" && r.frequency !== "once" && coversUnit(r, unitId) && r.fromMonth <= month)
    .sort((a, b) => b.r.fromMonth.localeCompare(a.r.fromMonth) || SPECIFIC[b.r.scope] - SPECIFIC[a.r.scope] || b.at - a.at)[0];
}

/**
 * Whether `month` is still paid for by the last bill of the dues rate that
 * `rate` replaced: a quarter billed in April covers May and June, so
 * installments starting in May bill from July (each month once).
 */
function coveredBefore(rates: readonly PastRate[], rate: PastRate, unitId: string, month: string): boolean {
  const before = addMonths(rate.fromMonth, -1);
  const prev = duesInForce(rates.map((r, at) => ({ r, at })), unitId, before)?.r;
  if (!prev || prev === rate) return false;
  const span = coversMonths(prev.frequency);
  if (span <= 1) return false;
  // The previous rate's last bill on or before the month before the switch.
  for (let back = 0; back < span; back++) {
    const m = addMonths(before, -back);
    if (m < prev.fromMonth) break;
    if (billsIn(prev, m)) return month <= addMonths(m, span - 1);
  }
  return false;
}

/**
 * What each home owed in each month, by rate and fund (§6.1). Every home and
 * every month is answered; a month with nothing owed has no lines.
 */
export function owedTable(rates: readonly PastRate[], units: readonly UnitFacts[], months: readonly string[], overrides: Overrides = {}): Map<string, OwedMonth[]> {
  const amounts = new Map(rates.map((r) => [r.id, homeAmounts(r, units)]));
  const table = new Map<string, OwedMonth[]>();
  for (const u of units) {
    table.set(
      u.unitId,
      months.map((month) => {
        const lines: OwedLine[] = [];
        for (const r of ratesFor(rates, u.unitId, month)) {
          const cents = amounts.get(r.id)!.get(u.unitId);
          if (cents == null || cents <= 0) continue;
          const due = r.frequency === "once" && r.dueDate ? r.dueDate : `${month}-01`;
          const of = installmentsPer(r.frequency);
          const n = of > 1 ? installmentIndex(r, month) : 0;
          const title = of > 1 ? `${r.title} (${n + 1} of ${of})` : r.title;
          for (const f of rateFundSplit(r, cents, of > 1 ? { index: n, of } : undefined)) {
            if (f.cents) lines.push({ rateId: r.id, stream: r.stream, fundId: f.fundId, cents: f.cents, due, title });
          }
        }
        const typed = overrides[u.unitId]?.[month];
        if (typed === undefined) return { month, lines, overridden: false };
        return { month, lines: overrideLines(lines, typed, month), overridden: true };
      }),
    );
  }
  return table;
}

/** A month's lines scaled to a typed total; null owes nothing. */
function overrideLines(lines: OwedLine[], total: number | null, month: string): OwedLine[] {
  if (total == null || total <= 0) return [];
  if (!lines.length) return [{ rateId: null, stream: "dues", fundId: null, cents: total, due: `${month}-01`, title: "Typed for this month" }];
  const shares = weightedShares(total, lines.map((l) => l.cents));
  return lines.map((l, i) => ({ ...l, cents: shares[i]! })).filter((l) => l.cents);
}

export const monthTotal = (m: Pick<OwedMonth, "lines">): number => m.lines.reduce((s, l) => s + l.cents, 0);

// ── Rates from rows ─────────────────────────────────────────────────────────

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));
const centsOf = (v: unknown): number => Math.round(Number(v ?? 0) * 100);

/** A `past_rates` row as the pure rules read it (money in dollars there). */
export function pastRateOf(r: Record<string, any>): PastRate {
  const unitAmounts = r.unit_amounts && typeof r.unit_amounts === "object" ? Object.fromEntries(Object.entries(r.unit_amounts).map(([u, d]) => [u, centsOf(d)])) : null;
  return {
    id: String(r.id),
    fromMonth: String(r.from_month ?? ""),
    scope: (r.scope ?? "all") as RateScope,
    unitIds: Array.isArray(r.units) ? r.units.map(String) : [],
    method: (r.method ?? "equal") as RateMethod,
    amountCents: centsOf(r.amount),
    unitAmounts,
    frequency: (r.frequency ?? "monthly") as RateFrequency,
    dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
    title: String(r.title ?? ""),
    fundLines: Array.isArray(r.fund_lines)
      ? r.fund_lines.map((l: any) => ({ fundId: String(idOf(l?.fundId) ?? ""), ...(l?.cents != null ? { cents: Number(l.cents) } : {}), ...(l?.bps != null ? { bps: Number(l.bps) } : {}) }))
      : [],
    stream: r.stream === "assessment" ? "assessment" : "dues",
    basis: r.basis === "from_payments" ? "from_payments" : "record",
  };
}

// ── Suggest rates from payments (§6.3) ──────────────────────────────────────

export interface RateSuggestion {
  fromMonth: string;
  amountCents: number;
  unitIds: string[];
  /** Homes in the community. */
  of: number;
  text: string;
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthWord = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Monthly rates the payments suggest: per home, the amount paid each month,
 * and where two months in a row settle on a new amount, a change from that
 * month. Homes that agree are grouped: "31 of 36 homes paid $400.00 a month
 * from January 2026".
 */
export function suggestRates(paidByHome: ReadonlyMap<string, ReadonlyMap<string, number>>, homes: number): RateSuggestion[] {
  const groups = new Map<string, RateSuggestion>();
  for (const [unitId, byMonth] of paidByHome) {
    const months = [...byMonth.keys()].sort();
    const levels: Array<{ from: string; cents: number }> = [];
    for (let i = 0; i < months.length; i++) {
      const cents = byMonth.get(months[i]!)!;
      const level = levels.at(-1);
      if (cents <= 0 || cents === level?.cents) continue;
      const next = months[i + 1];
      const settles = next === addMonths(months[i]!, 1) && byMonth.get(next) === cents;
      if (level && !settles) continue;
      levels.push({ from: months[i]!, cents });
    }
    for (const l of levels) {
      const key = `${l.from}:${l.cents}`;
      if (!groups.has(key)) groups.set(key, { fromMonth: l.from, amountCents: l.cents, unitIds: [], of: homes, text: "" });
      groups.get(key)!.unitIds.push(unitId);
    }
  }
  return [...groups.values()]
    .map((g) => ({ ...g, text: `${g.unitIds.length} of ${g.of} ${g.of === 1 ? "home" : "homes"} paid ${money(g.amountCents)} a month from ${monthWord(g.fromMonth)}` }))
    .sort((a, b) => a.fromMonth.localeCompare(b.fromMonth) || b.unitIds.length - a.unitIds.length);
}
