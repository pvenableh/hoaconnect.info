import { describe, expect, it } from "vitest";
import { bankRowsCsv, statementYears } from "#core/shared/bank/past-csv";

describe("the CSV for QuickBooks", () => {
  it("writes MM/DD/YYYY, money in positive with no $ or commas, oldest first", () => {
    const csv = bankRowsCsv([
      { date: "2023-02-01", cents: -123456, name: "Roof, \"final\"" },
      { date: "2023-01-15", cents: 500000, name: "Dues" },
    ]);
    expect(csv).toBe('Date,Description,Amount\n01/15/2023,Dues,5000.00\n02/01/2023,"Roof, ""final""",-1234.56');
  });

  it("keeps the bank's wording from running as a formula", () => {
    const names = ["=HYPERLINK(1)", "+1", "-CMD", "@x", "\t=A1", "  =A1", "two\nlines", null];
    const lines = bankRowsCsv(names.map((name) => ({ date: "2023-01-01", cents: -5, name }))).split("\n").slice(1);
    expect(lines.map((l) => l.split(",")[1])).toEqual(["'=HYPERLINK(1)", "'+1", "'-CMD", "'@x", "'=A1", "'=A1", "two lines", ""]);
    expect(lines.every((l) => l.endsWith(",-0.05"))).toBe(true);
  });

  it("is only the header with no rows", () => {
    expect(bankRowsCsv([])).toBe("Date,Description,Amount");
  });
});

describe("the years an account's statements cover", () => {
  it("follows the fiscal year, and both of one that crosses it", () => {
    const periods = [{ periodStart: "2022-12-30", periodEnd: "2023-01-31" }, { periodStart: null, periodEnd: "2024-03-31" }];
    expect(statementYears(periods, 1)).toEqual([2022, 2023, 2024]);
    expect(statementYears([{ periodStart: "2023-07-01", periodEnd: "2023-07-31" }], 7)).toHaveLength(1);
    expect(statementYears([], 1)).toEqual([]);
  });
});
