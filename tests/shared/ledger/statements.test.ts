/**
 * Statements by reporting tier (docs/spec-month-close.md §6; package Y.1): every
 * statement foots, ties to the trial balance, and the set comes from rules rows.
 * The rows here are this test's own, not Florida's.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { trialBalance } from "#core/shared/ledger/books/trial-balance";
import { buildStatements, linesOfYear } from "#core/shared/ledger/statements/build";
import { NO_RULES_LINE, RECORDS_MARK, TOTAL, cellCents, rowOf, type Statement, type StatementLineIn, type StatementsInput } from "#core/shared/ledger/statements/common";
import { STATEMENT_SETS, statementSetFor } from "#core/shared/ledger/statements/select";
import { communityKind, ruleInEffect, tierForRevenue, type JurisdictionRuleRow } from "#core/shared/ledger/rules/jurisdiction";
import { statementsDoc } from "#core/shared/ledger/statements/view";

type L = [fund: string, account: string, cents: number, extra?: Partial<StatementLineIn>];
let n = 0;
function entry(rule: string, date: string, lines: L[], kind: StatementLineIn["kind"] = "event"): StatementLineIn[] {
  const id = `e${++n}`;
  return lines.map(([fund, account, amount_cents, extra]) => ({ entry: id, rule, kind, entry_date: date, fund, account, amount_cents, ...extra }));
}
const OPB = { bank_account: "OPB" };
const RSB = { bank_account: "RSB" };
const ch = (charge: string) => ({ charge });

const LINES: StatementLineIn[] = [
  // 2024: the opening entry, a year, its close.
  ...entry("L28", "2024-01-01", [["OP", "1000", 1_500_000, OPB], ["OP", "1100", 150_000, ch("c0")], ["OP", "2100", -20_000], ["OP", "2200", -300_000], ["OP", "3000", -1_330_000], ["RS", "1000", 4_000_000, RSB], ["RS", "3000", -4_000_000], ["SA", "1200", 300_000], ["SA", "3000", -300_000]], "opening"),
  ...entry("L1", "2024-06-01", [["OP", "1100", 100_000, ch("c1")], ["OP", "4000", -100_000]]),
  ...entry("L7", "2024-06-05", [["OP", "1000", 100_000, OPB], ["OP", "1100", -100_000, ch("c1")]]),
  ...entry("L34", "2024-12-31", [["OP", "4000", 100_000], ["OP", "3000", -100_000]], "closing"),
  // 2025.
  ...entry("L1", "2025-01-01", [["OP", "1100", 1_200_000, ch("c2")], ["OP", "4000", -1_200_000]]),
  ...entry("L1", "2025-01-01", [["RS", "1100", 240_000, ch("c3")], ["RS", "4000", -240_000]]),
  ...entry("L2", "2025-01-01", [["SA", "1100", 500_000, ch("c4")], ["SA", "4010", -500_000]]),
  ...entry("L7", "2025-01-10", [["OP", "1000", 1_640_000, OPB], ["OP", "1100", -1_000_000, ch("c2")], ["OP", "2200", -240_000], ["OP", "2200", -400_000], ["RS", "1200", 240_000], ["RS", "1100", -240_000, ch("c3")], ["SA", "1200", 400_000], ["SA", "1100", -400_000, ch("c4")]]),
  ...entry("L4", "2025-02-01", [["OP", "1060", 147_500], ["OP", "5080", 3_000], ["OP", "1100", -150_000, ch("c0")], ["OP", "4150", -500]]),
  ...entry("L10", "2025-02-03", [["OP", "1000", 147_500, OPB], ["OP", "1060", -147_500]]),
  ...entry("L3", "2025-02-10", [["OP", "1100", 5_000, ch("c5")], ["OP", "4100", -5_000]]),
  ...entry("L15", "2025-02-20", [["OP", "4900", 5_000], ["OP", "1100", -5_000, ch("c5")]]),
  ...entry("L8", "2025-03-01", [["OP", "1000", 30_000, OPB], ["OP", "2100", -30_000]]),
  ...entry("L18", "2025-04-01", [["OP", "5000", 600_000], ["OP", "1000", -600_000, OPB]]),
  ...entry("L18", "2025-04-02", [["RS", "5090", 800_000], ["RS", "1000", -800_000, RSB]]),
  ...entry("L24", "2025-04-30", [["RS", "1000", 12_000, RSB], ["RS", "4200", -12_000]]),
  ...entry("L20", "2025-06-01", [["OP", "3100", 100_000], ["OP", "1000", -100_000, OPB], ["RS", "1000", 100_000, RSB], ["RS", "3100", -100_000]]),
  ...entry("L22", "2025-06-02", [["RS", "1210", 50_000, { counter_fund: "OP" }], ["RS", "1000", -50_000, RSB], ["OP", "1000", 50_000, OPB], ["OP", "2210", -50_000, { counter_fund: "RS" }]]),
  ...entry("L18", "2025-06-10", [["SA", "5030", 200_000], ["SA", "1200", -200_000], ["OP", "2200", 200_000], ["OP", "1000", -200_000, OPB]]),
  ...entry("L23", "2025-06-15", [["OP", "1000", 7_500, OPB], ["OP", "2110", -7_500]]),
  ...entry("L29", "2025-07-01", [["OP", "1000", 10_000, OPB], ["OP", "3000", -10_000]]),
  ...entry("L29", "2025-07-02", [["OP", "1100", 20_000, ch("c6")], ["OP", "3000", -20_000]]),
  ...entry("L30", "2025-08-01", [["SA", "3200", 10_000], ["SA", "1200", -10_000], ["OP", "2200", 10_000], ["OP", "1000", -10_000, OPB]]),
  ...entry("L11", "2025-08-15", [["OP", "2100", 5_000], ["OP", "1000", -5_000, OPB]]),
  ...entry("L13", "2025-09-01", [["OP", "1150", 4_000], ["OP", "1060", -4_000]]),
  ...entry("L13", "2025-10-01", [["OP", "1100", 4_000, ch("c2")], ["OP", "1150", -4_000]]),
  ...entry("L33", "2025-12-31", [["OP", "1300", 50_000], ["OP", "5000", -50_000]], "adjusting"),
  ...entry("L37", "2025-12-31", [["OP", "5010", 80_000], ["OP", "2000", -80_000]], "adjusting"),
  // Never read: the year's closing entry, and a line after the year.
  ...entry("L34", "2025-12-31", [["OP", "4000", 1_200_000], ["OP", "3000", -1_200_000]], "closing"),
  ...entry("L7", "2026-01-05", [["OP", "1000", 9_999, OPB], ["OP", "2100", -9_999]]),
];

const INPUT: StatementsInput = {
  year: { start: "2025-01-01", end: "2025-12-31" },
  lines: LINES,
  funds: [
    { id: "SA", name: "Roof assessment", kind: "special_assessment", purpose: "New roof", assessment_notice: { sent_on: "2024-11-01" } },
    { id: "RS", name: "Reserve", kind: "reserve", sirs: true },
    { id: "OP", name: "Operating", kind: "operating" },
  ],
  bankAccounts: { OPB: "Operating checking", RSB: "Reserve savings" },
  chargeAccounts: { c0: "4000", c1: "4000", c2: "4000", c3: "4000", c4: "4010", c5: "4100", c6: "4000" },
  budgets: { OP: [{ kind: "income", category: "dues", amount_cents: 1_100_000 }, { kind: "expense", category: "insurance", amount_cents: 650_000 }] },
  reserveNotes: { RS: { annual_needed_cents: 300_000, method: "Reserve study", estimated_on: "2024-09-01", waived: false } },
};

const ALL = [...new Set([...STATEMENT_SETS.accrual_fund!, ...STATEMENT_SETS.cash!])];
const S = Object.fromEntries(buildStatements(INPUT, ALL).map((s) => [s.id, s])) as Record<string, Statement>;
const FUNDS = ["OP", "RS", "SA"];
const COLS = [...FUNDS, TOTAL];
const c = (s: string, row: string, col: string) => cellCents(rowOf(S[s]!, row), col);

// Trial balances: at year end (no closing of the year) and of the year's movements.
const atEnd = LINES.filter((l) => l.entry_date <= "2025-12-31" && !(l.kind === "closing" && l.entry_date >= "2025-01-01"));
const tbEnd = trialBalance(atEnd);
const tbYear = trialBalance(atEnd.filter((l) => l.entry_date >= "2025-01-01"));
const tbSum = (tb: ReturnType<typeof trialBalance>, fund: string, pred: (a: string) => boolean) => [...(tb.byFund.get(fund) ?? new Map<string, number>())].filter(([a]) => pred(a)).reduce((s, [, v]) => s + v, 0);
const tbAll = (tb: ReturnType<typeof trialBalance>, pred: (a: string) => boolean) => FUNDS.reduce((s, f) => s + tbSum(tb, f, pred), 0);
const interfund = (a: string) => ["1200", "1210", "2200", "2210"].includes(a);

describe("fixture", () => {
  it("every entry balances in every fund", () => {
    const sums = new Map<string, number>();
    for (const l of LINES) sums.set(`${l.entry}:${l.fund}`, (sums.get(`${l.entry}:${l.fund}`) ?? 0) + l.amount_cents);
    expect([...sums].filter(([, v]) => v !== 0)).toEqual([]);
  });
});

describe("statements foot", () => {
  it("each carries the records mark", () => {
    for (const s of Object.values(S)) expect(s.mark).toBe(RECORDS_MARK);
  });

  it("balance sheet: total assets = liabilities + fund balance in every column", () => {
    for (const col of COLS) expect(c("balance_sheet", "total_assets", col)).toBe(c("balance_sheet", "total_liabilities_and_fund_balance", col));
    // Interfund lines are left out of the total column.
    expect(rowOf(S.balance_sheet!, "due_from")!.cells[TOTAL]).toBeNull();
  });

  it("balance sheet fund balance = changes in fund balances' ending line", () => {
    for (const col of COLS) expect(c("balance_sheet", "fund_balance", col)).toBe(c("changes_in_fund_balances", "end", col));
  });

  it("cash report: ending cash = start + every line, in every column", () => {
    const s = S.cash_receipts!;
    for (const col of COLS) {
      const start = cellCents(rowOf(s, "cash_start"), col);
      const moved = s.rows.filter((r) => r.effect === 1 || r.effect === -1).reduce((t, r) => t + r.effect! * cellCents(r, col), 0);
      expect(start + moved, col).toBe(cellCents(rowOf(s, "cash_end"), col));
    }
    // Paid ahead and the opening charge read as assessments; the special assessment's money is the SA fund's.
    expect(c("cash_receipts", "r_special", "SA")).toBe(400_000);
    expect(c("cash_receipts", "r_fees", "OP")).toBe(500);
    // Accruals (L33, L37) move no cash.
    expect(c("cash_receipts", "x_lawn", "OP")).toBe(0);
    expect(c("cash_receipts", "x_insurance", "OP")).toBe(600_000);
  });

  it("cash flows: net change = Mvt(1000)", () => {
    const mvt1000 = tbAll(tbYear, (a) => a === "1000");
    expect(c("cash_flows", "net_change", TOTAL)).toBe(mvt1000);
    expect(c("cash_flows", "cash_end", TOTAL) - c("cash_flows", "cash_start", TOTAL)).toBe(mvt1000);
  });

  it("every statement foots to the trial balance", () => {
    for (const f of FUNDS) {
      expect(c("balance_sheet", "total_assets", f)).toBe(tbSum(tbEnd, f, (a) => a < "2000"));
      expect(c("balance_sheet", "total_liabilities", f)).toBe(0 - tbSum(tbEnd, f, (a) => a >= "2000" && a < "3000"));
      expect(c("balance_sheet", "fund_balance", f)).toBe(0 - tbSum(tbEnd, f, (a) => a >= "3000"));
      expect(c("changes_in_fund_balances", "end", f)).toBe(0 - tbSum(tbEnd, f, (a) => a >= "3000"));
      expect(c("revenues_expenses", "total_revenues", f)).toBe(0 - tbSum(tbYear, f, (a) => a >= "4000" && a < "5000"));
      expect(c("revenues_expenses", "total_expenses", f)).toBe(tbSum(tbYear, f, (a) => a >= "5000"));
      expect(c("cash_receipts", "cash_end", f)).toBe(tbSum(tbEnd, f, (a) => ["1000", "1050", "1060"].includes(a)));
    }
    expect(c("balance_sheet", "total_assets", TOTAL)).toBe(tbAll(tbEnd, (a) => a < "2000" && !interfund(a)));
    expect(c("revenues_expenses", "excess", TOTAL)).toBe(0 - tbAll(tbYear, (a) => a >= "4000"));
    expect(tbEnd.total).toBe(0);
  });

  it("reserve schedule: ending = the sum across = the fund's balance", () => {
    const row = rowOf(S.reserve_schedule!, "RS")!;
    const v = (k: string) => cellCents(row, k);
    expect(v("beginning") + v("assessments") + v("interest") + v("other") + v("transfers_in") - v("spent") - v("transfers_out") - v("waived")).toBe(v("ending"));
    expect(v("ending")).toBe(c("balance_sheet", "fund_balance", "RS"));
    expect(v("transfers_in")).toBe(100_000);
    expect(row.cells.sirs).toBe("Yes");
    expect(row.cells.annual_needed).toBe(300_000);
  });

  it("special assessments: assessed, collected, spent, returned, left", () => {
    const row = rowOf(S.special_assessments!, "SA")!;
    expect(row.cells).toMatchObject({ purpose: "New roof", notice: "2024-11-01", assessed: 500_000, collected: 400_000, spent: 200_000, returned: 10_000 });
    expect(row.cells.left).toBe(c("balance_sheet", "fund_balance", "SA"));
  });

  it("revenues and expenses carry the Operating budget", () => {
    expect(c("revenues_expenses", "rev_4000", "OP:budget")).toBe(1_100_000);
    expect(c("revenues_expenses", "rev_4000", "OP:over")).toBe(100_000);
    expect(c("revenues_expenses", "exp_5000", "OP:over")).toBe(550_000 - 650_000);
    expect(S.revenues_expenses!.columns.some((x) => x.id === "RS:budget")).toBe(false);
  });

  it("the PDF document carries every statement with its mark", () => {
    const doc = statementsDoc({ yearLabel: "2025", tierLine: "Tier: Big", cover: null, statements: Object.values(S) });
    expect(doc.tables).toHaveLength(Object.keys(S).length);
    expect(doc.tables.every((t) => t.title.includes(RECORDS_MARK))).toBe(true);
    expect(doc.footer).toBe(RECORDS_MARK);
  });
});

// ---------------------------------------------------------------------------
const row = (over: Partial<JurisdictionRuleRow> & Pick<JurisdictionRuleRow, "rule">): JurisdictionRuleRow => ({
  jurisdiction: "US-FL",
  community_kind: "condominium",
  effective_from: "2020-01-01",
  effective_to: null,
  data: {},
  ...over,
});
const TIERS = (cut: number, top: string) => ({ tiers: [{ code: "small", name: "Small report", from: 0, to: cut, basis: "cash" }, { code: top, name: "Large report", from: cut, basis: "accrual_fund" }] });
const ROWS: JurisdictionRuleRow[] = [
  row({ rule: "report_tiers", data: TIERS(1_000_000, "large") }),
  row({ rule: "report_tiers", community_kind: "hoa", data: TIERS(5_000_000, "large") }),
  row({ rule: "parcel_override", community_kind: "hoa", data: { min_parcels: 50, code: "large" } }),
  row({ rule: "revenue_measure", community_kind: "any", data: { accounts_from: "4000", accounts_to: "4300", less: ["4900"] } }),
  row({ rule: "no_reserves_statement", community_kind: "hoa", data: { text: "Fixture wording about reserves." } }),
];
const yearLines = linesOfYear(INPUT);
const set = (over: Partial<Parameters<typeof statementSetFor>[0]> = {}) => statementSetFor({ rows: ROWS, governingLaw: "fl_718", yearEnd: "2025-12-31", lines: yearLines, parcels: 10, hasReserveFund: true, ...over });

describe("statement set selection", () => {
  it("reads the revenue measure and the tier from the rows", () => {
    const s = set();
    // 12,000 + 2,400 + 5,000 + 50 + 5 + 120 of revenue, less 50 waived.
    expect(s.revenueCents).toBe(1_952_500);
    expect(s.tier?.code).toBe("large");
    expect(s.order.slice(0, s.tierCount)).toEqual(STATEMENT_SETS.accrual_fund);
    expect(s.order).toContain("cash_receipts");
    expect(s.cover).toBeNull();
  });

  it("another kind's row changes the tier and basis, no code change", () => {
    const s = set({ governingLaw: "fl_720" });
    expect(s.tier?.code).toBe("small");
    expect(s.order.slice(0, s.tierCount)).toEqual(STATEMENT_SETS.cash);
    expect(s.order).toHaveLength(7);
  });

  it("a new state's rows work by data alone", () => {
    const other: JurisdictionRuleRow[] = [
      row({ jurisdiction: "US-ZZ", community_kind: "hoa", rule: "report_tiers", data: TIERS(3_000_000, "middle") }),
      row({ jurisdiction: "US-ZZ", community_kind: "any", rule: "revenue_measure", data: { accounts_from: "4000", accounts_to: "4000", less: [] } }),
    ];
    const s = statementSetFor({ rows: [...ROWS, ...other], governingLaw: null, community: { jurisdiction: "US-ZZ", kind: "hoa" }, yearEnd: "2025-12-31", lines: yearLines });
    expect(s.revenueCents).toBe(1_440_000);
    expect(s.tier?.code).toBe("small");
    expect(s.tierRule?.jurisdiction).toBe("US-ZZ");
  });

  it("the parcel override moves the tier", () => {
    expect(set({ governingLaw: "fl_720", parcels: 50 }).tier?.code).toBe("large");
    expect(set({ governingLaw: "fl_720", parcels: 49 }).tier?.code).toBe("small");
  });

  it("no row: both sets, no tier, the cover line", () => {
    const s = set({ governingLaw: "other" });
    expect(s.tier).toBeNull();
    expect(s.cover).toBe(NO_RULES_LINE);
    expect(new Set(s.order)).toEqual(new Set(ALL));
    expect(set({ governingLaw: "fl_719" }).cover).toBe(NO_RULES_LINE);
  });

  it("no reserve fund: the wording comes from the row", () => {
    expect(set({ governingLaw: "fl_720", hasReserveFund: false }).noReservesText).toBe("Fixture wording about reserves.");
    expect(set({ governingLaw: "fl_720", hasReserveFund: true }).noReservesText).toBeNull();
    const r = buildStatements({ ...INPUT, funds: INPUT.funds.filter((f) => f.kind !== "reserve") }, ["reserve_schedule"], { noReservesText: "Fixture wording about reserves." })[0]!;
    expect(r.rows).toEqual([]);
    expect(r.notes[0]).toBe("Fixture wording about reserves.");
  });
});

describe("jurisdiction helpers", () => {
  it("maps governing law to jurisdiction and kind", () => {
    expect(communityKind("fl_718")).toEqual({ jurisdiction: "US-FL", kind: "condominium" });
    expect(communityKind("fl_720")).toEqual({ jurisdiction: "US-FL", kind: "hoa" });
    expect(communityKind("fl_719")).toEqual({ jurisdiction: "US-FL", kind: "cooperative" });
    expect(communityKind("other")).toBeNull();
  });

  it("the row in effect: effective_from ≤ year end < effective_to, kind before any", () => {
    const rows = [
      row({ rule: "x", effective_from: "2020-01-01", effective_to: "2025-07-01", data: { v: 1 } }),
      row({ rule: "x", effective_from: "2025-07-01", data: { v: 2 } }),
      row({ rule: "x", community_kind: "any", effective_from: "2019-01-01", data: { v: 3 } }),
    ];
    const at = (on: string, kind = "condominium") => ruleInEffect(rows, { jurisdiction: "US-FL", kind, rule: "x", on })?.data?.v;
    expect(at("2024-12-31")).toBe(1);
    expect(at("2025-07-01")).toBe(2);
    expect(at("2025-12-31", "hoa")).toBe(3);
    expect(at("2018-12-31")).toBeUndefined();
  });

  it("tier bounds: from inclusive, to exclusive, open top", () => {
    const r = row({ rule: "report_tiers", data: TIERS(1_000, "large") });
    expect(tierForRevenue(r, 999)?.code).toBe("small");
    expect(tierForRevenue(r, 1_000)?.code).toBe("large");
    expect(tierForRevenue(r, 10 ** 12)?.code).toBe("large");
  });
});

describe("no thresholds or report names in code", () => {
  it("statements and rules hold no Florida amount and no report name", () => {
    const root = join(process.cwd(), "core/shared/ledger");
    for (const dir of ["statements", "rules"]) {
      for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
        const src = readFileSync(join(root, dir, file), "utf8");
        for (const bad of ["150000", "15000000", "Compiled"]) expect(src.includes(bad), `${dir}/${file} holds ${bad}`).toBe(false);
      }
    }
  });
});
