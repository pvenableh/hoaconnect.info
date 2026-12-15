import { describe, it, expect } from "vitest";
import { financesCsv, safeCell } from "#core/shared/finance/finances-csv";
import { buildFinances } from "#core/shared/reporting/finances";

describe("safeCell", () => {
  it("keeps a cell a spreadsheet would run as a formula as text", () => {
    for (const bad of ["=SUM(A1)", "+1", "-1+2", "@cmd", "\tx", "\rx"]) expect(safeCell(bad)).toBe(`'${bad}`);
  });
  it("leaves ordinary text and numbers alone", () => {
    expect(safeCell("Insurance")).toBe("Insurance");
    expect(safeCell(-12.5)).toBe(-12.5);
    expect(safeCell(null)).toBe("");
  });
});

describe("financesCsv", () => {
  const answer = buildFinances({
    viewer: "board",
    allocations: [],
    requestTypes: new Map(),
    expenses: [
      { id: "e1", status: "paid", title: "=2+2", amount: "100.00", category: "insurance", fund: null, paid_date: "2027-02-03", expense_date: "2027-02-01", vendor: null, vendor_ref: { id: "v1", name: "@Evil Roofing" } },
    ] as never,
    funds: [{ id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: "2026-01-01" }],
    startMonth: 1,
    today: "2027-03-15",
  });

  it("writes the page's figures and escapes text from the records", () => {
    const csv = financesCsv(answer);
    expect(csv.split("\n")[0]).toBe("Section,Name,Amount,Budget,Last year");
    expect(csv).toContain("Totals,Money out,100");
    expect(csv).toContain("'@Evil Roofing");
    expect(csv).not.toMatch(/,@Evil/);
  });
});
