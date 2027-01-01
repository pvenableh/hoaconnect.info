/**
 * Compare Years (docs/spec-finance-dashboard.md §10): each finished year's
 * budget beside what was spent, in all, by category and by who was paid.
 *
 * The money is Finances' own (`sourcedMoney`), so a year here and there agree:
 * yearly costs + projects + money not labelled = money out on Finances.
 *
 *   - One fund at a time; it opens on Operating.
 *   - Spending is compared with the latest budget; the first one is kept beside it.
 *   - Payments for a project, and the Reserve projects category, are apart, in
 *     the spending and in the budget.
 *   - "Over" only when labelled spending alone is past the budget. "Under" only
 *     when nothing is missing and the money nobody has labelled would still fit.
 *     Otherwise it can't be said yet.
 *   - The current year is added "so far": every year is then cut to the same
 *     finished months.
 *
 * An owner gets what Finances gives them: shared months, funds they see,
 * adopted budgets, vendors only when the community shows them, never an owner's
 * name, and no word of a project they can't see.
 *
 * Pure: no Directus, no clock.
 */
import { missingStatementMonths, type StatementSpan } from "../bank/statement-gaps";
import { linePeriodCents, normalizeBudgetLines, type BudgetLine, type BudgetPeriod } from "../finance/budget";
import { budgetVersions } from "../finance/budget-versions";
import { expenseCategoryLabel } from "../finance/categories";
import { prepaidNote } from "../finance/covered-months";
import { peoplePattern } from "../finance/hidden-names";
import { shiftMonth } from "../finance/month-sources";
import { monthYear } from "../finance/month-totals";
import { fiscalYearOf } from "../finance/reports";
import { span } from "../finance/source-words";
import { vendorLabel } from "../finance/vendors";
import { operatingFundOf } from "../funds/balances";
import { bankRowsWithoutCategory, coveredPayments, fiscalMonths, fiscalYearLabel, namesAnOwner, sourcedMoney, startMonthFrom, type Entry, type FinancesInput, type FinancesViewer } from "./finances";

export type Verdict = "none" | "over" | "under" | "on" | "unsure";

export interface CompareInput
  extends Pick<FinancesInput, "viewer" | "allocations" | "mode" | "requestTypes" | "expenses" | "funds" | "startMonth" | "today" | "fund" | "ownersSeeVendors" | "memberNames" | "bankRows" | "booksStart" | "typedMonths" | "totalsOnly" | "coveredFees"> {
  /** As Finances takes them, their entries read with `detail` (the bank row and who was paid). */
  pastYears?: FinancesInput["pastYears"];
  /** Every statement and past bank row, to tell whether an account's statement is missing. */
  spans?: readonly StatementSpan[];
  rows?: ReadonlyArray<{ accountId: string | null; date: string; cents: number }>;
  /** Every year's budgets. */
  budgets: ReadonlyArray<{ year: number; fund: string | null; state: string | null; lines: readonly unknown[]; earlierVersions?: unknown }>;
  /** Past bank rows connected to a project, in dollars. */
  projectPayments?: ReadonlyArray<{ row: string | null; project: string | null; amount: unknown }>;
  /** Projects this viewer may open. Money for any other is said without a name (board), or stays in its category (owner). */
  projects?: ReadonlyArray<{ id: string; title: string }>;
  /** Add the current year, and cut every year to its finished months. */
  soFar?: boolean;
}

export interface CompareYear {
  year: number;
  label: string;
  /** Labelled spending, projects apart. */
  spent: number;
  budget: number | null;
  /** The first budget, when it was for a different amount. */
  firstBudget: number | null;
  draft: boolean;
  /** Every change since it was adopted: the day, why, and the whole year's money out before and after. */
  changes: Array<{ on: string; reason: string; from: number; to: number }>;
  verdict: Verdict;
  /** Something is missing: the figures are at least this much. */
  atLeast: boolean;
  /** "February to August 2025", one per group of accounts missing the same months. */
  missingStatements: Array<{ accounts: number; months: string }>;
  /** Months with nothing to show from any account. */
  noRecords: string | null;
  notLabelled: number;
  /** Payments at the bank nobody has recorded: the board's figure, null for an owner. */
  notRecorded: number | null;
  projects: number;
  projectBudget: number | null;
}

export interface CompareCategory {
  key: string;
  label: string;
  /** One figure per year, in `years` order. */
  spent: number[];
  budget: Array<number | null>;
  firstBudget: Array<number | null>;
  verdict: Verdict[];
  /** Labelled this category and counted under projects. */
  toProjects: number[];
  /** Payments that cover many months, in the year they were paid. */
  notes: Array<{ year: number; note: string }>;
}

export type PayeeKind = "vendor" | "no_vendor" | "owner_refunds" | "fees" | "totals_only";

export interface ComparePayee {
  key: string;
  kind: PayeeKind;
  vendorId: string | null;
  name: string;
  spent: number[];
  toProjects: number[];
  /** The same spending by category. */
  byCategory: Array<{ category: string; spent: number[] }>;
}

export interface CompareAnswer {
  viewer: FinancesViewer;
  fund: string | null;
  funds: Array<{ id: string; name: string }>;
  /** Oldest first. */
  years: CompareYear[];
  /** The current year, when it has a finished month to add. */
  current: { year: number; label: string; /** "January to March 2027". */ months: string } | null;
  soFar: boolean;
  categories: CompareCategory[];
  /** Null for an owner while vendors are not shown. */
  payees: ComparePayee[] | null;
  /** Board only. `id` null: projects this person can't open. */
  projects: Array<{ id: string | null; title: string; spent: number[] }> | null;
}

const PROJECTS = "reserve_projects";
const NOT_LABELLED = "not_labelled";
const cents = (v: unknown): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const dollars = (c: number) => c / 100;
const monthOf = (d: string) => String(d).slice(0, 7);
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
export const categoryName = (key: string): string => (key === "owner_refund" ? "Refunds to owners" : expenseCategoryLabel(key));

/** "January to March 2025 and May 2025": runs of months, in order. */
export function monthsText(months: readonly string[]): string {
  const runs: string[][] = [];
  for (const m of [...months].sort()) {
    const last = runs.at(-1);
    if (last && shiftMonth(last.at(-1)!, 1) === m) last.push(m);
    else runs.push([m]);
  }
  const words = runs.map((r) => span(r[0]!, r.at(-1)!));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "");
}

/** What can be said of spending against a budget. All in cents. `open`: money that may still belong here. */
export function verdictOf(spent: number, budget: number | null, open: number, missing: boolean): Verdict {
  if (budget == null) return "none";
  if (spent > budget) return "over";
  if (missing || spent + open > budget) return "unsure";
  return spent === budget ? "on" : "under";
}

type Tagged = Entry & { project?: string };

/** Past entries with the part connected to a project split off. A row's Reserve projects lines take it first, money not labelled last. */
export function splitProjectPayments(entries: readonly Entry[], payments: CompareInput["projectPayments"], shows: (project: string) => boolean): Tagged[] {
  const byRow = new Map<string, Array<{ project: string; left: number }>>();
  for (const p of payments ?? []) {
    if (!p.row || !p.project || !shows(p.project)) continue;
    byRow.set(p.row, [...(byRow.get(p.row) ?? []), { project: p.project, left: cents(p.amount) }]);
  }
  const rank = (e: Entry) => (e.category === PROJECTS ? 0 : e.category === NOT_LABELLED ? 2 : 1);
  const parts = new Map<Entry, Tagged[]>();
  for (const e of [...entries].filter((x) => x.direction === "out" && x.past && byRow.has(x.past.row)).sort((a, b) => rank(a) - rank(b))) {
    let left = cents(e.amount);
    const out: Tagged[] = [];
    for (const p of byRow.get(e.past!.row)!) {
      const take = Math.min(left, p.left);
      if (take <= 0) continue;
      p.left -= take;
      left -= take;
      out.push({ ...e, amount: dollars(take), project: p.project });
    }
    if (left) out.push({ ...e, amount: dollars(left) });
    parts.set(e, out);
  }
  return entries.flatMap((e) => parts.get(e) ?? [e]);
}

export function buildCompareYears(input: CompareInput): CompareAnswer {
  const owner = input.viewer === "owner";
  const startMonth = startMonthFrom(input.startMonth);
  const today = String(input.today).slice(0, 10);
  const currentYear = fiscalYearOf(today, startMonth);
  const operating = operatingFundOf(input.funds as never);
  const funds = owner ? input.funds.filter((f) => f.owner_visible) : input.funds;
  const fund = (funds.find((f) => f.id === input.fund) ?? funds.find((f) => f.id === operating) ?? funds[0])?.id ?? null;
  const memberNames = input.memberNames ?? new Set<string>();
  const people = owner ? peoplePattern(memberNames) : null;
  const titles = new Map((input.projects ?? []).map((p) => [p.id, p.title]));
  /** An owner is told nothing of a project they can't see: its money stays in its category. */
  const shows = (project: string) => !owner || titles.has(project);

  const pastYears = (input.pastYears ?? []).map((y) => ({ ...y, entries: splitProjectPayments(y.entries, input.projectPayments, shows) }));
  const { all, sourceOf } = sourcedMoney({ ...input, pastYears }, { today, fund: null });
  const out = (all as Tagged[]).filter((e) => e.direction === "out");
  const inFund = (e: Entry) => !fund || (e.fund ?? operating) === fund;
  const projectOf = (e: Tagged): string | null => {
    const id = e.project ?? idOf(e.row?.project);
    return id && shows(id) ? id : e.category === PROJECTS ? "" : null;
  };

  // The months compared: the whole year, or the current year's finished months.
  const finished = fiscalMonths(currentYear, startMonth).filter((m) => m < today.slice(0, 7));
  const soFar = !!input.soFar && finished.length > 0;
  const count = soFar ? finished.length : 12;
  const monthsOfYear = (year: number) => fiscalMonths(year, startMonth).slice(0, count);
  const sourced = (m: string) => (sourceOf(m) ?? "none") !== "none";
  const known = new Set<number>([
    ...out.map((e) => fiscalYearOf(String(e.date).slice(0, 10), startMonth)),
    ...[...(input.typedMonths ?? []).map((m) => m.month), ...pastYears.flatMap((y) => [...(y.months ?? [])])].map((m) => monthYear(m, startMonth)),
  ]);
  const years = [...known].filter((y) => (y < currentYear || (soFar && y === currentYear)) && fiscalMonths(y, startMonth).some(sourced)).sort((a, b) => a - b);
  if (soFar && !years.includes(currentYear)) years.push(currentYear);
  const at = new Map<string, number>();
  years.forEach((y, i) => monthsOfYear(y).forEach((m) => at.set(m, i)));
  const zeros = () => years.map(() => 0);

  // What is missing: an account's statement, or a month with nothing at all.
  const fromStatements = [...at.keys()].filter((m) => sourceOf(m) === "statements").sort();
  const gaps = fromStatements.length ? missingStatementMonths(input.spans ?? [], input.rows ?? [], fromStatements[0]!, fromStatements.at(-1)!) : new Map<string, string[]>();
  const opened = String(funds.find((f) => f.id === fund)?.opening_balance_date ?? "").slice(0, 10);

  // ── Spending ─────────────────────────────────────────────────────────────
  const spentBy = new Map<string, number[]>();
  const movedBy = new Map<string, number[]>();
  const projectBy = new Map<string, number[]>();
  const notLabelled = zeros();
  /** Money not labelled in any fund: it may belong to this one. */
  const open = zeros();
  const add = (map: Map<string, number[]>, key: string, i: number, c: number) => {
    if (!map.has(key)) map.set(key, zeros());
    map.get(key)![i]! += c;
  };
  interface Payee { kind: PayeeKind; vendorId: string | null; name: string; cats: Map<string, number[]>; toProjects: number[] }
  const payees = new Map<string, Payee>();
  const payeeOf = (e: Tagged): { key: string; kind: PayeeKind; vendorId: string | null; name: string } => {
    const row = e.row ?? (e.past ? { id: "", vendor_ref: e.past.vendor } : null);
    if (e.category === "owner_refund" || (owner && row && namesAnOwner(row, memberNames, people))) return { key: "~owner_refunds", kind: "owner_refunds", vendorId: null, name: "Refunds to owners" };
    if ("coveredFee" in e && !owner) return { key: "~fees", kind: "fees", vendorId: null, name: "Online payment fees" };
    if (!row && !("coveredFee" in e)) return { key: "~totals", kind: "totals_only", vendorId: null, name: "Months with totals only" };
    const ref = row?.vendor_ref && typeof row.vendor_ref === "object" ? row.vendor_ref : null;
    const id = idOf(row?.vendor_ref);
    return id ? { key: id, kind: "vendor", vendorId: id, name: vendorLabel(ref) } : { key: "~no_vendor", kind: "no_vendor", vendorId: null, name: "No vendor yet" };
  };
  for (const e of out) {
    const i = at.get(monthOf(e.date));
    if (i === undefined) continue;
    const c = cents(e.amount);
    const project = projectOf(e);
    if (e.category === NOT_LABELLED && project == null) {
      open[i]! += c;
      if (inFund(e)) notLabelled[i]! += c;
      continue;
    }
    if (!inFund(e)) continue;
    const category = e.category || "other";
    const who = payeeOf(e);
    if (!payees.has(who.key)) payees.set(who.key, { kind: who.kind, vendorId: who.vendorId, name: who.name, cats: new Map(), toProjects: zeros() });
    const payee = payees.get(who.key)!;
    if (project != null) {
      add(projectBy, project, i, c);
      if (category !== PROJECTS && category !== NOT_LABELLED) add(movedBy, category, i, c);
      payee.toProjects[i]! += c;
      continue;
    }
    add(spentBy, category, i, c);
    add(payee.cats, category, i, c);
  }

  // ── Budgets ──────────────────────────────────────────────────────────────
  const period: BudgetPeriod = { kind: "to_date", through: count - 1 };
  const WHOLE: BudgetPeriod = { kind: "to_date", through: 11 };
  const costs = (lines: readonly BudgetLine[]) => lines.filter((l) => l.kind === "expense" && l.category !== PROJECTS);
  const sum = (lines: readonly BudgetLine[], p: BudgetPeriod) => lines.reduce((s, l) => s + linePeriodCents(l, p), 0);
  const plans = years.map((year) => {
    const b = input.budgets.find((x) => x.year === year && (!fund || (x.fund ?? operating) === fund) && (!owner || x.state === "adopted"));
    if (!b) return null;
    const lines = normalizeBudgetLines(b.lines as never[]);
    const versions = budgetVersions(b.earlierVersions);
    const figures = [...versions.map((v) => v.lines), lines];
    const by = (list: readonly BudgetLine[]) => new Map(costs(list).map((l) => [l.category, linePeriodCents(l, period)]));
    return {
      draft: b.state !== "adopted",
      total: sum(costs(lines), period),
      first: versions.length ? sum(costs(versions[0]!.lines), period) : null,
      byCategory: by(lines),
      firstBy: versions.length ? by(versions[0]!.lines) : null,
      projects: sum(lines.filter((l) => l.kind === "expense" && l.category === PROJECTS), period),
      changes: versions.map((v, n) => ({ on: v.changed_on, reason: v.reason, from: dollars(sum(costs(figures[n]!), WHOLE)), to: dollars(sum(costs(figures[n + 1]!), WHOLE)) })).filter((c) => c.from !== c.to),
    };
  });

  // ── The answer ───────────────────────────────────────────────────────────
  const openAll: number[] = [];
  const incomplete: boolean[] = [];
  const answerYears = years.map((year, i): CompareYear => {
    const months = monthsOfYear(year);
    const groups = new Map<string, number>();
    for (const list of gaps.values()) {
      const here = list.filter((m) => months.includes(m) && sourceOf(m) === "statements");
      if (here.length) groups.set(here.join(), (groups.get(here.join()) ?? 0) + 1);
    }
    // A month before the fund's opening date is inside its opening balance, so its recorded money is not here.
    const empty = months.filter((m) => !sourced(m) || (sourceOf(m) === "recorded" && !!opened && `${m}-01` < opened));
    const unrecorded = input.bankRows ? months.filter((m) => sourceOf(m) === "recorded").reduce((s, m) => s + cents(bankRowsWithoutCategory(input.bankRows!, `${m}-01`, `${m}-31`).total), 0) : 0;
    const spent = [...spentBy.values()].reduce((s, v) => s + v[i]!, 0);
    const plan = plans[i] ?? null;
    openAll[i] = open[i]! + unrecorded;
    incomplete[i] = groups.size > 0 || empty.length > 0;
    return {
      year,
      label: fiscalYearLabel(year, startMonth),
      spent: dollars(spent),
      budget: plan ? dollars(plan.total) : null,
      firstBudget: plan?.first != null && plan.first !== plan.total ? dollars(plan.first) : null,
      draft: !!plan?.draft,
      changes: plan?.changes ?? [],
      verdict: verdictOf(spent, plan?.total ?? null, openAll[i]!, incomplete[i]!),
      atLeast: incomplete[i]!,
      missingStatements: [...groups].map(([list, accounts]) => ({ accounts, months: monthsText(list.split(",")) })),
      noRecords: empty.length ? monthsText(empty) : null,
      notLabelled: dollars(notLabelled[i]!),
      notRecorded: owner ? null : dollars(unrecorded),
      projects: dollars([...projectBy.values()].reduce((s, v) => s + v[i]!, 0)),
      projectBudget: plan?.projects ? dollars(plan.projects) : null,
    };
  });

  const latestFirst = (a: readonly number[], b: readonly number[]) => {
    for (let i = years.length - 1; i >= 0; i--) if (a[i] !== b[i]) return b[i]! - a[i]!;
    return 0;
  };
  const covered = coveredPayments(out.filter((e) => inFund(e) && at.has(monthOf(e.date)) && projectOf(e) == null), { named: !owner || !!input.ownersSeeVendors, memberNames, people });
  const keys = new Set([...spentBy.keys(), ...movedBy.keys(), ...plans.flatMap((p) => (p ? [...p.byCategory.keys(), ...(p.firstBy?.keys() ?? [])] : []))]);
  const categories = [...keys]
    .map((key): CompareCategory => {
      const spent = spentBy.get(key) ?? zeros();
      const budget = plans.map((p) => (p ? (p.byCategory.get(key) ?? 0) : null));
      return {
        key,
        label: categoryName(key),
        spent: spent.map(dollars),
        budget: budget.map((b) => (b == null ? null : dollars(b))),
        firstBudget: plans.map((p, i) => (p?.firstBy && (p.firstBy.get(key) ?? 0) !== budget[i] ? dollars(p.firstBy.get(key) ?? 0) : null)),
        verdict: spent.map((s, i) => verdictOf(s, budget[i]!, openAll[i]!, incomplete[i]!)),
        toProjects: (movedBy.get(key) ?? zeros()).map(dollars),
        notes: covered.flatMap((p) => {
          const year = fiscalYearOf(p.paidOn, startMonth);
          const note = p.category === key ? prepaidNote(p, fiscalMonths(year, startMonth)) : null;
          return note ? [{ year, note }] : [];
        }),
      };
    })
    .sort((a, b) => latestFirst(a.spent, b.spent) || a.label.localeCompare(b.label));

  const titled = new Map<string | null, { id: string | null; title: string; spent: number[] }>();
  for (const [id, spent] of projectBy) {
    const key = titles.has(id) ? id : id ? null : "";
    const row = titled.get(key) ?? { id: titles.has(id) ? id : null, title: titles.get(id) ?? (id ? "Other projects" : "Not connected to a project"), spent: zeros() };
    row.spent = row.spent.map((c, i) => c + spent[i]!);
    titled.set(key, row);
  }

  return {
    viewer: input.viewer,
    fund,
    funds: funds.map((f) => ({ id: f.id, name: f.name || (f.kind === "operating" ? "Operating" : "Fund") })),
    years: answerYears,
    current: finished.length ? { year: currentYear, label: fiscalYearLabel(currentYear, startMonth), months: span(finished[0]!, finished.at(-1)!) } : null,
    soFar,
    categories,
    payees:
      owner && !input.ownersSeeVendors
        ? null
        : [...payees]
            .map(([key, p]): ComparePayee => {
              const byCategory = [...p.cats].map(([category, spent]) => ({ category, spent: spent.map(dollars) })).sort((a, b) => latestFirst(a.spent, b.spent));
              return { key, kind: p.kind, vendorId: p.vendorId, name: p.name, spent: zeros().map((_, i) => dollars([...p.cats.values()].reduce((s, v) => s + v[i]!, 0))), toProjects: p.toProjects.map(dollars), byCategory };
            })
            .sort((a, b) => Number(a.kind !== "vendor") - Number(b.kind !== "vendor") || a.name.localeCompare(b.name)),
    projects: owner ? null : [...titled.values()].map((p) => ({ ...p, spent: p.spent.map(dollars) })),
  };
}

// ── The sentence over the chart ─────────────────────────────────────────────

const listed = (items: readonly (string | number)[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : String(items[0] ?? ""));

/** "Over budget in 2023 and 2024, under in 2026. Insurance changed the most: $18,800 more in 2026 than in 2022." */
export function compareSentence(a: Pick<CompareAnswer, "years" | "categories">, shown: readonly number[], money: (n: number) => string): string {
  const is = (v: Verdict) => shown.filter((i) => a.years[i]!.verdict === v).map((i) => a.years[i]!.label);
  const over = is("over");
  const under = is("under");
  const parts = [...(over.length ? [`Over budget in ${listed(over)}`] : []), ...(under.length ? [`${over.length ? "under" : "Under budget"} in ${listed(under)}`] : [])];
  const on = is("on");
  const first = parts.length ? `${parts.join(", ")}.` : on.length ? `On budget in ${listed(on)}.` : "No year here can be compared with a budget yet.";
  const whole = shown.filter((i) => !a.years[i]!.atLeast);
  if (whole.length < 2) return first;
  const [from, to] = [whole[0]!, whole.at(-1)!];
  const most = a.categories.map((c) => ({ label: c.label, by: cents(c.spent[to]) - cents(c.spent[from]) })).sort((x, y) => Math.abs(y.by) - Math.abs(x.by))[0];
  if (!most?.by) return first;
  return `${first} ${most.label} changed the most: ${money(Math.abs(most.by) / 100)} ${most.by > 0 ? "more" : "less"} in ${a.years[to]!.label} than in ${a.years[from]!.label}.`;
}
