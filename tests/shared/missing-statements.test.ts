import { describe, expect, it } from "vitest";
import {
  draftStatementsForGaps,
  fundsMissingOpening,
  missingStatementMonths,
  statementGapLabel,
  statementGapPeriod,
  type ReportRow,
} from "../../core/shared/finance/reports";

const stmt = (start: string | null, end: string, over: Partial<ReportRow> = {}): ReportRow => ({
  title: "Statement",
  report_type: "bank_statement",
  period_start: start,
  period_end: end,
  fiscal_year: 2026,
  status: "published",
  ...over,
});

describe("missingStatementMonths", () => {
  it("no statements means no gaps (no start date)", () => {
    expect(missingStatementMonths([], "2026-12-06")).toEqual([]);
  });
  it("one report Jan 2025 to May 2026 leaves Jun to Nov 2026", () => {
    const g = missingStatementMonths([stmt("2025-01-01", "2026-05-31")], "2026-12-06");
    expect(g).toEqual([{ from: "2026-06", to: "2026-11", months: 6 }]);
    expect(statementGapLabel(g[0]!)).toBe("Jun–Nov 2026 (6 months)");
    expect(statementGapPeriod(g[0]!)).toEqual({ start: "2026-06-01", end: "2026-11-30" });
  });
  it("never flags the current month", () => {
    expect(missingStatementMonths([stmt("2026-01-01", "2026-11-30")], "2026-12-31")).toEqual([]);
    expect(missingStatementMonths([stmt("2026-01-01", "2026-10-31")], "2026-12-01")).toEqual([{ from: "2026-11", to: "2026-11", months: 1 }]);
  });
  it("a hole between two reports is the only gap", () => {
    const g = missingStatementMonths([stmt("2026-01-01", "2026-02-28"), stmt("2026-05-01", "2026-11-30")], "2026-12-06");
    expect(g).toEqual([{ from: "2026-03", to: "2026-04", months: 2 }]);
    expect(statementGapLabel(g[0]!)).toBe("Mar–Apr 2026 (2 months)");
  });
  it("overlapping and adjacent reports merge", () => {
    const rs = [stmt("2026-01-01", "2026-03-31"), stmt("2026-03-01", "2026-05-31"), stmt("2026-06-01", "2026-06-30")];
    expect(missingStatementMonths(rs, "2026-08-10")).toEqual([{ from: "2026-07", to: "2026-07", months: 1 }]);
  });
  it("drafts, withdrawn and other types do not count", () => {
    const rs = [
      stmt("2026-01-01", "2026-02-28"),
      stmt("2026-03-01", "2026-04-30", { status: "draft" }),
      stmt("2026-03-01", "2026-04-30", { status: "withdrawn" }),
      stmt("2026-03-01", "2026-04-30", { report_type: "income_statement" }),
    ];
    expect(missingStatementMonths(rs, "2026-06-10")).toEqual([{ from: "2026-03", to: "2026-05", months: 3 }]);
  });
  it("only drafts means no start date, so no gaps", () => {
    expect(missingStatementMonths([stmt("2026-01-01", "2026-02-28", { status: "draft" })], "2026-12-06")).toEqual([]);
  });
  it("crosses a year boundary, and a fiscal year starting in July changes nothing", () => {
    const g = missingStatementMonths([stmt("2025-07-01", "2025-10-31"), stmt("2026-02-01", "2026-06-30", { fiscal_year: 2026 })], "2026-07-15");
    expect(g).toEqual([{ from: "2025-11", to: "2026-01", months: 3 }]);
    expect(statementGapLabel(g[0]!)).toBe("Nov 2025–Jan 2026 (3 months)");
  });
  it("a point-in-time report (no start) covers its month", () => {
    expect(missingStatementMonths([stmt(null, "2026-05-31")], "2026-07-10")).toEqual([{ from: "2026-06", to: "2026-06", months: 1 }]);
    expect(statementGapLabel({ from: "2026-06", to: "2026-06", months: 1 })).toBe("Jun 2026 (1 month)");
  });
});

describe("draftStatementsForGaps", () => {
  it("counts draft statements touching a gap only", () => {
    const gaps = missingStatementMonths([stmt("2025-01-01", "2026-05-31")], "2026-12-06");
    const rs = [
      stmt("2026-06-01", "2026-08-31", { status: "draft" }),
      stmt("2025-02-01", "2025-03-31", { status: "draft" }),
      stmt("2026-09-01", "2026-09-30", { status: "withdrawn" }),
    ];
    expect(draftStatementsForGaps(rs, gaps)).toBe(1);
  });
});

describe("fundsMissingOpening", () => {
  const f = (id: string, over: object = {}) => ({ id, kind: "reserve", status: "active", opening_balance: 100, opening_balance_date: "2026-01-01", ...over });
  it("flags an empty balance, or a balance with no date", () => {
    const out = fundsMissingOpening([f("a", { opening_balance: null }), f("b", { opening_balance: "" }), f("c", { opening_balance_date: null }), f("ok")]);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("a zero balance with a date is set", () => {
    expect(fundsMissingOpening([f("z", { opening_balance: 0 })])).toEqual([]);
    expect(fundsMissingOpening([f("z", { opening_balance: "0.00" })])).toEqual([]);
  });
  it("ignores closed funds", () => {
    expect(fundsMissingOpening([f("x", { status: "closed", opening_balance: null })])).toEqual([]);
  });
});
