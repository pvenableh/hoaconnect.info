/**
 * The year's statements from the ledger's lines (docs/spec-month-close.md §6.3–§6.9;
 * package Y.1). Every line sums exactly the accounts the spec names for it.
 *
 * Pure: no Directus, no Nuxt, no clock. Money is whole cents; a debit is positive
 * on the way in, and each row says how it is shown.
 */
import { accountOf, expenseAccountFor, isAccountCode } from "../chart";
import {
  CASH, INTERFUND, RECORDS_MARK, TOTAL, isExpense, isFundBalance, isRevenue,
  type Cell, type Statement, type StatementColumn, type StatementFund, type StatementId, type StatementLineIn, type StatementRow, type StatementsInput,
} from "./common";

/** Entries whose 1100 and 2100 lines are cash income (docs/spec-fund-ledger.md §6). */
const CASH_INCOME_RULES = new Set(["L4", "L5", "L7", "L8", "L11", "L12", "L13", "L23", "L24", "L25", "L32"]);

const FUND_ORDER: Record<StatementFund["kind"], number> = { operating: 0, reserve: 1, special_assessment: 2, other: 3 };

/** The expenditure lines of the cash report, by the chart's cash class, in the spec's order (§6.3). */
const CASH_CLASSES: ReadonlyArray<{ key: string; label: string; cashClass: string | null }> = [
  { key: "insurance", label: "Insurance", cashClass: "insurance" },
  { key: "lawn", label: "Lawn care", cashClass: "lawn care" },
  { key: "utilities", label: "Refuse and utilities", cashClass: "refuse and utilities" },
  { key: "maintenance", label: "Building maintenance", cashClass: "building maintenance" },
  { key: "professional", label: "Professional and management fees", cashClass: "professional and management fees" },
  { key: "administration", label: "Administration and salaries", cashClass: "administration and salaries" },
  { key: "taxes", label: "Taxes", cashClass: "taxes" },
  { key: "reserves", label: "Reserves for capital expenditures and deferred maintenance", cashClass: "reserves (capital and deferred maintenance)" },
  { key: "recreation", label: "Recreation", cashClass: "recreation" },
  // No account carries it: shown as nil (§6.3).
  { key: "security", label: "Security", cashClass: null },
  { key: "other", label: "Other", cashClass: "other" },
];

const EXPENSE_CODES = ["5000", "5010", "5020", "5030", "5040", "5050", "5060", "5070", "5080", "5090", "5100", "5110", "5120"];

/** The receipts line of an income account (§6.3). */
function receiptKey(account: string): string {
  if (account === "4000") return "r_assessments";
  if (account === "4010") return "r_special";
  if (account === "4100" || account === "4110" || account === "4120" || account === "4130" || account === "4150") return "r_fees";
  if (account === "4200") return "r_interest";
  return "r_other";
}

interface Prepared {
  input: StatementsInput;
  funds: StatementFund[];
  before: StatementLineIn[];
  inYear: StatementLineIn[];
  atEnd: StatementLineIn[];
  label: (code: string, fallback?: string) => string;
}

function prepare(input: StatementsInput): Prepared {
  const { start, end } = input.year;
  // The year's closing entry never counts (§6.2); closings of earlier years are part of the opening balances.
  const atEnd = input.lines.filter((l) => l.entry_date <= end && !(l.kind === "closing" && l.entry_date >= start));
  const funds = [...input.funds].map((f, i) => ({ f, i })).sort((a, b) => FUND_ORDER[a.f.kind] - FUND_ORDER[b.f.kind] || a.i - b.i).map((x) => x.f);
  const label = (code: string, fallback?: string) => input.labels?.[code] ?? fallback ?? (isAccountCode(code) ? accountOf(code).name : code);
  return { input, funds, before: atEnd.filter((l) => l.entry_date < start), inYear: atEnd.filter((l) => l.entry_date >= start), atEnd, label };
}

/** The year's own lines, its closing entry left out: what the revenue measure reads (§6.2). */
export function linesOfYear(input: StatementsInput): StatementLineIn[] {
  return prepare(input).inYear;
}

/** Sum per fund of `pick(line)` over lines; undefined picks count nothing. */
function byFund(lines: readonly StatementLineIn[], pick: (l: StatementLineIn) => number | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    const v = pick(l);
    if (v) out.set(l.fund, (out.get(l.fund) ?? 0) + v);
  }
  return out;
}

const fundColumns = (p: Prepared): StatementColumn[] => [...p.funds.map((f) => ({ id: f.id, label: f.name })), { id: TOTAL, label: "Total" }];

/** A row with one cell per fund and the funds' sum in the total column (null: left out of it). */
function fundRow(p: Prepared, key: string, label: string, values: Map<string, number>, opts: { strong?: boolean; effect?: 1 | -1 | 0; total?: number | null } = {}): StatementRow {
  const cells: Record<string, Cell> = {};
  let total = 0;
  for (const f of p.funds) {
    const v = values.get(f.id) ?? 0;
    cells[f.id] = v;
    total += v;
  }
  cells[TOTAL] = opts.total === undefined ? total : opts.total;
  return { key, label, cells, ...(opts.strong ? { strong: true } : {}), ...(opts.effect !== undefined ? { effect: opts.effect } : {}) };
}

/** The sum of rows, column by column; a null cell counts as nothing. */
function sumRows(key: string, label: string, rows: readonly StatementRow[], columns: readonly StatementColumn[], sign: ReadonlyArray<1 | -1> = []): StatementRow {
  const cells: Record<string, Cell> = {};
  for (const c of columns) {
    if (c.text) continue;
    cells[c.id] = rows.reduce((s, r, i) => s + (sign[i] ?? 1) * (typeof r.cells[c.id] === "number" ? (r.cells[c.id] as number) : 0), 0);
  }
  return { key, label, cells, strong: true };
}

const accounts = (...codes: string[]) => {
  const set = new Set(codes);
  return (l: StatementLineIn) => (set.has(l.account) ? l.amount_cents : undefined);
};
const negate = (pick: (l: StatementLineIn) => number | undefined) => (l: StatementLineIn) => {
  const v = pick(l);
  return v === undefined ? undefined : -v;
};

// ---------------------------------------------------------------------------
// §6.3 Report of cash receipts and expenditures, by fund

interface CashReading {
  /** row key → fund → cents, as shown. */
  rows: Map<string, Map<string, number>>;
  /** The other-money row without interfund accounts: its total column. */
  otherTotal: number;
  opening: Map<string, number>;
  openingDate: string | null;
  /** The old books' year to date (L28 in the year), by row key: shown for information. */
  beforeColumn: Map<string, number>;
}

function readCash(p: Prepared): CashReading {
  const entriesWithCash = new Set(p.inYear.filter((l) => CASH.has(l.account)).map((l) => l.entry));
  const rows = new Map<string, Map<string, number>>();
  const add = (row: string, fund: string, cents: number) => {
    if (!cents) return;
    const m = rows.get(row) ?? new Map<string, number>();
    m.set(fund, (m.get(fund) ?? 0) + cents);
    rows.set(row, m);
  };
  const opening = new Map<string, number>();
  const beforeColumn = new Map<string, number>();
  let otherTotal = 0;
  let openingDate: string | null = null;
  const chargeAccount = (charge: string | null | undefined) => (charge && p.input.chargeAccounts?.[charge]) || "4000";

  for (const l of p.inYear) {
    if (l.kind === "adjusting" || l.kind === "closing") continue; // never cash (L33 forbids the cash accounts; L37 has no bank line)
    if (l.rule === "L28") {
      // Opening entry: its cash lines open the year; its income and expense to date are the old books' (§6.3).
      openingDate = l.entry_date;
      if (CASH.has(l.account)) opening.set(l.fund, (opening.get(l.fund) ?? 0) + l.amount_cents);
      else if (isRevenue(l.account) && l.account !== "4900") beforeColumn.set(receiptKey(l.account), (beforeColumn.get(receiptKey(l.account)) ?? 0) - l.amount_cents);
      else if (isExpense(l.account)) {
        const k = `x_${classKey(l.account)}`;
        beforeColumn.set(k, (beforeColumn.get(k) ?? 0) + l.amount_cents);
      }
      continue;
    }
    if (!CASH_INCOME_RULES.has(l.rule) && !entriesWithCash.has(l.entry)) continue; // accrual only: moves no cash
    if (CASH.has(l.account)) continue;
    const a = l.account;
    if (a === "1100") add(receiptKey(chargeAccount(l.charge)), l.fund, -l.amount_cents);
    else if (a === "2100") add(receiptKey(chargeAccount(l.charge)), l.fund, -l.amount_cents);
    else if (isRevenue(a) && a !== "4900") add(receiptKey(a), l.fund, -l.amount_cents);
    else if (isExpense(a)) add(`x_${classKey(a)}`, l.fund, l.amount_cents);
    else if (a === "3100") add("transfers", l.fund, -l.amount_cents);
    else if (a === "3200") add("surplus", l.fund, l.amount_cents);
    else if (a === "2300") add(l.rule === "L39" ? "loan_repaid" : "loan_received", l.fund, l.rule === "L39" ? l.amount_cents : -l.amount_cents);
    else {
      // 2110, 1150, 1200, 1210, 2200, 2210 and the cash side of L29 (its 3000 line).
      add("other", l.fund, -l.amount_cents);
      if (!INTERFUND.has(a)) otherTotal -= l.amount_cents;
    }
  }
  return { rows, otherTotal, opening, openingDate, beforeColumn };
}

function classKey(account: string): string {
  const cc = isAccountCode(account) ? accountOf(account).cashClass : null;
  return CASH_CLASSES.find((c) => c.cashClass === cc)?.key ?? "other";
}

export function cashReceiptsStatement(input: StatementsInput): Statement {
  return cashReceiptsFrom(prepare(input));
}

function cashReceiptsFrom(p: Prepared): Statement {
  const r = readCash(p);
  const hasBefore = [...r.beforeColumn.values()].some((v) => v !== 0);
  const columns = fundColumns(p);
  if (hasBefore) columns.push({ id: "before", label: "Before HOA Connect" });
  const cashAt = (lines: StatementLineIn[]) => byFund(lines, accounts("1000", "1050", "1060"));
  const get = (k: string) => r.rows.get(k) ?? new Map<string, number>();
  const withBefore = (row: StatementRow) => (hasBefore ? { ...row, cells: { ...row.cells, before: r.beforeColumn.get(row.key) ?? 0 } } : row);

  const rows: StatementRow[] = [fundRow(p, "cash_start", "Cash at the start of the year", cashAt(p.before), { strong: true, effect: 0 })];
  if (r.opening.size || r.openingDate) rows.push(fundRow(p, "opening", "Opening entry", r.opening, { effect: 1 }));

  const receipts = [
    withBefore(fundRow(p, "r_assessments", "Receipts — assessments", get("r_assessments"), { effect: 1 })),
    withBefore(fundRow(p, "r_special", "Receipts — special assessments", get("r_special"), { effect: 1 })),
    withBefore(fundRow(p, "r_fees", "Receipts — late fees, interest, fines, collection costs and processing fees", get("r_fees"), { effect: 1 })),
    withBefore(fundRow(p, "r_interest", "Receipts — interest earned", get("r_interest"), { effect: 1 })),
    withBefore(fundRow(p, "r_other", "Receipts — other", get("r_other"), { effect: 1 })),
  ];
  rows.push(...receipts, { ...sumRows("receipts_total", "Total receipts", receipts, columns), effect: 0 });

  const spent = CASH_CLASSES.map((c) => withBefore(fundRow(p, `x_${c.key}`, `Expenditures — ${c.label.toLowerCase()}`, get(`x_${c.key}`), { effect: -1 })));
  rows.push(...spent, { ...sumRows("expenditures_total", "Total expenditures", spent, columns), effect: 0 });

  // Neither a receipt nor an expenditure, and shown only when there was a loan.
  if (r.rows.has("loan_received") || r.rows.has("loan_repaid"))
    rows.push(fundRow(p, "loan_received", "Loan money received", get("loan_received"), { effect: 1 }), fundRow(p, "loan_repaid", "Loan principal repaid", get("loan_repaid"), { effect: -1 }));
  rows.push(
    fundRow(p, "transfers", "Transfers between funds (in, out negative)", get("transfers"), { effect: 1 }),
    fundRow(p, "surplus", "Surplus returned to owners", get("surplus"), { effect: -1 }),
    fundRow(p, "other", "Other money in and out", get("other"), { effect: 1, total: r.otherTotal }),
    fundRow(p, "cash_end", "Cash at the end of the year", cashAt(p.atEnd), { strong: true, effect: 0 }),
  );
  const notes = ["Cash is money the association holds, including money on its way to the bank."];
  if (r.openingDate) notes.push(`This report covers the year from the books start date, ${r.openingDate}.`);
  if (hasBefore) notes.push("Before HOA Connect: the old books' figures for the year to the start date, for information; they are not in the totals.");
  return { id: "cash_receipts", title: "Report of cash receipts and expenditures", mark: RECORDS_MARK, columns, rows, notes };
}

// ---------------------------------------------------------------------------
// §6.4 Balance sheet by fund

export function balanceSheetStatement(input: StatementsInput): Statement {
  return balanceSheetFrom(prepare(input));
}

function balanceSheetFrom(p: Prepared): Statement {
  const columns = fundColumns(p);
  const end = p.atEnd;
  const bal = (...codes: string[]) => byFund(end, accounts(...codes));
  const credit = (...codes: string[]) => byFund(end, negate(accounts(...codes)));

  const banks = [...new Set(end.filter((l) => l.account === "1000").map((l) => l.bank_account ?? ""))].sort((a, b) =>
    (p.input.bankAccounts?.[a] ?? a).localeCompare(p.input.bankAccounts?.[b] ?? b),
  );
  const assets: StatementRow[] = banks.map((b) =>
    fundRow(p, `cash:${b || "none"}`, b && p.input.bankAccounts?.[b] ? `Cash in bank — ${p.input.bankAccounts[b]}` : "Cash in bank", byFund(end, (l) => (l.account === "1000" && (l.bank_account ?? "") === b ? l.amount_cents : undefined))),
  );
  if (!assets.length) assets.push(fundRow(p, "cash:none", "Cash in bank", new Map()));
  assets.push(
    fundRow(p, "on_the_way", "Payments on the way to the bank", bal("1050", "1060")),
    fundRow(p, "disputed", "Disputed payments", bal("1150")),
    fundRow(p, "receivable", "Owners' receivable, net", bal("1100", "1190")),
    fundRow(p, "prepaid", p.label("1300", "Prepaid expenses"), bal("1300")),
    fundRow(p, "due_from", "Due from other funds", bal("1200"), { total: null }),
    fundRow(p, "loans_to", "Loans to other funds", bal("1210"), { total: null }),
  );
  const liabilities: StatementRow[] = [
    fundRow(p, "payable", "Accounts payable and accrued expenses", credit("2000", "2010")),
    fundRow(p, "paid_ahead", "Assessments paid ahead", credit("2100")),
    fundRow(p, "unidentified", "Unidentified money", credit("2110")),
    fundRow(p, "due_to", "Due to other funds", credit("2200"), { total: null }),
    fundRow(p, "loans_from", "Loans from other funds", credit("2210"), { total: null }),
    fundRow(p, "loans_payable", "Loans payable", credit("2300")),
    fundRow(p, "received_in_advance", "Reserve assessments received in advance", credit("2400")),
  ];
  const totalAssets = sumRows("total_assets", "Total assets", assets, columns);
  const totalLiabilities = sumRows("total_liabilities", "Total liabilities", liabilities, columns);
  const fundBalance = fundRow(p, "fund_balance", "Fund balance", byFund(end, (l) => (isFundBalance(l.account) ? -l.amount_cents : undefined)), { strong: true });
  return {
    id: "balance_sheet",
    title: "Balance sheet by fund",
    mark: RECORDS_MARK,
    columns,
    rows: [...assets, totalAssets, ...liabilities, totalLiabilities, fundBalance, sumRows("total_liabilities_and_fund_balance", "Total liabilities and fund balance", [totalLiabilities, fundBalance], columns)],
    notes: [
      `At ${p.input.year.end}, before closing. In the total column, amounts due to and from other funds, and loans between them, net to zero and are left out.`,
      ...p.funds
        .filter((f) => (fundBalance.cells[f.id] as number) < 0 && (credit("2300").get(f.id) ?? 0) > 0)
        .map((f) => `${f.name} has a negative fund balance and still owes a bank loan. Money borrowed and spent lowers a fund balance until the loan is repaid.`),
    ],
  };
}

// ---------------------------------------------------------------------------
// §6.5 Revenues and expenses by fund

/** Budget income groups (core/shared/finance/categories.ts) → the revenue line they budget. */
const BUDGET_INCOME_ROW: Readonly<Record<string, string>> = { dues: "rev_4000", assessments: "rev_4010", fees: "rev_fees", other: "rev_4300" };

export function revenuesExpensesStatement(input: StatementsInput): Statement {
  return revenuesExpensesFrom(prepare(input));
}

function revenuesExpensesFrom(p: Prepared): Statement {
  const y = p.inYear;
  const credit = (...codes: string[]) => byFund(y, negate(accounts(...codes)));
  const budgeted = p.funds.filter((f) => (p.input.budgets?.[f.id]?.length ?? 0) > 0);
  const columns: StatementColumn[] = [];
  for (const f of p.funds) {
    columns.push({ id: f.id, label: f.name });
    if (budgeted.includes(f)) columns.push({ id: `${f.id}:budget`, label: `${f.name} budget` }, { id: `${f.id}:over`, label: `${f.name} over (under) budget` });
  }
  columns.push({ id: TOTAL, label: "Total" });

  const revenues = [
    fundRow(p, "rev_4000", p.label("4000", "Regular assessments"), credit("4000")),
    fundRow(p, "rev_4010", p.label("4010", "Special assessments"), credit("4010")),
    fundRow(p, "rev_fees", "Late fees, interest, fines and collection costs", credit("4100", "4110", "4120", "4130")),
    fundRow(p, "rev_4150", p.label("4150", "Processing fees paid by owners"), credit("4150")),
    fundRow(p, "rev_4200", p.label("4200", "Interest earned"), credit("4200")),
    fundRow(p, "rev_4300", p.label("4300", "Other income"), credit("4300")),
    fundRow(p, "rev_4900", "Less waivers and write-offs", credit("4900")),
  ];
  const expenses = EXPENSE_CODES.map((c) => fundRow(p, `exp_${c}`, p.label(c), byFund(y, accounts(c))));

  // Budget columns: each line mapped to its row, then over (under) = actual less budget.
  for (const f of budgeted) {
    const amounts = new Map<string, number>();
    for (const b of p.input.budgets![f.id]!) {
      const key = b.kind === "income" ? BUDGET_INCOME_ROW[b.category] : `exp_${expenseAccountFor(b.category)}`;
      if (key) amounts.set(key, (amounts.get(key) ?? 0) + b.amount_cents);
    }
    for (const row of [...revenues, ...expenses]) {
      row.cells[`${f.id}:budget`] = amounts.get(row.key) ?? 0;
      row.cells[`${f.id}:over`] = (row.cells[f.id] as number) - (amounts.get(row.key) ?? 0);
    }
  }
  const totalRevenues = sumRows("total_revenues", "Total revenues", revenues, columns);
  const totalExpenses = sumRows("total_expenses", "Total expenses", expenses, columns);
  const excess = sumRows("excess", "Excess (deficit) of revenues over expenses", [totalRevenues, totalExpenses], columns, [1, -1]);
  return {
    id: "revenues_expenses",
    title: "Revenues and expenses by fund",
    mark: RECORDS_MARK,
    columns,
    rows: [...revenues, totalRevenues, ...expenses, totalExpenses, excess],
    notes: budgeted.length ? ["Budget: the adopted budget of the fiscal year, by fund."] : [],
  };
}

// ---------------------------------------------------------------------------
// §6.6 Changes in fund balances, by fund

export function changesInFundBalancesStatement(input: StatementsInput): Statement {
  return changesFrom(prepare(input));
}

function changesFrom(p: Prepared): Statement {
  const columns = fundColumns(p);
  const y = p.inYear;
  const fundBalanceBefore = byFund(p.before, (l) => (isFundBalance(l.account) ? -l.amount_cents : undefined));
  // First year: the opening entry's 3000 (L28) is the start.
  for (const [fund, v] of byFund(y, (l) => (l.rule === "L28" && l.account === "3000" ? -l.amount_cents : undefined))) fundBalanceBefore.set(fund, (fundBalanceBefore.get(fund) ?? 0) + v);
  const rows = [
    fundRow(p, "start", "Fund balance at the start of the year", fundBalanceBefore),
    fundRow(p, "prior_period", "Prior-period adjustments", byFund(y, (l) => (l.rule === "L29" && l.account === "3000" ? -l.amount_cents : undefined))),
    fundRow(p, "excess", "Excess (deficit) of revenues over expenses", byFund(y, (l) => (isRevenue(l.account) || isExpense(l.account) ? -l.amount_cents : undefined))),
    fundRow(p, "transfers", "Transfers between funds (in, out negative)", byFund(y, negate(accounts("3100")))),
    fundRow(p, "surplus", "Surplus returned to owners", byFund(y, negate(accounts("3200")))),
  ];
  return {
    id: "changes_in_fund_balances",
    title: "Changes in fund balances",
    mark: RECORDS_MARK,
    columns,
    rows: [...rows, sumRows("end", "Fund balance at the end of the year", rows, columns)],
    notes: [],
  };
}

// ---------------------------------------------------------------------------
// §6.7 Statement of cash flows (indirect method, total column)

export function cashFlowsStatement(input: StatementsInput): Statement {
  return cashFlowsFrom(prepare(input));
}

function cashFlowsFrom(p: Prepared): Statement {
  const y = p.inYear;
  const columns: StatementColumn[] = [{ id: TOTAL, label: "Total" }];
  const sum = (lines: readonly StatementLineIn[], pick: (l: StatementLineIn) => number | undefined) => lines.reduce((s, l) => s + (pick(l) ?? 0), 0);
  const mvt = (...codes: string[]) => -sum(y, accounts(...codes));
  const one = (key: string, label: string, cents: number, strong = false): StatementRow => ({ key, label, cells: { [TOTAL]: cents }, ...(strong ? { strong } : {}) });
  const operating = [
    one("excess", "Excess (deficit) of revenues over expenses", sum(y, (l) => (isRevenue(l.account) || isExpense(l.account) ? -l.amount_cents : undefined))),
    one("receivable", "Change in owners' receivable, net", mvt("1100", "1190")),
    one("on_the_way", "Change in money on the way and disputed", mvt("1050", "1060", "1150")),
    one("prepaid", "Change in prepaid expenses", mvt("1300")),
    one("payables", "Change in payables, accrued, paid ahead, unidentified, received in advance", mvt("2000", "2010", "2100", "2110", "2400")),
  ];
  const opening = -sum(y, (l) => (l.rule === "L28" && l.account === "3000" ? l.amount_cents : undefined));
  const financing = [
    one("loans", "Loans payable received (repaid)", mvt("2300")),
    one("surplus", "Surplus returned to owners", mvt("3200")),
    one("prior_period", "Prior-period adjustments", -sum(y, (l) => (l.rule === "L29" && l.account === "3000" ? l.amount_cents : undefined))),
    ...(y.some((l) => l.rule === "L28") ? [one("opening", "Opening balances", opening)] : []),
  ];
  const op = sumRows("operating", "Net cash from operating activities", operating, columns);
  const fin = sumRows("financing", "Net cash from financing activities", financing, columns);
  return {
    id: "cash_flows",
    title: "Statement of cash flows",
    mark: RECORDS_MARK,
    columns,
    rows: [
      ...operating, op, ...financing, fin,
      sumRows("net_change", "Net change in cash", [op, fin], columns),
      one("cash_start", "Cash at the start of the year", sum(p.before, accounts("1000")), true),
      one("cash_end", "Cash at the end of the year", sum(p.atEnd, accounts("1000")), true),
    ],
    notes: ["Cash here is money in the bank. Money between funds nets to zero in the total."],
  };
}

// ---------------------------------------------------------------------------
// §6.8 Reserve schedule, one row per reserve fund

export function reserveScheduleStatement(input: StatementsInput, opts: { noReservesText?: string | null } = {}): Statement {
  return reserveFrom(prepare(input), opts);
}

const RESERVE_MONEY: ReadonlyArray<[string, string]> = [
  ["beginning", "Beginning balance"],
  ["assessments", "Assessments"],
  ["interest", "Interest"],
  ["other", "Other additions"],
  ["transfers_in", "Transfers in"],
  ["spent", "Spent"],
  ["transfers_out", "Transfers out"],
  ["waived", "Waived or written off"],
  ["ending", "Ending balance"],
];

function reserveFrom(p: Prepared, opts: { noReservesText?: string | null }): Statement {
  const changes = changesFrom(p);
  const start = changes.rows.find((r) => r.key === "start")!;
  const end = changes.rows.find((r) => r.key === "end")!;
  const columns: StatementColumn[] = [
    ...RESERVE_MONEY.map(([id, label]) => ({ id, label })),
    { id: "annual_needed", label: "Fully funded annual amount" },
    { id: "method", label: "How estimated", text: true },
    { id: "estimated_on", label: "When", text: true },
    { id: "interest_policy", label: "Interest allocation", text: true },
    { id: "waived_flag", label: "Waived", text: true },
    { id: "straight_line", label: "Straight-line estimate" },
    { id: "sirs", label: "SIRS", text: true },
    { id: "study", label: "Reserve study", text: true },
  ];
  const notes: string[] = [];
  const rows: StatementRow[] = [];
  for (const f of p.funds.filter((x) => x.kind === "reserve")) {
    const y = p.inYear.filter((l) => l.fund === f.id);
    const sum = (pick: (l: StatementLineIn) => number | undefined) => y.reduce((s, l) => s + (pick(l) ?? 0), 0);
    const cells: Record<string, Cell> = {
      beginning: start.cells[f.id] as number,
      assessments: -sum(accounts("4000", "4010")),
      interest: -sum(accounts("4200")),
      other: -sum(accounts("4300")),
      transfers_in: -sum((l) => (l.account === "3100" && l.amount_cents < 0 ? l.amount_cents : undefined)),
      spent: sum((l) => (isExpense(l.account) ? l.amount_cents : undefined)),
      transfers_out: sum((l) => (l.account === "3100" && l.amount_cents > 0 ? l.amount_cents : undefined)),
      waived: sum(accounts("4900")),
      ending: end.cells[f.id] as number,
    };
    const n = p.input.reserveNotes?.[f.id];
    Object.assign(cells, {
      annual_needed: n?.annual_needed_cents ?? null,
      method: n?.method ?? "",
      estimated_on: n?.estimated_on ?? "",
      interest_policy: n?.interest_policy ?? "",
      waived_flag: n?.waived == null ? "" : n.waived ? "Yes" : "No",
      straight_line: n?.straight_line_cents ?? null,
      sirs: f.sirs ? "Yes" : "No",
      study: p.input.reserveStudyDate ?? "",
    });
    const across = (["beginning", "assessments", "interest", "other", "transfers_in"] as const).reduce((s, k) => s + (cells[k] as number), 0) - (cells.spent as number) - (cells.transfers_out as number) - (cells.waived as number);
    if (across !== cells.ending) notes.push(`${f.name}: other lines in the fund (fees, surplus returned or prior-period adjustments) make its ending differ from the sum across.`);
    rows.push({ key: f.id, label: f.name, cells });
  }
  if (!rows.length && opts.noReservesText) notes.unshift(opts.noReservesText);
  return { id: "reserve_schedule", title: "Reserve schedule", mark: RECORDS_MARK, columns, rows, notes };
}

// ---------------------------------------------------------------------------
// §6.9 Special assessments, one row per special assessment fund

export function specialAssessmentsStatement(input: StatementsInput): Statement {
  return specialFrom(prepare(input));
}

function disposalText(f: StatementFund): string {
  const c = f.close_out;
  if (!c?.kind) return "";
  const how = c.kind === "return" ? "Returned to owners" : c.kind === "credit" ? "Credited to owners" : c.kind;
  return c.decided_on ? `${how}, ${c.decided_on}` : how;
}

function specialFrom(p: Prepared): Statement {
  const cash = readCash(p);
  const end = changesFrom(p).rows.find((r) => r.key === "end")!;
  const columns: StatementColumn[] = [
    { id: "purpose", label: "Purpose", text: true },
    { id: "notice", label: "Notice date", text: true },
    { id: "assessed", label: "Assessed" },
    { id: "collected", label: "Collected" },
    { id: "spent", label: "Spent" },
    { id: "moved", label: "Moved to other funds" },
    { id: "returned", label: "Returned or credited to owners" },
    { id: "left", label: "Left at year end" },
    { id: "disposal", label: "Disposal", text: true },
  ];
  const rows = p.funds
    .filter((f) => f.kind === "special_assessment")
    .map((f): StatementRow => {
      const y = p.inYear.filter((l) => l.fund === f.id);
      const sum = (pick: (l: StatementLineIn) => number | undefined) => y.reduce((s, l) => s + (pick(l) ?? 0), 0);
      return {
        key: f.id,
        label: f.name,
        cells: {
          purpose: f.purpose ?? "",
          notice: f.assessment_notice?.sent_on ?? "",
          assessed: -sum(accounts("4010")),
          collected: cash.rows.get("r_special")?.get(f.id) ?? 0,
          spent: sum((l) => (isExpense(l.account) ? l.amount_cents : undefined)),
          moved: sum(accounts("3100")),
          returned: sum(accounts("3200")),
          left: end.cells[f.id] as number,
          disposal: disposalText(f),
        },
      };
    });
  return { id: "special_assessments", title: "Special assessments", mark: RECORDS_MARK, columns, rows, notes: [] };
}

// ---------------------------------------------------------------------------

/** The statements asked for, in the order asked. */
export function buildStatements(input: StatementsInput, ids: readonly StatementId[], opts: { noReservesText?: string | null } = {}): Statement[] {
  const p = prepare(input);
  return ids.map((id) => {
    switch (id) {
      case "cash_receipts":
        return cashReceiptsFrom(p);
      case "balance_sheet":
        return balanceSheetFrom(p);
      case "revenues_expenses":
        return revenuesExpensesFrom(p);
      case "changes_in_fund_balances":
        return changesFrom(p);
      case "cash_flows":
        return cashFlowsFrom(p);
      case "reserve_schedule":
        return reserveFrom(p, opts);
      case "special_assessments":
        return specialFrom(p);
    }
  });
}
