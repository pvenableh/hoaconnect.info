/** The Past Years summary and grid (docs/spec-past-books.md §7.1 to §7.3). */
import { describe, expect, it } from "vitest";
import { monthProof, monthsOfYear, yearSummary, type PastBankRow, type PastLine, type PastStatement } from "#core/shared/bank/past-summary";

const line = (cents: number, extra: Partial<PastLine> = {}): PastLine => ({ cents, kind: "expense", unitId: null, fundId: null, category: null, forMonths: null, confirmed: true, ...extra });
const row = (id: string, date: string, cents: number, lines: PastLine[] = []): PastBankRow => ({ id, date, cents, name: id, accountId: "a", lines });
const st = (start: string, end: string, openingCents: number, closingCents: number): PastStatement => ({ accountId: "a", start, end, openingCents, closingCents });

const rows = [
  row("jan", "2025-01-05", 1000, [line(1000, { kind: "owner_payment", unitId: "u1", category: "dues", forMonths: [{ month: "2025-01", cents: 500 }, { month: "2025-02", cents: 500 }] })]),
  row("feb", "2025-02-10", -300, [line(-300, { category: "utilities" })]),
  row("dec", "2025-12-30", 200),
];
const statements = [st("2025-01-05", "2025-01-31", 5000, 6000), st("2025-02-01", "2025-02-28", 6000, 5700), st("2025-12-30", "2025-12-30", 5700, 5900)];
const summary = (patch: Partial<Parameters<typeof yearSummary>[0]> = {}) =>
  yearSummary({
    year: 2025, startMonth: 1, startDate: "2026-01-01", rows, statements,
    accounts: [{ id: "a", label: "Checking" }], units: [{ id: "u1", label: "Unit 1" }], funds: [],
    openingStatement: [{ bankAccountId: "a", endingCents: 5900 }],
    ...patch,
  });

describe("the year summary", () => {
  it("closes at the last statement's closing balance, and opening + in − out is that", () => {
    const s = summary();
    expect(s).toMatchObject({ openingCents: 5000, closingCents: 5900, totalIn: { cents: 1200 }, totalOut: { cents: -300 } });
    expect(s.openingCents! + s.totalIn.cents + s.totalOut.cents).toBe(s.closingCents);
    expect(s.accounts[0]!.openingCheck).toEqual({ matches: true, openingSaysCents: 5900, statementsCents: 5900 });
  });

  it("every total is the sum of the rows it names", () => {
    const s = summary();
    const figures = [s.totalIn, s.totalOut, ...s.in, ...s.out, ...s.notLabelled, ...s.accounts.flatMap((a) => [a.in, a.out, ...a.months.flatMap((m) => [m.in, m.out])]), ...s.grid.flatMap((g) => [...g.months, g.total])];
    for (const f of figures) expect(f.rows.reduce((t, r) => t + r.cents, 0)).toBe(f.cents);
    expect(s.in).toMatchObject([{ key: "dues", cents: 1000, rows: [{ id: "jan", cents: 1000 }] }]);
    expect(s.out).toMatchObject([{ key: "utilities", cents: -300 }]);
    expect(s.notLabelled).toMatchObject([{ accountId: "a", cents: 200, rows: [{ id: "dec" }] }]);
  });

  it("the grid puts owner payments in the months they were for", () => {
    const [home] = summary().grid;
    expect(home!.months.map((m) => m.cents).slice(0, 3)).toEqual([500, 500, 0]);
    expect(home!.total.cents).toBe(1000);
  });

  it("holds only the months before a start inside the year", () => {
    expect(monthsOfYear(2025, 7, "2024-10-01")).toEqual(["2024-07", "2024-08", "2024-09"]);
  });

  it("a month with no statement is not proved; a gap in the rows or between statements does not add up", () => {
    expect(monthProof("2025-03", statements, rows)).toBe("not_proved");
    expect(monthProof("2025-02", statements, rows)).toBe("adds_up");
    expect(monthProof("2025-02", statements, rows.filter((r) => r.id !== "feb"))).toBe("does_not_add_up");
    expect(monthProof("2025-02", [st("2025-01-05", "2025-01-31", 5000, 6000), st("2025-02-01", "2025-02-28", 6100, 5800)], rows)).toBe("does_not_add_up");
    // A whole month with no statement between is missing, not wrong.
    expect(monthProof("2025-12", statements, rows)).toBe("adds_up");
  });

  it("with no statement there are no balances", () => {
    expect(summary({ statements: [] })).toMatchObject({ openingCents: null, closingCents: null });
  });
});
