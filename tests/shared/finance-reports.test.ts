import { describe, expect, it } from "vitest";
import {
  defaultReportTitle,
  fiscalYearOf,
  fiscalYearRange,
  groupReportsByYear,
  reportCitation,
  reportPeriodLabel,
  requiredPostings,
  type ReportRow,
} from "../../core/shared/finance/reports";
import {
  buildFinanceLevelChangedEntry,
  buildFinancialReportPublishedEntry,
  buildFinancialReportWithdrawnEntry,
} from "../../core/shared/ledger/entries";
import { RECORD_FILE_MARKS, RECORD_FOLDER_KEYS } from "../../core/shared/records/files";

describe("fiscalYearOf", () => {
  it("start month 1 is the calendar year", () => {
    expect(fiscalYearOf("2026-01-01", 1)).toBe(2026);
    expect(fiscalYearOf("2026-12-31", 1)).toBe(2026);
  });
  it("start month 7 rolls over at July 1", () => {
    expect(fiscalYearOf("2026-06-30", 7)).toBe(2026);
    expect(fiscalYearOf("2026-07-01", 7)).toBe(2027);
    expect(fiscalYearOf("2026-12-31", 7)).toBe(2027);
    expect(fiscalYearOf("2027-01-15", 7)).toBe(2027);
  });
  it("treats a bad start month as January", () => {
    expect(fiscalYearOf("2026-09-01", 0)).toBe(2026);
    expect(fiscalYearOf("2026-09-01", 13)).toBe(2026);
  });
});

describe("fiscalYearRange", () => {
  it("calendar year", () => {
    expect(fiscalYearRange(2026, 1)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  });
  it("July start ends the following June", () => {
    expect(fiscalYearRange(2027, 7)).toEqual({ start: "2026-07-01", end: "2027-06-30" });
  });
  it("February end respects leap years", () => {
    expect(fiscalYearRange(2028, 3)).toEqual({ start: "2027-03-01", end: "2028-02-29" });
    expect(fiscalYearRange(2027, 3).end).toBe("2027-02-28");
  });
  it("round-trips with fiscalYearOf", () => {
    for (const m of [1, 4, 7, 10]) {
      const r = fiscalYearRange(2027, m);
      expect(fiscalYearOf(r.start, m)).toBe(2027);
      expect(fiscalYearOf(r.end, m)).toBe(2027);
    }
  });
});

describe("titles and period labels", () => {
  it("a month", () => {
    expect(defaultReportTitle("income_statement", "2026-06-01", "2026-06-30")).toBe("Income statement, June 2026");
  });
  it("a calendar year", () => {
    expect(defaultReportTitle("budget", "2026-01-01", "2026-12-31")).toBe("Budget, 2026");
  });
  it("a fiscal year across calendar years", () => {
    expect(defaultReportTitle("budget", "2026-07-01", "2027-06-30")).toBe("Budget, Jul 2026–Jun 2027");
  });
  it("a point in time", () => {
    expect(defaultReportTitle("balance_sheet", null, "2026-12-31")).toBe("Balance sheet, as of Dec 31, 2026");
  });
  it("a part-month range keeps the days", () => {
    expect(reportPeriodLabel("2026-06-03", "2026-06-20")).toBe("Jun 3, 2026 to Jun 20, 2026");
  });
  it("labels", () => {
    expect(reportPeriodLabel("2026-01-01", "2026-12-31")).toBe("Jan–Dec 2026");
    expect(reportPeriodLabel("2026-03-01", "2026-06-30")).toBe("Mar–Jun 2026");
  });
});

const row = (over: Partial<ReportRow>): ReportRow => ({
  title: "R",
  report_type: "other",
  period_start: null,
  period_end: "2026-12-31",
  fiscal_year: 2026,
  status: "published",
  ...over,
});

describe("groupReportsByYear", () => {
  it("newest year first, then period_end descending", () => {
    const a = row({ id: "a", fiscal_year: 2025, period_end: "2025-12-31" });
    const b = row({ id: "b", fiscal_year: 2026, period_end: "2026-03-31" });
    const c = row({ id: "c", fiscal_year: 2026, period_end: "2026-09-30" });
    const g = groupReportsByYear([a, b, c]);
    expect(g.map((x) => x.fiscalYear)).toEqual([2026, 2025]);
    expect(g[0]!.reports.map((r) => r.id)).toEqual(["c", "b"]);
  });
  it("empty in, empty out", () => {
    expect(groupReportsByYear([])).toEqual([]);
  });
});

describe("requiredPostings", () => {
  const today = "2026-12-04";
  it("all missing", () => {
    const p = requiredPostings([], 2026, today);
    expect(p).toHaveLength(4);
    expect(p.every((x) => !x.done && x.report === undefined)).toBe(true);
  });
  it("all done", () => {
    const reports = [
      row({ title: "2027 budget", report_type: "budget", fiscal_year: 2027, period_end: "2027-12-31" }),
      row({ title: "2025 income", report_type: "income_statement", fiscal_year: 2025, period_end: "2025-12-31" }),
      row({ title: "2025 balance", report_type: "balance_sheet", fiscal_year: 2025, period_end: "2025-12-31" }),
      row({ title: "Reserve 2024", report_type: "reserve_study", fiscal_year: 2024, period_end: "2024-05-01" }),
      row({ title: "2025 audit", report_type: "audit", fiscal_year: 2025, period_end: "2025-12-31" }),
    ];
    const p = requiredPostings(reports, 2026, today);
    expect(p.map((x) => x.done)).toEqual([true, true, true, true]);
    expect(p[0]!.report).toBe("2027 budget");
  });
  it("the statements item needs both", () => {
    const p = requiredPostings([row({ report_type: "income_statement", fiscal_year: 2025 })], 2026, today);
    expect(p.find((x) => x.key === "year_end_statements")!.done).toBe(false);
  });
  it("a reserve study older than three years does not count", () => {
    const p = requiredPostings([row({ report_type: "reserve_study", period_end: "2023-06-01", fiscal_year: 2023 })], 2026, today);
    expect(p.find((x) => x.key === "reserve_study")!.done).toBe(false);
  });
  it("drafts and withdrawn reports do not count", () => {
    const base = { report_type: "budget", fiscal_year: 2027, period_end: "2027-12-31" };
    expect(requiredPostings([row({ ...base, status: "draft" })], 2026, today)[0]!.done).toBe(false);
    expect(requiredPostings([row({ ...base, status: "withdrawn" })], 2026, today)[0]!.done).toBe(false);
  });
});

describe("reportCitation", () => {
  it("title and section", () => {
    expect(
      reportCitation({ title: "June income statement", report_type: "income_statement", period_start: "2026-06-01", period_end: "2026-06-30" })
    ).toEqual({ title: "June income statement", section: "Income statement, Jun 2026" });
    expect(
      reportCitation({ title: "YE", report_type: "balance_sheet", period_start: null, period_end: "2026-12-31" }).section
    ).toBe("Balance sheet, as of Dec 31, 2026");
  });
});

describe("record file kind", () => {
  it("has its mark and folder", () => {
    expect(RECORD_FILE_MARKS.financialReport).toBe("record-financial-report");
    expect(RECORD_FOLDER_KEYS.financialReport).toBe("records/financial-reports");
  });
});

describe("ledger builders", () => {
  const actor = { userId: "u1", name: "Ada Admin", email: "ada@example.com" };
  const base = { organizationId: "o1", organizationName: "Oak HOA", actor, occurredAt: "2026-12-04T12:00:00.000Z" };
  const report = (audience: "owners" | "board") => ({
    reportId: "r1",
    title: "2026 budget",
    reportType: "budget",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    audience,
  });

  it("published: summary and owner visibility", () => {
    const e = buildFinancialReportPublishedEntry({ ...base, report: report("owners") });
    expect(e.summary).toBe("The board published the 2026 budget (Jan–Dec 2026).");
    expect(e.event_type).toBe("financial_report_published");
    expect(e.visibility).toBe("owners");
  });
  it("published: a board report stays board", () => {
    expect(buildFinancialReportPublishedEntry({ ...base, report: report("board") }).visibility).toBe("board");
  });
  it("withdrawn: reason and visibility follow the audience", () => {
    const e = buildFinancialReportWithdrawnEntry({ ...base, report: report("owners"), reason: "wrong year" });
    expect(e.summary).toBe("The 2026 budget was withdrawn: wrong year.");
    expect(e.visibility).toBe("owners");
    expect(buildFinancialReportWithdrawnEntry({ ...base, report: report("board"), reason: "x" }).visibility).toBe("board");
  });
  it("level changed: summary, board, funds in the payload", () => {
    const e = buildFinanceLevelChangedEntry({
      ...base,
      from: "track",
      to: "collect",
      fundsWithBalance: [{ name: "Roof Reserve", cents: 500000 }],
    });
    expect(e.summary).toBe("Finances set to Collect (was Track).");
    expect(e.visibility).toBe("board");
    expect(e.payload).toMatchObject({ funds_with_balance: [{ name: "Roof Reserve", amount: 5000 }] });
  });
  it("entries name no household", () => {
    const e = buildFinancialReportPublishedEntry({ ...base, report: report("owners") });
    expect(JSON.stringify(e.payload)).not.toMatch(/household|unit|member/i);
  });
});
