// The Reports PDF document model: the same numbers the screen and CSVs show,
// in the order a board reads them, with an opening balance and totals rows.
import { describe, it, expect } from "vitest";
import { buildFinancialReportDoc, reportSlug } from "#core/shared/reporting/report-pdf";
import { buildStatementDoc } from "#core/shared/reporting/statement-pdf";
import { buildStatement } from "#core/shared/receivables/statement";

const currency = (v?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

const input = (over: Record<string, any> = {}) => ({
  orgName: "Oak Court HOA",
  rangeLabel: "Last 12 months",
  generatedAt: "2026-11-05T15:00:00.000Z",
  summary: { totalIncome: 900, totalExpense: 300, net: 600, entryCount: 4, openingBalance: 1000, closingBalance: 1600 },
  hasOpening: true,
  series: [
    { month: "2026-10", income: 400, expense: 100, net: 300, runningBalance: 1300 },
    { month: "2026-11", income: 500, expense: 200, net: 300, runningBalance: 1600 },
  ],
  incomeCats: [{ category: "monthly_dues", total: 900, share: 1 }],
  expenseCats: [],
  aging: {
    rows: [{ memberId: "m1", memberName: "Dana Reyes", current: 0, d1_30: 50, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 50, oldestDueDate: "2026-10-01" }],
    totals: { current: 0, d1_30: 50, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 50 },
  },
  currency,
  monthLabel: (k: string) => k,
  catLabel: (c: string) => (c === "monthly_dues" ? "Monthly Dues" : c),
  fdate: (d?: string | null) => (d ? d.slice(0, 10) : "—"),
  ...over,
});

describe("buildFinancialReportDoc", () => {
  it("titles, KPIs (with Balance when an opening balance is set) and a dated filename", () => {
    const doc = buildFinancialReportDoc(input());
    expect(doc.title).toBe("Financial report");
    expect(doc.kind).toBe("Financial Report");
    expect(doc.subtitle).toBe("Last 12 months · generated 2026-11-05");
    expect(doc.kpis.map((k) => k.label)).toEqual(["Income", "Expenses", "Net", "Balance", "Outstanding"]);
    expect(doc.kpis.find((k) => k.label === "Balance")!.value).toBe("$1,600.00");
    expect(doc.filename).toBe("oak-court-hoa-financial-report-2026-11-05.pdf");
  });

  it("the monthly table leads with the opening balance and ends on a totals row that reconciles", () => {
    const [monthly] = buildFinancialReportDoc(input()).tables;
    expect(monthly!.body[0]).toEqual(["Opening balance", "", "", "", "$1,000.00"]);
    expect(monthly!.body).toHaveLength(3);
    expect(monthly!.foot).toEqual(["Total", "$900.00", "$300.00", "$600.00", "$1,600.00"]);
    expect(monthly!.numeric).toEqual([1, 2, 3, 4]);
  });

  it("no opening balance: no Balance KPI and no opening row", () => {
    const doc = buildFinancialReportDoc(input({ hasOpening: false }));
    expect(doc.kpis.map((k) => k.label)).not.toContain("Balance");
    expect(doc.tables[0]!.body[0]![0]).toBe("2026-10");
  });

  it("categories carry a share; an empty table keeps its empty text and has no foot", () => {
    const [, income, expense] = buildFinancialReportDoc(input()).tables;
    expect(income!.body).toEqual([["Monthly Dues", "$900.00", "100%"]]);
    expect(expense!.body).toEqual([]);
    expect(expense!.emptyText).toBe("No expenses recorded.");
    expect(expense!.foot).toBeUndefined();
  });

  it("aging title names the fund filter", () => {
    expect(buildFinancialReportDoc({ ...input(), fundLabel: "Reserve" }).tables[3]!.title).toBe("Delinquency aging — Reserve");
  });

  it("aging rows and totals, with the oldest due date formatted", () => {
    const aging = buildFinancialReportDoc(input()).tables[3]!;
    expect(aging.body[0]).toEqual(["Dana Reyes", "$0.00", "$50.00", "$0.00", "$0.00", "$0.00", "$50.00", "2026-10-01"]);
    expect(aging.foot![6]).toBe("$50.00");
  });

  it("an empty range: no monthly foot (nothing to total)", () => {
    expect(buildFinancialReportDoc(input({ series: [], hasOpening: false })).tables[0]!.foot).toBeUndefined();
  });
});

describe("reportSlug", () => {
  it.each([
    ["Oak Court HOA", "oak-court-hoa"],
    ["  1033 Lenox / Condo #2 ", "1033-lenox-condo-2"],
    ["", "community"],
    [null, "community"],
  ])("%s → %s", (name, want) => expect(reportSlug(name)).toBe(want));
});

describe("per-fund section", () => {
  const funds = [
    { name: "Operating", opening: 1000, moneyIn: 900, moneyOut: 300, transfersIn: 0, transfersOut: 100, balance: 1500, committed: 50, target: null },
    { name: "Reserve", opening: 5000, moneyIn: 0, moneyOut: 0, transfersIn: 100, transfersOut: 0, balance: 5100, committed: 0, target: 10000 },
  ];
  it("adds a Balance by fund table after the monthly summary, with committed and totals", () => {
    const doc = buildFinancialReportDoc(input({ funds, fundLabel: null }));
    expect(doc.tables[1]!.title).toBe("Balance by fund");
    expect(doc.tables[1]!.head).toContain("Committed");
    expect(doc.tables[1]!.body[0]).toEqual(["Operating", "$1,000.00", "$900.00", "$300.00", "-$100.00", "$1,500.00", "$50.00", "—"]);
    expect(doc.tables[1]!.foot![5]).toBe("$6,600.00");
    expect(doc.tables).toHaveLength(5);
  });
  it("names the filtered fund in the subtitle and leaves the table out without funds", () => {
    expect(buildFinancialReportDoc(input({ funds: [funds[1]], fundLabel: "Reserve" })).subtitle).toContain("Reserve");
    expect(buildFinancialReportDoc(input()).tables).toHaveLength(4);
  });
});

describe("buildStatementDoc", () => {
  const OP = "op";
  const names = new Map([[OP, "Operating"], ["res", "Roof Reserve"]]);
  const base = {
    orgName: "Oak Court HOA",
    subject: "Unit 4B",
    fundNames: names,
    currency,
    fdate: (d?: string | null) => (d ? d.slice(0, 10) : "—"),
    periodLabel: "Dec 2026",
    to: "2026-12-31",
  };
  const oneFund = buildStatement({
    charges: [{ id: "d", title: "December dues", amount: 100, fundId: null, dueDate: "2026-12-01" }],
    allocations: [
      { kind: "payment", chargeId: "d", fundId: OP, amount: 100, date: "2026-12-02", method: "check", reference: "1042" },
      { kind: "credit", chargeId: null, fundId: OP, amount: 20, date: "2026-12-02", method: "check", reference: "1042" },
    ],
    from: "2026-12-01",
    to: "2026-12-31",
    operatingFundId: OP,
  });

  it("one fund: one activity table with the opening and running balance, then the summary", () => {
    const doc = buildStatementDoc({ ...base, statement: oneFund });
    expect(doc.title).toBe("Statement");
    expect(doc).toMatchObject({ kind: "Statement", showAddress: true, footer: "" });
    expect(doc.subtitle).toBe("Unit 4B · Dec 2026");
    expect(doc.filename).toBe("oak-court-hoa-statement-unit-4b-2026-12-31.pdf");
    expect(doc.tables.map((t) => t.title)).toEqual(["Activity", "Summary"]);
    expect(doc.tables[0]!.body).toEqual([
      ["", "", "Opening balance", "", "$0.00"],
      ["2026-12-01", "Charge", "December dues", "$100.00", "$100.00"],
      ["2026-12-02", "Payment", "Check 1042 toward December dues", "-$100.00", "$0.00"],
      ["2026-12-02", "Credit", "Check 1042: held as credit", "-$20.00", "$20.00 credit"],
    ]);
    expect(doc.kpis).toEqual([
      { label: "Opening balance", value: "$0.00" },
      { label: "Owed", value: "$0.00" },
      { label: "Credit", value: "$20.00" },
      { label: "Balance", value: "$20.00 credit" },
    ]);
    expect(doc.tables[1]!.body.at(-1)).toEqual(["Credit held", "", "", "", "-$20.00"]);
  });

  it("more than one fund: a table per fund with its own balance, a credit table, a summary", () => {
    const st = buildStatement({
      charges: [
        { id: "d", title: "December dues", amount: 100, fundId: null, dueDate: "2026-11-01" },
        { id: "r", title: "Roof assessment", amount: 200, fundId: "res", dueDate: "2026-12-15" },
      ],
      allocations: [
        { kind: "payment", chargeId: "r", fundId: "res", amount: 50, date: "2026-12-16" },
        { kind: "credit", chargeId: null, fundId: OP, amount: 10, date: "2026-12-16" },
      ],
      from: "2026-12-01",
      to: "2026-12-31",
      operatingFundId: OP,
    });
    const doc = buildStatementDoc({ ...base, statement: st });
    expect(doc.tables.map((t) => t.title)).toEqual(["Operating", "Roof Reserve", "Credit", "Summary"]);
    expect(doc.tables[0]!.body).toEqual([["", "", "Opening balance", "", "$100.00"]]);
    expect(doc.tables[0]!.foot).toEqual(["Owed", "", "", "", "$100.00"]);
    expect(doc.tables[1]!.body.map((r) => r[4])).toEqual(["$200.00", "$150.00"]);
    expect(doc.tables[2]!.body).toEqual([["2026-12-16", "Credit", "Payment: held as credit", "-$10.00", "$10.00"]]);
    expect(doc.tables[3]!.body).toEqual([
      ["Operating", "$100.00", "$0.00", "$0.00", "$100.00"],
      ["Roof Reserve", "$0.00", "$200.00", "$50.00", "$150.00"],
      ["Credit held", "", "", "", "-$10.00"],
    ]);
    expect(doc.tables[3]!.foot).toEqual(["Balance", "", "", "", "$240.00"]);
  });
});
