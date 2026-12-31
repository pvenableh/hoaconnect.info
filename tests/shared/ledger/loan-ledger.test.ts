/**
 * Bank loans in the fund ledger and in fund balances (docs/plan-loan-tracking.md
 * §5.5, LN.8): a worked example per rule, zero in every fund, and the same money
 * read three ways (fund balances, the ledger, the cash report). Made-up figures.
 */
import { describe, expect, it } from "vitest";
import { dueBetweenFunds } from "#core/shared/bank/holdings";
import { fundBalances } from "#core/shared/funds/balances";
import { applyLockedMonths, type DraftEntry } from "#core/shared/ledger/books/draft";
import { lineSignature, planPosting, planRebuild, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import type { LoanRows, SrcLoan } from "#core/shared/ledger/books/derive-loans";
import { deriveAll, type MoreRows } from "#core/shared/ledger/books/derive-more";
import { checkLedger } from "#core/shared/ledger/books/ledger-check";
import { balanceSheetStatement, cashFlowsStatement, cashReceiptsStatement, revenuesExpensesStatement } from "#core/shared/ledger/statements/build";
import { cellCents, rowOf, type StatementsInput } from "#core/shared/ledger/statements/common";
import { loanMoneyRows, type SrcLoanEntry } from "#core/shared/loans/money";

const START = "2026-01-01";
const TODAY = "2026-12-31";
const funds = [
  { id: "OP", name: "Operating", kind: "operating" as const, opening_balance: 10000, opening_balance_date: START },
  { id: "SA", name: "Roof", kind: "special_assessment" as const, opening_balance: 40000, opening_balance_date: START },
];
const banks = [{ id: "OPB", fund: "OP" }, { id: "SAB", fund: "SA" }];
const roof: SrcLoan = { id: "L1", fund: "SA", date_created: "2025-12-01T00:00:00Z" };
const entry = (id: string, kind: string, date: string, over: Partial<SrcLoanEntry> = {}, loan: SrcLoan = roof): SrcLoanEntry => ({ id, kind, date, loan, bank_account: "SAB", ...over });

interface World {
  loans?: SrcLoan[];
  entries?: SrcLoanEntry[];
  lines?: LoanRows["lines"];
  expenses?: DeriveInput["expenses"];
  openedAt?: string;
}
function world(w: World = {}) {
  const input: DeriveInput = { operatingFund: "OP", today: TODAY, mode: "test", bankAccounts: banks, charges: [], transactions: [], allocations: [], expenses: w.expenses ?? [], transfers: [], deposits: [] };
  const loans: LoanRows = { booksStartDate: START, loans: w.loans ?? [roof], entries: w.entries ?? [], lines: w.lines };
  const more: MoreRows = {
    loans,
    opening: {
      timezone: "America/New_York",
      booksStartDate: START,
      openedAt: w.openedAt ?? "2026-01-02T15:00:00Z",
      opening: { id: "BO", state: "open", statement_lines: [{ label: "OPB", bankAccountId: "OPB", endingCents: 1000000, unclearedCents: 0, inTransitCents: 0 }, { label: "SAB", bankAccountId: "SAB", endingCents: 4000000, unclearedCents: 0, inTransitCents: 0 }], fund_lines: [{ fundId: "OP", cents: 1000000 }, { fundId: "SA", cents: 4000000 }] },
      funds,
    },
  };
  const derived = deriveAll(input, more);
  const money = loanMoneyRows(loans.entries, START);
  return { input, loans, derived, money };
}
const store = (drafts: readonly DraftEntry[], had: StoredEntry[] = []): StoredEntry[] => {
  const ids = new Map(had.map((s) => [s.source_key, s.id]));
  return [
    ...had,
    ...drafts.map((d, i) => {
      const id = `s${had.length + i}`;
      ids.set(d.source_key, id);
      return { id, source_key: d.source_key, kind: d.kind, period: d.period, entry_date: d.entry_date, reverses: d.reverses_key ? ids.get(d.reverses_key)! : null, lines: d.lines };
    }),
  ];
};
const linesOf = (d: { entries: DraftEntry[] }, rule: string) =>
  d.entries.filter((e) => e.rule === rule).flatMap((e) => e.lines.map((l) => [l.fund, l.account, l.amount_cents, l.counter_fund ?? l.bank_account ?? l.loan ?? null]));
const zeroInEveryFund = (entries: readonly DraftEntry[]) => {
  for (const e of entries) for (const f of new Set(e.lines.map((l) => l.fund))) expect([e.source_key, f, e.lines.filter((l) => l.fund === f).reduce((s, l) => s + l.amount_cents, 0)]).toEqual([e.source_key, f, 0]);
};
const balances = (w: ReturnType<typeof world>) =>
  Object.fromEntries(fundBalances({ funds, allocations: [], expenses: w.input.expenses as never, transfers: [], coveredFees: [], loans: w.money }).map((b) => [b.fundId, b.balance]));
const due = (w: ReturnType<typeof world>) => dueBetweenFunds({ operatingFundId: "OP", accounts: banks, allocations: [], expenses: w.input.expenses as never, transfers: [], loans: w.money });
const check = (w: ReturnType<typeof world>, stored = store(w.derived.entries)) =>
  checkLedger({ derived: w.derived, stored, today: TODAY, operatingFund: "OP", opening: true, charges: [], allocations: [], funds, expenses: w.input.expenses as never, transfers: [], loans: w.money, loanRows: w.loans });
const failing = (r: ReturnType<typeof check>) => r.filter((x) => !x.ok).flatMap((x) => x.failures.map((f) => `${x.rule} ${f.message}`));
const statementsOf = (entries: readonly DraftEntry[], year = { start: START, end: TODAY }): StatementsInput => ({
  year,
  funds,
  lines: entries.flatMap((e) => e.lines.map((l) => ({ ...l, entry: e.source_key, rule: e.rule, kind: e.kind, entry_date: e.entry_date }))),
});
const bankCash = (entries: readonly DraftEntry[], bank: string) => entries.flatMap((e) => e.lines).reduce((s, l) => (l.bank_account === bank ? s + l.amount_cents : s), 0) / 100;

/** The plan's example, in the community's books: two draws, one payment with interest, one paydown, a fee added. */
const year = (account = "SAB") =>
  world({
    entries: [
      entry("d1", "draw", "2026-03-03", { principal: "400000.00", bank_account: account }),
      entry("d2", "draw", "2026-06-10", { principal: 150000, direct_expense: "x-roofer", bank_account: null }),
      entry("p1", "payment", "2026-08-01", { principal: 3265.97, interest: 2979.17, interest_expense: "x-int", bank_account: account }),
      entry("e1", "early_paydown", "2026-09-15", { principal: 100000, bank_account: account }),
      entry("a1", "added", "2026-10-01", { fee: 2500, fee_expense: "x-fee", bank_account: null }),
      entry("s1", "statement", "2026-10-31", {}),
    ],
    expenses: [
      { id: "x-roofer", status: "paid", category: "reserve_projects", fund: "SA", amount: 150000, paid_date: "2026-06-10" },
      { id: "x-int", status: "paid", category: "loan_interest", fund: "SA", amount: 2979.17, paid_date: "2026-08-01", paid_at_bank: account },
      { id: "x-fee", status: "paid", category: "bank_fees", fund: "SA", amount: 2500, paid_date: "2026-10-01" },
    ],
  });
const OWED = 400000 + 150000 - 3265.97 - 100000 + 2500;

describe("posting rules", () => {
  it("L38: a draw is cash and debt, never income", () => {
    const { derived } = world({ entries: [entry("d1", "draw", "2026-03-03", { principal: 400000 })] });
    expect(linesOf(derived, "L38")).toEqual([["SA", "1000", 40000000, "SAB"], ["SA", "2300", -40000000, "L1"]]);
    expect(derived.gaps).toEqual([]);
    zeroInEveryFund(derived.entries);
  });

  it("L38: a draw into another fund's account goes through due to and due from", () => {
    const { derived } = world({ entries: [entry("d1", "draw", "2026-03-03", { principal: 400000, bank_account: "OPB" })] });
    expect(linesOf(derived, "L38")).toEqual([["OP", "1000", 40000000, "OPB"], ["SA", "2300", -40000000, "L1"], ["SA", "1200", 40000000, "OP"], ["OP", "2200", -40000000, "SA"]]);
    zeroInEveryFund(derived.entries);
  });

  it("L38: a draw paid straight to a contractor posts the spending in place of its L18", () => {
    const w = year();
    expect(linesOf(w.derived, "L38").slice(2)).toEqual([["SA", "5090", 15000000, null], ["SA", "2300", -15000000, "L1"]]);
    expect(w.derived.entries.filter((e) => e.rule === "L18").map((e) => e.source_id)).toEqual(["x-int"]);
  });

  it("L39: principal lowers the debt; its interest is an ordinary expense", () => {
    const { derived } = year();
    expect(linesOf(derived, "L39").slice(0, 2)).toEqual([["SA", "1000", -326597, "SAB"], ["SA", "2300", 326597, "L1"]]);
    expect(linesOf(derived, "L18")).toEqual([["SA", "5120", 297917, null], ["SA", "1000", -297917, "SAB"]]);
  });

  it("L40: a fee or interest the lender adds is spending with no cash", () => {
    const { derived } = world({ entries: [entry("a1", "added", "2026-10-01", { fee: 2500, interest: 10.5, bank_account: null })] });
    expect(linesOf(derived, "L40")).toEqual([["SA", "5120", 1050, null], ["SA", "5080", 250000, null], ["SA", "2300", -251050, "L1"]]);
    zeroInEveryFund(derived.entries);
  });

  it("an interest-only payment moves no debt", () => {
    expect(world({ entries: [entry("p", "payment", "2026-04-01", { principal: 0, interest: 2333.33 })] }).derived.entries.map((e) => e.rule)).toEqual(["L28"]);
  });

  it("uses the bank row's account when the entry names none, and lists what it cannot post", () => {
    const row = entry("d1", "draw", "2026-03-03", { principal: 100, bank_account: null, bank_row: { id: "b", account: "OPB" } });
    expect(linesOf(world({ entries: [row] }).derived, "L38")[0]).toEqual(["OP", "1000", 10000, "OPB"]);
    const bad = world({
      entries: [
        entry("n1", "draw", "2026-03-03", { principal: 100, bank_account: null }),
        entry("n2", "added", "2026-03-04", { principal: 5 }),
        entry("n3", "draw", "2026-03-05", { principal: 100, direct_expense: "x" }),
      ],
      expenses: [{ id: "x", status: "paid", category: "other", fund: "SA", amount: 90, paid_date: "2026-03-05" }],
    });
    expect(bad.derived.gaps.map((g) => [g.rule, g.source])).toEqual([["L38", "hoa_loan_entries/n1"], ["L40", "hoa_loan_entries/n2"], ["L38", "hoa_loan_entries/n3"]]);
  });
});

describe("the opening entry", () => {
  const owing: SrcLoan = { ...roof, opening_owed: 550000, opening_owed_on: "2025-12-31" };

  it("L28 carries what was owed; cash is unchanged and the fund opens below zero", () => {
    const w = world({ loans: [owing] });
    expect(linesOf(w.derived, "L28").filter((l) => l[0] === "SA")).toEqual([["SA", "1000", 4000000, "SAB"], ["SA", "2300", -55000000, "L1"], ["SA", "3000", 51000000, null]]);
    zeroInEveryFund(w.derived.entries);
    expect(failing(check(w))).toEqual([]);
  });

  it("counts past bank lines and entries before the start, once", () => {
    const w = world({
      lines: [
        { loan: "L1", kind: "loan_draw", amount: 400000, date: "2025-03-03", confirmed: true },
        { loan: "L1", kind: "loan_principal", amount: "-3265.97", date: "2025-08-01", confirmed: true },
        { loan: "L1", kind: "loan_draw", amount: 9, date: "2025-08-02", confirmed: false },
      ],
      entries: [entry("d0", "draw", "2025-06-10", { principal: 150000 }), entry("p1", "payment", START, { principal: 1000 })],
    });
    expect(linesOf(w.derived, "L28").find((l) => l[1] === "2300")).toEqual(["SA", "2300", -54673403, "L1"]);
    expect(linesOf(w.derived, "L39")[1]).toEqual(["SA", "2300", 100000, "L1"]);
    expect(balances(w).SA).toBe(39000);
    expect(failing(check(w))).toEqual([]);
  });

  it("a balance typed for the start day itself opens the books; a later one is a gap", () => {
    expect(linesOf(world({ loans: [{ ...owing, opening_owed_on: START }] }).derived, "L28").some((l) => l[1] === "2300")).toBe(true);
    const later = world({ loans: [{ ...owing, opening_owed_on: "2026-05-01" }] });
    expect(later.derived.gaps).toEqual([expect.objectContaining({ source: "hoa_loans/L1" })]);
    expect(failing(check(later))).toEqual([expect.stringContaining("R-L11")]);
  });

  it("a loan recorded after the books opened corrects the opening: Dr 3000, Cr 2300, moved out of signed-off months", () => {
    const before = world({ loans: [] });
    const stored = store(before.derived.entries);
    const w = world({ loans: [{ ...owing, date_created: "2026-05-10T12:00:00Z" }] });
    const post = (locked: string[]) => planPosting(w.derived.entries, stored, { today: TODAY, reverseMissing: true, place: (e) => applyLockedMonths(e, new Set(locked)) }).write;
    const open = post([]);
    expect(open.map((e) => [e.rule, e.kind, e.entry_date, e.lines.map((l) => [l.account, l.amount_cents])])).toEqual([["L29", "opening", START, [["3000", 55000000], ["2300", -55000000]]]]);
    expect(post(["2026-01", "2026-02"]).map((e) => [e.entry_date, e.corrects_period])).toEqual([["2026-03-01", "2026-01"]]);
    expect(failing(check(w, store(open, stored)))).toEqual([]);

    // What was owed is corrected: the start day still says the right thing, and the books still check.
    const fixed = world({ loans: [{ ...owing, opening_owed: 549000, date_created: "2026-05-10T12:00:00Z" }] });
    const had = store(open, stored);
    const again = planPosting(fixed.derived.entries, had, { today: TODAY, reverseMissing: true }).write;
    expect(again.map((e) => [e.kind, e.entry_date])).toEqual([["reversal", START], ["opening", START]]);
    expect(failing(check(fixed, store(again, had)))).toEqual([]);
  });

  it("a loan in the opening that changes does not double the opening's cash (R-L7)", () => {
    const had = store(world({ loans: [owing] }).derived.entries);
    const w = world({ loans: [{ ...owing, opening_owed: 500000 }] });
    expect(failing(check(w, store(planPosting(w.derived.entries, had, { today: TODAY }).write, had)))).toEqual([]);
  });
});

describe("the same money, read each way", () => {
  it("fund balances equal the bank after a draw, a payment and a paydown", () => {
    const w = year();
    expect(balances(w)).toEqual({ OP: 10000, SA: 333754.86 });
    expect(balances(w).SA).toBe(bankCash(w.derived.entries, "SAB"));
    expect(due(w)).toEqual([]);
    expect(failing(check(w))).toEqual([]);
  });

  it("and across funds: the holder of the account owes the loan's fund", () => {
    const w = year("OPB");
    const held = 400000 - 3265.97 - 2979.17 - 100000;
    expect(due(w)).toEqual([{ from: "OP", to: "SA", amountCents: Math.round(held * 100) }]);
    expect(balances(w).OP + held).toBeCloseTo(bankCash(w.derived.entries, "OPB"), 2);
    expect(balances(w).SA - held).toBeCloseTo(bankCash(w.derived.entries, "SAB"), 2);
    zeroInEveryFund(w.derived.entries);
    expect(failing(check(w))).toEqual([]);
  });

  it("reads interest paid with a loan entry from the entry's account when the expense names none", () => {
    const entries = [entry("p", "payment", "2026-04-01", { principal: 0, interest: 50, interest_expense: "x" })];
    const w = world({ entries, expenses: [{ id: "x", status: "paid", category: "loan_interest", fund: "SA", amount: 50, paid_date: "2026-04-01" }] });
    expect(due(w)).toEqual([]);
  });

  it("a voided entry, a statement and money before the start count for nothing", () => {
    expect(loanMoneyRows([entry("v", "draw", "2026-03-03", { principal: 5, voided_at: "2026-03-04" }), entry("s", "statement", "2026-03-03"), entry("b", "draw", "2025-03-03", { principal: 5 }), entry("r", "draw", "2026-03-03", { principal: 5, loan: { id: "L9", status: "removed" } })], START)).toEqual([]);
  });

  it("the cash report ties to cash, with loan money on its own lines", () => {
    for (const w of [year(), year("OPB")]) {
      const input = statementsOf(w.derived.entries);
      const s = cashReceiptsStatement(input);
      for (const c of ["OP", "SA", "total"]) {
        const start = cellCents(rowOf(s, "cash_start"), c);
        expect(start + s.rows.reduce((t, r) => t + (r.effect ?? 0) * cellCents(r, c), 0)).toBe(cellCents(rowOf(s, "cash_end"), c));
      }
      expect(cellCents(rowOf(s, "loan_received"), "SA")).toBe(40000000);
      expect(cellCents(rowOf(s, "loan_repaid"), "SA")).toBe(10326597);
      expect(cellCents(rowOf(s, "receipts_total"), "total")).toBe(0);
      expect(cellCents(rowOf(s, "expenditures_total"), "total")).toBe(297917);
      expect(cellCents(rowOf(revenuesExpensesStatement(input), "exp_5120"), "SA")).toBe(297917);
      const flows = cashFlowsStatement(input);
      expect(cellCents(rowOf(flows, "cash_start"), "total") + cellCents(rowOf(flows, "net_change"), "total")).toBe(cellCents(rowOf(flows, "cash_end"), "total"));
      const sheet = balanceSheetStatement(input);
      expect(cellCents(rowOf(sheet, "loans_payable"), "SA")).toBe(Math.round(OWED * 100));
      expect(cellCents(rowOf(sheet, "total_assets"), "SA")).toBe(cellCents(rowOf(sheet, "total_liabilities_and_fund_balance"), "SA"));
      expect(sheet.notes.join(" ")).toContain("Roof has a negative fund balance and still owes a bank loan");
    }
  });

  it("a voided draw comes off the same cash line", () => {
    const had = store(year().derived.entries);
    const w = year();
    const gone = planPosting(w.derived.entries.filter((e) => e.source_id !== "d1"), had, { today: "2026-11-01", reverseMissing: true }).write;
    const s = cashReceiptsStatement(statementsOf([...w.derived.entries, ...gone]));
    expect(cellCents(rowOf(s, "loan_received"), "SA")).toBe(0);
    expect(cellCents(rowOf(s, "other"), "SA")).toBe(0);
  });
});

describe("rebuild and checks", () => {
  it("rebuilding twice gives the same ledger", () => {
    const w = year("OPB");
    const first = planRebuild(w.derived.entries, [], new Set());
    expect(first.write).toHaveLength(w.derived.entries.length);
    expect(planRebuild(w.derived.entries, store(first.write), new Set())).toEqual({ remove: [], write: [], refused: [] });
  });

  it("a community with no loan rebuilds to the same lines, and its cash report has no loan line", () => {
    const w = world({ loans: [], expenses: [{ id: "e", status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-02-02" }] });
    const bare = deriveAll(w.input, { opening: { booksStartDate: START, opening: { id: "BO", state: "open", statement_lines: [{ label: "OPB", bankAccountId: "OPB", endingCents: 1000000, unclearedCents: 0, inTransitCents: 0 }, { label: "SAB", bankAccountId: "SAB", endingCents: 4000000, unclearedCents: 0, inTransitCents: 0 }], fund_lines: [{ fundId: "OP", cents: 1000000 }, { fundId: "SA", cents: 4000000 }] }, funds } });
    expect(w.derived.entries.map((e) => [e.source_key, lineSignature(e.lines)])).toEqual(bare.entries.map((e) => [e.source_key, lineSignature(e.lines)]));
    expect(planRebuild(w.derived.entries, store(bare.entries), new Set())).toEqual({ remove: [], write: [], refused: [] });
    expect(cashReceiptsStatement(statementsOf(w.derived.entries)).rows.some((r) => r.key.startsWith("loan_"))).toBe(false);
  });

  it("R-L11 catches a debt that differs from the loan's record, and lists debt entered by hand apart", () => {
    const w = year();
    const stored = store(w.derived.entries);
    expect(failing(check(w, stored.filter((s) => !s.source_key.includes("e1"))))).toEqual(expect.arrayContaining([expect.stringContaining("R-L11 Loan L1")]));
    const byHand: StoredEntry = { id: "adj", source_key: "L33:money_approvals:x", kind: "adjusting", period: "2026-02", lines: [{ account: "2300", fund: "OP", amount_cents: -700 }, { account: "3000", fund: "OP", amount_cents: 700 }] };
    const r = check(w, [...stored, byHand]).find((x) => x.rule === "R-L11")!;
    expect([r.ok, r.skipped]).toEqual([true, "$7.00 owed by adjusting entries that name no loan"]);
  });
});
