/**
 * 1033 Lenox finance history, phase F1: legacy history as reports
 * (docs/plan-1033-finance-migration.md).
 *
 * Reporting, not bookkeeping: no payment, expense, allocation or transfer rows.
 * The legacy bank history and budgets become PDFs in `hoa_financial_reports`:
 *
 *   Income and expenses 2025, 2026 (January to May)   income_statement, owners
 *   Monthly balances 2025–2026                        bank_statement,   board
 *   Operating budget 2023, 2024, 2025, 2026           budget,           owners
 *
 * TWO SETS OF FIGURES
 * -------------------
 * Part of the 2026 savings history was imported twice into the legacy system:
 * Special Assessment rows also filed under Reserve, and some filed twice under
 * Special (see `findCopies`). Both sets are built so the board can choose:
 *   as-recorded   exactly what legacy holds, with the mismatches footnoted.
 *   corrected     those copied rows left out, and the statement balances that do
 *                 not agree with the rows replaced by the computed ones.
 * Neither changes anything in either system's records.
 *
 * --dry writes both sets and summary.md to logs/1033-finance/ and uploads
 * nothing. The real run needs `--figures=corrected` or `--figures=as-recorded`;
 * it uploads as the app's report upload does and creates **draft** rows,
 * matched on org + report_type + period + title, so a re-run creates nothing.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/finance1-reports.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/finance1-reports.ts --figures=corrected
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import type { ReportDoc, ReportTable } from "../../core/shared/reporting/report-pdf";
import { fiscalYearOf } from "../../core/shared/finance/reports";
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";
import {
  DRY,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  getOrg,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  tally,
  tallyLines,
  tgt,
} from "../lib/migrate-1033";

const OUT = "logs/1033-finance";
const FOOTER = "Prepared by HOA Connect from the community's earlier bookkeeping records.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EXPENSE_ORDER = ["Insurance", "Utilities", "Contract Services", "Administrative", "Regulatory", "Maintenance", "Uncategorized"];
const SIGN: Record<string, 1 | -1> = { deposit: 1, transfer_in: 1, withdrawal: -1, fee: -1, transfer_out: -1 };

type Figures = "as-recorded" | "corrected";

interface Account { id: number; name: string; last4: string }
export interface Tx { id: number; account: number; date: string; type: string; cents: number; category: string; description: string; batch: string }
interface Statement { account: number; ym: string; begin: number; end: number }

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
export const money = (c: number) =>
  `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Month cells: no "$" (the table title says dollars), a dash for nothing. */
const cell = (c: number) => (c === 0 ? "-" : money(c).replace("$", ""));
export const sum = <T>(rows: T[], pick: (r: T) => number) => rows.reduce((s, r) => s + pick(r), 0);
export const monthName = (ym: string) => `${LONG_MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const signed = (t: Tx) => SIGN[t.type]! * t.cents;

// ── Legacy data ─────────────────────────────────────────────────────────────
export async function loadLegacy() {
  const accounts: Account[] = (await readSource("accounts", "id,account_name,account_number"))
    .map((a) => ({ id: a.id, name: a.account_name, last4: String(a.account_number).slice(-4) }))
    .sort((a, b) => a.id - b.id);
  const years = new Map<number, number>((await readSource("fiscal_years", "id,year")).map((y) => [y.id, Number(y.year)]));
  const categories = await readSource("budget_categories", "id,category_name,fiscal_year,fiscal_year_budget_id,monthly_budget,yearly_budget,description");
  const categoryName = new Map<number, string>(categories.map((c) => [c.id, c.category_name]));

  const txs: Tx[] = (
    await readSource("transactions", "id,account_id,transaction_date,transaction_type,amount,category_id,description,import_batch_id,status")
  ).map((t) => {
    if (!SIGN[t.transaction_type]) throw new Error(`transaction ${t.id}: unknown type "${t.transaction_type}"`);
    if (t.status !== "published") throw new Error(`transaction ${t.id}: unexpected status "${t.status}"`);
    if (!(Number(t.amount) > 0)) throw new Error(`transaction ${t.id}: amount ${t.amount} is not positive; the signs assume it is`);
    return {
      id: t.id,
      account: t.account_id,
      date: String(t.transaction_date).slice(0, 10),
      type: t.transaction_type,
      cents: cents(t.amount),
      category: t.category_id ? (categoryName.get(t.category_id) ?? "Uncategorized") : "Uncategorized",
      description: String(t.description ?? "").replace(/\s+/g, " "),
      batch: String(t.import_batch_id ?? ""),
    };
  });

  const statements: Statement[] = (
    await readSource("monthly_statements", "account_id,fiscal_year,statement_month,beginning_balance,ending_balance")
  ).map((s) => {
    const year = years.get(s.fiscal_year);
    if (!year) throw new Error(`monthly statement with unknown fiscal year ${s.fiscal_year}`);
    return { account: s.account_id, ym: `${year}-${String(s.statement_month).padStart(2, "0")}`, begin: cents(s.beginning_balance), end: cents(s.ending_balance) };
  });

  const budgets = (await readSource("fiscal_year_budgets", "id,name,fiscal_year,total_revenue,total_expenses,net_operating,monthly_assessment,unit_count"))
    .map((b) => ({ ...b, year: years.get(b.fiscal_year)! }))
    .sort((a, b) => a.year - b.year);
  const items = await readSource("budget_items", "id,category_id,fiscal_year_budget_id,description,monthly_budget,yearly_budget,sort");
  const reserves = await readSource("reserves", "date,amount");

  return { accounts, txs, statements, budgets, categories, items, reserves };
}
type Legacy = Awaited<ReturnType<typeof loadLegacy>>;

/**
 * Rows the legacy system holds twice, only among the two savings accounts:
 *
 *  1. Reserve rows that are Special Assessment rows: an import batch on Reserve
 *     holding a transfer whose other leg (same bank transaction number) names
 *     the Special account, taken together with an identical (date, type,
 *     amount) row on Special.
 *  2. Special rows imported twice: the same (date, type, amount) in a second
 *     import batch of that account. The first batch's rows are kept.
 */
export function findCopies(accounts: Account[], txs: Tx[]) {
  const reserve = accounts.find((a) => a.name === "Reserve Account");
  const special = accounts.find((a) => a.name.startsWith("40-Year"));
  if (!reserve || !special) throw new Error("Reserve or Special Assessment account not found.");
  const key = (t: Tx) => `${t.date}|${t.type}|${t.cents}`;
  const bankRef = (t: Tx) => /transaction#:\s*(\d{8,})/i.exec(t.description)?.[1];
  const named = (t: Tx) => /\.\.\.(\d{4})/.exec(t.description)?.[1];

  const legs = new Map<string, Tx[]>();
  for (const t of txs) {
    const r = t.type.startsWith("transfer") ? bankRef(t) : undefined;
    if (r) legs.set(r, [...(legs.get(r) ?? []), t]);
  }
  const proven = new Map<string, number>(); // Reserve batch → transfer legs proven to be Special's
  for (const group of legs.values())
    for (const t of group) {
      if (t.account !== reserve.id) continue;
      if (group.some((o) => o.account !== reserve.id && o.type !== t.type && named(o) === special.last4))
        proven.set(t.batch, (proven.get(t.batch) ?? 0) + 1);
    }

  const specialKeys = new Set(txs.filter((t) => t.account === special.id).map(key));
  const misfiled = txs.filter((t) => t.account === reserve.id && proven.has(t.batch) && specialKeys.has(key(t)));

  const byKey = new Map<string, Map<string, Tx[]>>();
  for (const t of txs.filter((x) => x.account === special.id)) {
    const batches = byKey.get(key(t)) ?? new Map<string, Tx[]>();
    batches.set(t.batch, [...(batches.get(t.batch) ?? []), t]);
    byKey.set(key(t), batches);
  }
  const doubled: Tx[] = [];
  for (const batches of byKey.values()) {
    const [, ...later] = [...batches.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [, rows] of later) doubled.push(...rows);
  }
  return { misfiled, doubled, provenLegs: sum([...proven.values()], (n) => n), reserve, special };
}

// ── Data check ──────────────────────────────────────────────────────────────
interface MonthRow {
  account: number;
  ym: string;
  rows: number;
  net: number;
  statement: Statement | null;
  /** statement end − (statement beginning + net); null with no statement. */
  diff: number | null;
  /** statement beginning − previous month's statement ending; null when either is missing. */
  gap: number | null;
  /** The balances to print. */
  begin: number | null;
  end: number | null;
  /** True when begin/end were worked out from the rows rather than read from a statement. */
  computed: boolean;
}

/**
 * Every account month with a statement or rows. "as-recorded" prints statement
 * balances only. "corrected" carries the balance forward from the first
 * statement through the rows, so every month has a balance.
 */
export function checkMonths(accounts: Account[], txs: Tx[], statements: Statement[], figures: Figures): MonthRow[] {
  const out: MonthRow[] = [];
  const lastYm = txs.map((t) => t.date.slice(0, 7)).sort().at(-1)!;
  for (const a of accounts) {
    const mine = statements.filter((s) => s.account === a.id).sort((x, y) => x.ym.localeCompare(y.ym));
    if (!mine.length) continue;
    let ym = mine[0]!.ym;
    let carried = mine[0]!.begin;
    let prevEnd: number | null = null;
    while (ym <= lastYm) {
      const rows = txs.filter((t) => t.account === a.id && t.date.startsWith(ym));
      const net = sum(rows, signed);
      const statement = mine.find((s) => s.ym === ym) ?? null;
      const diff = statement ? statement.end - (statement.begin + net) : null;
      const gap = statement && prevEnd !== null ? statement.begin - prevEnd : null;
      const agrees = !!statement && statement.begin === carried && diff === 0;
      out.push({
        account: a.id,
        ym,
        rows: rows.length,
        net,
        statement,
        diff,
        gap,
        begin: figures === "corrected" ? carried : (statement?.begin ?? null),
        end: figures === "corrected" ? carried + net : (statement?.end ?? null),
        computed: figures === "corrected" && !agrees,
      });
      carried += net;
      prevEnd = statement?.end ?? null;
      const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
      ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
  }
  return out;
}

const mismatched = (m: MonthRow) => (m.diff !== null && m.diff !== 0) || (m.gap !== null && m.gap !== 0);

// ── Documents ───────────────────────────────────────────────────────────────
/** The app's report model plus notes and page orientation. */
type Doc = Omit<ReportDoc, "tables"> & { tables: PdfTable[]; notes: string[]; landscape?: boolean };
/** `flow`: a long table starts where it is and runs on; `columnStyles` overrides the defaults. */
type PdfTable = ReportTable & { flow?: boolean; columnStyles?: Record<number, any> };

export interface Plan {
  doc: Doc;
  title: string;
  report_type: "income_statement" | "budget" | "bank_statement";
  period_start: string;
  period_end: string;
  audience: "owners" | "board";
  /** The fund the report is about, when it is one. */
  fundKind: "operating" | null;
}

export function incomeDoc(orgName: string, year: number, lastMonth: number, legacy: Legacy, txs: Tx[], figures: Figures, copies: Tx[]): Plan {
  const rows = txs.filter((t) => t.date.startsWith(`${year}-`));
  const months = Array.from({ length: lastMonth }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const period = lastMonth === 12 ? `${year}` : `${year} (January to ${LONG_MONTHS[lastMonth - 1]})`;
  const isIncome = (t: Tx) => t.type === "deposit";
  const isExpense = (t: Tx) => t.type === "withdrawal" || t.type === "fee";
  const cats = EXPENSE_ORDER.filter((c) => rows.some((t) => isExpense(t) && t.category === c));
  const unknown = [...new Set(rows.filter(isExpense).map((t) => t.category))].filter((c) => !EXPENSE_ORDER.includes(c));
  if (unknown.length) throw new Error(`Unexpected expense categories: ${unknown.join(", ")}`);
  const incomeCats = [...new Set(rows.filter(isIncome).map((t) => t.category))].sort();

  const funds = legacy.accounts;
  const total = (list: Tx[]) => sum(list, (t) => t.cents);
  const byFund = (pick: (t: Tx) => boolean) => {
    const per = funds.map((a) => total(rows.filter((t) => t.account === a.id && pick(t))));
    return [...per, sum(per, (n) => n)].map(money);
  };
  const head = ["", "Operating", "Reserve", "40-Year Special", "All funds"];
  const numeric = [1, 2, 3, 4];
  const summary: ReportTable[] = [
    {
      title: `Income by category, ${period}`,
      head: ["Category", ...head.slice(1)],
      body: incomeCats.map((c) => [c, ...byFund((t) => isIncome(t) && t.category === c)]),
      foot: ["Total income", ...byFund(isIncome)],
      numeric,
      emptyText: "No income recorded.",
    },
    {
      title: `Expenses by category, ${period}`,
      head: ["Category", ...head.slice(1)],
      body: cats.map((c) => [c, ...byFund((t) => isExpense(t) && t.category === c)]),
      foot: ["Total expenses", ...byFund(isExpense)],
      numeric,
      emptyText: "No expenses recorded.",
    },
  ];

  const monthly: ReportTable[] = [];
  for (const a of funds) {
    const mine = rows.filter((t) => t.account === a.id);
    const line = (label: string, pick: (t: Tx) => boolean, value: (t: Tx) => number = (t) => t.cents) => {
      const per = months.map((m) => sum(mine.filter((t) => t.date.startsWith(m) && pick(t)), value));
      return [label, ...per.map(cell), cell(sum(per, (n) => n))];
    };
    const cols = ["", ...months.map((m) => MONTHS[Number(m.slice(5, 7)) - 1]!), "Total"];
    const money_ = cols.map((_, i) => i).slice(1);
    monthly.push({
      title: `${a.name}: income and expenses by month, ${period} (dollars)`,
      head: cols,
      body: [
        ...incomeCats.map((c) => line(c, (t) => isIncome(t) && t.category === c)),
        line("Total income", isIncome),
        // Only the categories this fund spent in.
        ...cats.filter((c) => mine.some((t) => isExpense(t) && t.category === c)).map((c) => line(c, (t) => isExpense(t) && t.category === c)),
        line("Total expenses", isExpense),
      ],
      foot: line("Income less expenses", (t) => isIncome(t) || isExpense(t), signed),
      numeric: money_,
      emptyText: "No activity recorded.",
    });
    monthly.push({
      title: `${a.name}: moved between funds, ${period} (dollars)`,
      head: cols,
      body: [line("Moved in", (t) => t.type === "transfer_in"), line("Moved out", (t) => t.type === "transfer_out")],
      foot: line("Net moved", (t) => t.type.startsWith("transfer"), signed),
      numeric: money_,
      emptyText: "No transfers recorded.",
    });
  }

  const income = total(rows.filter(isIncome));
  const expense = total(rows.filter(isExpense));
  const movedIn = total(rows.filter((t) => t.type === "transfer_in"));
  const movedOut = total(rows.filter((t) => t.type === "transfer_out"));
  const mineCopies = copies.filter((t) => t.date.startsWith(`${year}-`));
  const copyTotals = `${money(total(mineCopies.filter(isIncome)))} of income, ${money(total(mineCopies.filter(isExpense)))} of expenses and ${money(total(mineCopies.filter((t) => t.type.startsWith("transfer"))))} of transfers`;

  const notes = [
    "Income is every deposit the bank accounts received, including interest, loan proceeds and returned payments. Expenses are withdrawals and bank fees. Categories are the ones the earlier bookkeeping assigned.",
    "Money moved between the community's own accounts is neither income nor expense and is shown separately.",
    ...(movedIn !== movedOut
      ? [`Transfers recorded into the funds (${money(movedIn)}) and out of them (${money(movedOut)}) differ by ${money(Math.abs(movedIn - movedOut))}: the records do not hold both sides of every transfer.`]
      : []),
    ...(mineCopies.length
      ? [
          figures === "corrected"
            ? `${mineCopies.length} entries that the earlier records held twice (Special Assessment activity also filed under Reserve, or filed twice) are counted once here. Left out: ${copyTotals}.`
            : `These figures are as the earlier records hold them. ${mineCopies.length} entries appear to be held twice (Special Assessment activity also filed under Reserve, or filed twice), adding ${copyTotals}.`,
        ]
      : []),
    "This is a summary of bank activity, not an audited financial statement.",
  ];

  const title = `Income and expenses ${period}`;
  return {
    title,
    report_type: "income_statement",
    period_start: `${year}-01-01`,
    period_end: `${year}-${String(lastMonth).padStart(2, "0")}-${String(new Date(Date.UTC(year, lastMonth, 0)).getUTCDate()).padStart(2, "0")}`,
    audience: "owners",
    fundKind: null,
    doc: {
      title: `${orgName}: Income and expenses`,
      subtitle: `${period} · by fund and category`,
      kpis: [
        { label: "Income", value: money(income) },
        { label: "Expenses", value: money(expense) },
        { label: "Income less expenses", value: money(income - expense) },
      ],
      tables: [...summary, ...monthly],
      notes,
      landscape: true,
      footer: FOOTER,
      filename: `1033-lenox-income-and-expenses-${year}.pdf`,
    },
  };
}

function balancesDoc(orgName: string, legacy: Legacy, months: MonthRow[], figures: Figures): Plan {
  const notes: string[] = [];
  const tables: ReportTable[] = legacy.accounts.map((a) => {
    const body = months
      .filter((m) => m.account === a.id)
      .map((m) => {
        const marks: string[] = [];
        const note = (text: string) => {
          notes.push(`${notes.length + 1}. ${a.name}, ${monthName(m.ym)}: ${text}`);
          marks.push(String(notes.length));
        };
        if (figures === "as-recorded") {
          if (!m.statement) note(`no monthly statement was recorded. The ${m.rows} recorded entries add up to ${money(m.net)}.`);
          else {
            if (m.diff) note(`the beginning balance plus the month's recorded entries (${money(m.net)}) comes to ${money(m.statement.begin + m.net)}, not the recorded ending balance (difference ${money(m.diff)}).`);
            if (m.gap) note(`the beginning balance differs from the previous month's ending balance by ${money(m.gap)}.`);
          }
        } else if (m.computed && m.statement) {
          note(`worked out from the recorded entries. The earlier records showed a statement of ${money(m.statement.begin)} to ${money(m.statement.end)}, which does not agree with them.`);
        }
        const computedOnly = figures === "corrected" && !m.statement;
        return [
          `${monthName(m.ym)}${computedOnly ? " *" : ""}`,
          m.begin === null ? "-" : money(m.begin),
          m.end === null ? "-" : money(m.end),
          m.begin === null || m.end === null ? "-" : money(m.end - m.begin),
          marks.join(", "),
        ];
      });
    return {
      title: `${a.name} (Chase ...${a.last4})`,
      head: ["Month", "Beginning balance", "Ending balance", "Change", "Note"],
      body,
      numeric: [1, 2, 3, 4],
      emptyText: "No statements recorded.",
    };
  });

  const lead =
    figures === "corrected"
      ? [
          "Months marked * have no monthly statement in the earlier records; their balances are worked out from the recorded entries.",
          "Entries the earlier records held twice are counted once. Compare any balance with the bank's statement before relying on it.",
        ]
      : ["Balances are the monthly statements as the earlier records hold them. A dash means no statement was recorded. Numbers in the Note column refer to the notes below."];

  const last = months.map((m) => m.ym).sort().at(-1)!;
  return {
    title: "Monthly balances 2025–2026",
    report_type: "bank_statement",
    period_start: "2025-01-01",
    period_end: `${last}-${String(new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`,
    audience: "board",
    fundKind: null,
    doc: {
      title: `${orgName}: Monthly balances`,
      subtitle: `January 2025 to ${monthName(last)} · three Chase accounts`,
      kpis: legacy.accounts.map((a) => {
        const end = months.filter((m) => m.account === a.id && m.end !== null).at(-1)!;
        return { label: `${a.name.replace(" Account", "").replace(" Assessment", "")}, ${MONTHS[Number(end.ym.slice(5)) - 1]} ${end.ym.slice(0, 4)}`, value: money(end.end!) };
      }),
      tables,
      notes: [...lead, ...notes],
      footer: FOOTER,
      filename: "1033-lenox-monthly-balances-2025-2026.pdf",
    },
  };
}

function budgetDoc(orgName: string, legacy: Legacy, budget: any): { plan: Plan; problems: string[] } {
  const problems: string[] = [];
  const differs = (label: string, a: number, b: number) => {
    if (a !== b) problems.push(`${budget.year} budget: ${label} (${money(a)} vs ${money(b)}, difference ${money(a - b)})`);
  };
  const cats = legacy.categories.filter((c) => c.fiscal_year_budget_id === budget.id && c.category_name !== "Revenue").sort((a, b) => a.id - b.id);
  const itemsOf = (c: any) =>
    legacy.items.filter((i) => i.category_id === c.id).sort((a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || a.id - b.id);
  const orphan = legacy.items.filter((i) => i.fiscal_year_budget_id === budget.id && !cats.some((c) => c.id === i.category_id));
  if (orphan.length) problems.push(`${budget.year} budget: ${orphan.length} items outside the expense categories: ${orphan.map((i) => i.description).join(", ")}`);

  const itemTables: ReportTable[] = cats.map((c) => {
    const items = itemsOf(c);
    const m = sum(items, (i: any) => cents(i.monthly_budget));
    const y = sum(items, (i: any) => cents(i.yearly_budget));
    differs(`${c.category_name} line items vs category total, yearly`, y, cents(c.yearly_budget));
    return {
      title: `${c.category_name}${c.description ? `: ${c.description}` : ""}`,
      head: ["Line item", "Monthly", "Yearly"],
      body: items.map((i) => [String(i.description ?? "").trim(), money(cents(i.monthly_budget)), money(cents(i.yearly_budget))]),
      foot: ["Total of line items", money(m), money(y)],
      numeric: [1, 2],
      emptyText: "No line items.",
    };
  });

  const catMonthly = sum(cats, (c: any) => cents(c.monthly_budget));
  const catYearly = sum(cats, (c: any) => cents(c.yearly_budget));
  const revenue = cents(budget.total_revenue);
  const expenses = cents(budget.total_expenses);
  const net = cents(budget.net_operating);
  const assessment = cents(budget.monthly_assessment);
  const units = Number(budget.unit_count);
  differs("category totals vs budget total expenses", catYearly, expenses);
  differs("revenue less expenses vs recorded net", revenue - expenses, net);
  const fromAssessments = assessment * units * 12;

  const notes = [
    `Total revenue and total expenses are as the budget records them. ${units} units at ${money(assessment)} a month for 12 months comes to ${money(fromAssessments)}${
      fromAssessments === revenue ? "." : `; the budget's total revenue is ${money(revenue)}.`
    }`,
    ...(catYearly !== expenses ? [`The categories add up to ${money(catYearly)}, ${money(Math.abs(catYearly - expenses))} ${catYearly > expenses ? "more" : "less"} than the budget's total expenses.`] : []),
    ...cats
      .filter((c) => sum(itemsOf(c), (i: any) => cents(i.yearly_budget)) !== cents(c.yearly_budget))
      .map((c) => `${c.category_name}: the line items add up to ${money(sum(itemsOf(c), (i: any) => cents(i.yearly_budget)))}; the category total recorded is ${money(cents(c.yearly_budget))}.`),
    "A budget is the plan for the year, not what was spent.",
  ];
  if (budget.year === 2023) {
    const last = [...legacy.reserves].sort((a, b) => String(a.date).localeCompare(String(b.date))).at(-1);
    if (last) {
      const [y, m, d] = String(last.date).slice(0, 10).split("-").map(Number);
      notes.push(`Reserve balance recorded on ${LONG_MONTHS[m! - 1]} ${d}, ${y}: ${money(cents(last.amount))}.`);
    }
  }

  const plan: Plan = {
    title: `Operating budget ${budget.year}`,
    report_type: "budget",
    period_start: `${budget.year}-01-01`,
    period_end: `${budget.year}-12-31`,
    audience: "owners",
    fundKind: "operating",
    doc: {
      title: `${orgName}: Operating budget ${budget.year}`,
      subtitle: `January to December ${budget.year} · ${units} units`,
      kpis: [
        { label: "Monthly assessment", value: money(assessment) },
        { label: "Total revenue", value: money(revenue) },
        { label: "Total expenses", value: money(expenses) },
        { label: "Net", value: money(net) },
      ],
      tables: [
        {
          title: "Budget by category",
          head: ["Category", "Monthly", "Yearly"],
          body: cats.map((c) => [c.category_name, money(cents(c.monthly_budget)), money(cents(c.yearly_budget))]),
          foot: ["Total", money(catMonthly), money(catYearly)],
          numeric: [1, 2],
          emptyText: "No categories.",
        },
        ...itemTables,
      ],
      notes,
      footer: FOOTER,
      filename: `1033-lenox-operating-budget-${budget.year}.pdf`,
    },
  };
  return { plan, problems };
}

// ── PDF ─────────────────────────────────────────────────────────────────────
/**
 * The app's report look (core/app/composables/useReportPdf.ts), which draws
 * only in the browser, with the same library; plus landscape pages and notes.
 */
export function renderPdf(doc: Doc): Buffer {
  const INK: [number, number, number] = [17, 24, 39];
  const MUTED: [number, number, number] = [107, 114, 128];
  const RULE: [number, number, number] = [229, 231, 235];
  const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true, orientation: doc.landscape ? "landscape" : "portrait" });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = doc.landscape ? 36 : 48;
  let y = 48;

  pdf.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK);
  pdf.text(doc.title, margin, y);
  y += 18;
  pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED);
  pdf.text(doc.subtitle, margin, y);
  y += 24;

  const colW = (pageW - margin * 2) / Math.max(doc.kpis.length, 1);
  doc.kpis.forEach((k, idx) => {
    const x = margin + idx * colW;
    pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    pdf.text(k.label.toUpperCase(), x, y);
    pdf.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK);
    pdf.text(k.value, x, y + 16);
  });
  y += 34;
  pdf.setDrawColor(...RULE).line(margin, y, pageW - margin, y);
  y += 20;

  for (const t of doc.tables) {
    // A short table is kept whole with its title.
    const height = t.flow ? 90 : 34 + t.body.length * (doc.landscape ? 17 : 19);
    if (y + Math.min(height, pageH - 140) > pageH - 48) {
      pdf.addPage();
      y = 48;
    }
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...INK);
    pdf.text(t.title, margin, y);
    y += 8;

    if (!t.body.length) {
      pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED);
      pdf.text(t.emptyText, margin, y + 14);
      y += 36;
      continue;
    }

    const wide = t.head.length > 6;
    const columnStyles: Record<number, any> = {};
    for (const c of t.numeric) columnStyles[c] = { halign: "right" };
    if (wide) columnStyles[0] = { cellWidth: 102 };
    else if (t.head.length === 3) Object.assign(columnStyles, { 1: { halign: "right", cellWidth: 90 }, 2: { halign: "right", cellWidth: 90 } });
    Object.assign(columnStyles, t.columnStyles);
    autoTable(pdf, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 48 },
      head: [t.head],
      body: t.body,
      foot: t.foot ? [t.foot] : undefined,
      theme: "plain",
      styles: { font: "helvetica", fontSize: wide ? (t.head.length > 10 ? 7 : 8.5) : 9, cellPadding: wide ? { top: 3.5, bottom: 3.5, left: 2, right: 2 } : 4, textColor: INK },
      headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.5 }, lineColor: RULE },
      footStyles: { fontStyle: "bold", lineWidth: { top: 0.5 }, lineColor: RULE },
      columnStyles,
      showFoot: "lastPage",
      rowPageBreak: t.flow ? "avoid" : "auto",
      didParseCell: (data: any) => {
        // Heads and totals sit over their columns; subtotal rows read bold.
        if (data.section !== "body" && t.numeric.includes(data.column.index)) data.cell.styles.halign = "right";
        if (data.section === "body" && String((data.row.raw as string[])[0]).startsWith("Total ")) data.cell.styles.fontStyle = "bold";
      },
    });
    y = ((pdf as any).lastAutoTable?.finalY ?? y) + 28;
  }

  if (doc.notes.length) {
    pdf.setFont("helvetica", "normal").setFontSize(9);
    const lines = doc.notes.map((n) => pdf.splitTextToSize(n, pageW - margin * 2) as string[]);
    if (y + 40 > pageH - 48) {
      pdf.addPage();
      y = 48;
    }
    pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...INK);
    pdf.text("Notes", margin, y);
    y += 16;
    for (const block of lines) {
      if (y + block.length * 12 > pageH - 48) {
        pdf.addPage();
        y = 48;
      }
      pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUTED);
      pdf.text(block, margin, y);
      y += block.length * 12 + 4;
    }
  }

  const pages = pdf.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    pdf.setPage(p);
    pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    pdf.text(doc.footer, margin, pageH - 24);
    pdf.text(`Page ${p} of ${pages}`, pageW - margin, pageH - 24, { align: "right" });
  }
  return Buffer.from(pdf.output("arraybuffer"));
}

// ── Upload ──────────────────────────────────────────────────────────────────
/**
 * The upload route's steps (core/server/api/org/financial-reports/index.post.ts)
 * for a draft: the file in Records › Financial reports with the
 * `record-financial-report` mark, counted toward storage; then the row. A draft
 * writes no ledger entry and is not indexed; publishing in the app does both.
 */
export async function upload(orgId: string, folder: string, startMonth: number, fundId: string | null, plan: Plan, bytes: Buffer): Promise<string> {
  const form = new FormData();
  form.append("title", plan.doc.filename.replace(/\.pdf$/, ""));
  form.append("description", RECORD_FILE_MARKS.financialReport);
  form.append("folder", folder);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), plan.doc.filename);
  const fileId = (await tgt("/files", { method: "POST", body: form }))?.data?.id as string | undefined;
  if (!fileId) throw new Error(`Could not store ${plan.doc.filename}`);
  try {
    const row = await tgt("/items/hoa_financial_reports", {
      method: "POST",
      body: JSON.stringify({
        organization: orgId,
        title: plan.title,
        report_type: plan.report_type,
        period_start: plan.period_start,
        period_end: plan.period_end,
        fiscal_year: fiscalYearOf(plan.period_end, startMonth),
        file: fileId,
        source: "board",
        status: "draft",
        audience: plan.audience,
        fund: fundId,
      }),
    });
    const used = (await tgt(`/items/hoa_organizations/${orgId}?fields=storage_used_bytes`))?.data?.storage_used_bytes;
    await tgt(`/items/hoa_organizations/${orgId}`, {
      method: "PATCH",
      body: JSON.stringify({ storage_used_bytes: (Number(used) || 0) + bytes.length }),
    });
    return row?.data?.id;
  } catch (e) {
    // Nothing would name the file; do not leave it behind.
    await tgt(`/files/${fileId}`, { method: "DELETE" }).catch(() => undefined);
    throw e;
  }
}

// ── Summary ─────────────────────────────────────────────────────────────────
function totalsLines(legacy: Legacy, txs: Tx[]): string[] {
  const out = ["| Year | Fund | Income | Expenses | Moved in | Moved out | Net change |", "|---|---|---|---|---|---|---|"];
  for (const year of ["2025", "2026"])
    for (const a of legacy.accounts) {
      const rows = txs.filter((t) => t.account === a.id && t.date.startsWith(year));
      const of = (...types: string[]) => sum(rows.filter((t) => types.includes(t.type)), (t) => t.cents);
      out.push(
        `| ${year} | ${a.name} | ${money(of("deposit"))} | ${money(of("withdrawal", "fee"))} | ${money(of("transfer_in"))} | ${money(of("transfer_out"))} | ${money(sum(rows, signed))} |`
      );
    }
  return out;
}

function checkLines(legacy: Legacy, months: MonthRow[]): string[] {
  const name = (id: number) => legacy.accounts.find((a) => a.id === id)!.name;
  const out: string[] = [];
  const bad = months.filter(mismatched);
  const checked = months.filter((m) => m.statement).length;
  out.push(`${checked} statement months checked; ${bad.filter((m) => m.diff).length} where beginning + entries ≠ ending.`, "");
  for (const m of bad) {
    const parts = [];
    if (m.diff) parts.push(`${money(m.statement!.begin)} + ${money(m.net)} = ${money(m.statement!.begin + m.net)}, statement ends ${money(m.statement!.end)} (off ${money(m.diff)})`);
    if (m.gap) parts.push(`begins ${money(m.gap)} away from the previous month's ending`);
    out.push(`- ${name(m.account)}, ${monthName(m.ym)}: ${parts.join("; ")}`);
  }
  const none = months.filter((m) => !m.statement);
  out.push("", `Months with entries but no statement: ${none.map((m) => `${name(m.account).split(" ")[0]} ${m.ym}`).join(", ") || "none"}.`);
  return out;
}

/** Transfer legs with no opposite leg of the same date and amount on another account. */
export function unmatchedTransfers(legacy: Legacy, txs: Tx[]): string[] {
  const outs = txs.filter((t) => t.type === "transfer_out");
  const used = new Set<number>();
  const lone: Tx[] = [];
  for (const t of txs.filter((x) => x.type === "transfer_in")) {
    const o = outs.find((x) => !used.has(x.id) && x.cents === t.cents && x.account !== t.account && Math.abs(Date.parse(x.date) - Date.parse(t.date)) <= 4 * 86_400_000);
    if (o) used.add(o.id);
    else lone.push(t);
  }
  lone.push(...outs.filter((o) => !used.has(o.id)));
  return lone
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => `- ${t.date} ${legacy.accounts.find((a) => a.id === t.account)!.name} ${t.type === "transfer_in" ? "in" : "out"} ${money(t.cents)}`);
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const chosen = process.argv.find((a) => a.startsWith("--figures="))?.split("=")[1] as Figures | undefined;
  if (!DRY && chosen !== "corrected" && chosen !== "as-recorded")
    throw new Error("The real run needs --figures=corrected or --figures=as-recorded. Use --dry to build both and look first.");

  console.log(`\n🏢 1033 Lenox finance F1 (history as reports)${DRY ? "  (DRY RUN — nothing uploaded)" : `  (figures: ${chosen})`}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  const orgRow = (await tgt(`/items/hoa_organizations/${org.id}?fields=name,fiscal_year_start_month`))?.data;
  const orgName = String(orgRow?.name ?? "1033 Lenox");
  const startMonth = Number(orgRow?.fiscal_year_start_month) || 1;

  const legacy = await loadLegacy();
  const copies = findCopies(legacy.accounts, legacy.txs);
  const copied = [...copies.misfiled, ...copies.doubled];
  const copiedIds = new Set(copied.map((t) => t.id));
  const txsFor: Record<Figures, Tx[]> = { "as-recorded": legacy.txs, corrected: legacy.txs.filter((t) => !copiedIds.has(t.id)) };

  const lastMonth2026 = Math.max(...legacy.txs.filter((t) => t.date.startsWith("2026")).map((t) => Number(t.date.slice(5, 7))));
  const budgetProblems: string[] = [];
  const budgets = legacy.budgets.map((b) => {
    const { plan, problems } = budgetDoc(orgName, legacy, b);
    budgetProblems.push(...problems);
    return plan;
  });
  const plansFor = (figures: Figures): Plan[] => [
    incomeDoc(orgName, 2025, 12, legacy, txsFor[figures], figures, copied),
    incomeDoc(orgName, 2026, lastMonth2026, legacy, txsFor[figures], figures, copied),
    balancesDoc(orgName, legacy, checkMonths(legacy.accounts, txsFor[figures], legacy.statements, figures), figures),
    ...budgets,
  ];

  const checkRecorded = checkMonths(legacy.accounts, txsFor["as-recorded"], legacy.statements, "as-recorded");
  const checkCorrected = checkMonths(legacy.accounts, txsFor.corrected, legacy.statements, "corrected");

  if (DRY) {
    for (const figures of ["as-recorded", "corrected"] as const) {
      mkdirSync(`${OUT}/${figures}`, { recursive: true });
      for (const p of plansFor(figures)) {
        writeFileSync(`${OUT}/${figures}/${p.doc.filename}`, renderPdf(p.doc));
        console.log(`   wrote ${OUT}/${figures}/${p.doc.filename}`);
      }
    }
    const acct = (id: number) => legacy.accounts.find((a) => a.id === id)!.name;
    const copyLine = (t: Tx) => `- #${t.id} ${t.date} ${acct(t.account)} ${t.type} ${money(t.cents)}`;
    const summary = [
      `# 1033 finance F1 dry run, ${new Date().toISOString()}`,
      "",
      `${legacy.txs.length} legacy transactions, ${legacy.statements.length} monthly statements, ${legacy.budgets.length} budgets, ${legacy.items.length} budget items.`,
      "Signs: every amount is positive; deposit and transfer_in add, withdrawal, fee and transfer_out subtract.",
      "",
      "## Data check, as recorded",
      "",
      ...checkLines(legacy, checkRecorded),
      "",
      "## Rows held twice (left out of the corrected set)",
      "",
      `${copies.misfiled.length} Reserve rows that are Special Assessment rows (${copies.provenLegs} of their transfers are named by the bank's own transaction number as going to or from the Special account) and ${copies.doubled.length} Special rows imported twice.`,
      "",
      "## Data check, corrected",
      "",
      ...(checkCorrected.filter((m) => m.computed && m.statement).map((m) => `- ${acct(m.account)}, ${monthName(m.ym)}: statement ${money(m.statement!.begin)} → ${money(m.statement!.end)}, computed ${money(m.begin!)} → ${money(m.end!)}`)),
      "",
      "Closing balances, corrected: " + legacy.accounts.map((a) => { const m = checkCorrected.filter((x) => x.account === a.id).at(-1)!; return `${a.name} ${money(m.end!)} (${monthName(m.ym)})`; }).join("; ") + ".",
      "",
      "## Totals, as recorded",
      "",
      ...totalsLines(legacy, txsFor["as-recorded"]),
      "",
      "## Totals, corrected",
      "",
      ...totalsLines(legacy, txsFor.corrected),
      "",
      "## Expenses by category, corrected, all funds",
      "",
      "| Category | 2025 | 2026 |",
      "|---|---|---|",
      ...EXPENSE_ORDER.map((c) => {
        const of = (y: string) => money(sum(txsFor.corrected.filter((t) => t.category === c && t.date.startsWith(y) && (t.type === "withdrawal" || t.type === "fee")), (t) => t.cents));
        return `| ${c} | ${of("2025")} | ${of("2026")} |`;
      }),
      "",
      "## Budgets: figures that do not add up (footnoted in the PDFs)",
      "",
      ...(budgetProblems.length ? budgetProblems.map((p) => `- ${p}`) : ["none"]),
      "",
      "## Transfer legs with no matching other side, corrected",
      "",
      ...unmatchedTransfers(legacy, txsFor.corrected),
      "",
      "## The rows held twice",
      "",
      ...copied.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).map(copyLine),
      "",
    ];
    writeFileSync(`${OUT}/summary.md`, summary.join("\n"));
    console.log(`   wrote ${OUT}/summary.md\n`);
    console.log(summary.slice(0, summary.indexOf("## The rows held twice")).join("\n"));
    console.log("\n🔍 Dry run — nothing was uploaded.");
    return;
  }

  const existing = await readTarget("hoa_financial_reports", { organization: { _eq: org.id } }, "id,title,report_type,period_start,period_end");
  const matchKey = (r: { title: string; report_type: string; period_start: string | null; period_end: string }) =>
    [r.report_type, r.period_start?.slice(0, 10), r.period_end.slice(0, 10), r.title].join("|");
  const have = new Set(existing.map(matchKey));
  const folder = await orgFolder(org, "Records", "Financial reports");
  const operating = (await readTarget("finance_funds", { organization: { _eq: org.id }, kind: { _eq: "operating" } }, "id"))[0]?.id ?? null;
  if (!operating) throw new Error("The org has no operating fund.");

  const notes: string[] = [];
  for (const plan of plansFor(chosen!)) {
    if (have.has(matchKey(plan))) {
      tally("reports", "skipped");
      notes.push(`"${plan.title}" already there`);
      continue;
    }
    const id = await upload(org.id, folder, startMonth, plan.fundKind ? operating : null, plan, renderPdf(plan.doc));
    tally("reports", "created");
    notes.push(`"${plan.title}" created as draft (${plan.report_type}, ${plan.audience}): ${id}`);
  }

  printTallies();
  console.log("");
  for (const n of notes) console.log(`   - ${n}`);
  const file = appendLog(
    "finance1",
    [`\n## Finance F1 run, ${new Date().toISOString()} (figures: ${chosen})`, "", "```", ...tallyLines(), "```", "", ...notes.map((n) => `- ${n}`), ""].join("\n")
  );
  console.log(`\n   log appended to ${file}\n✅ F1 written (drafts).`);
}

// finance3-listings.ts imports from here; only a direct run builds the F1 reports.
if (process.argv[1]?.endsWith("finance1-reports.ts"))
  main().catch((e) => {
    console.error("\n❌ Error:", e?.message ?? e);
    process.exit(1);
  });
