/** A payment that covers many months (docs/spec-finance-dashboard.md §9): the split, the sentence, a budget's share, and no total changed. */
import { describe, expect, it } from "vitest";
import { monthsFromTo, perMonthWords, prepaidNote, spreadCents, yearlyShares, type CoveredPayment } from "#core/shared/finance/covered-months";
import { buildFinances, fiscalMonths } from "#core/shared/reporting/finances";
import { lineRefusal, normaliseLine } from "#core/shared/bank/row-lines";

const pay = (paidOn: string, from: string, to: string, cents: number, name: string | null = "Acme"): CoveredPayment => ({ paidOn, category: "utilities", name, months: spreadCents(cents, monthsFromTo(from, to)) });
const year = (y: number) => fiscalMonths(y, 1);

describe("the months", () => {
  it("counts both ends, and takes two to 120 months in order", () => {
    expect(monthsFromTo("2026-11-01", "2027-02-28")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    for (const [a, b] of [["2026-02", "2026-02"], ["2026-03", "2026-02"], ["2026-01", "2036-01"], ["x", "2026-02"], [null, null]]) expect(monthsFromTo(a, b)).toEqual([]);
  });
  it("splits to the cent, the odd cents on the last month", () => {
    expect(spreadCents(1000, ["a", "b", "c"]).map((m) => m.cents)).toEqual([333, 333, 334]);
    expect(perMonthWords(1000, 3)).toBe("$10 ÷ 3 months = about $3.33 a month");
  });
});

describe("the sentence", () => {
  const p = pay("2026-02-09", "2026-02", "2028-01", 120000);
  it("says it in the year paid, in each year covered, and in no other", () => {
    expect(prepaidNote(p, year(2026))).toBe("$1,200 to Acme covers February 2026 to January 2028. $1,200 ÷ 24 months = $50 a month. $650 of it is for later years.");
    expect(prepaidNote(p, year(2027))).toBe("$600 for Acme is already paid, through January 2028. $1,200 ÷ 24 months = $50 a month.");
    expect(prepaidNote(p, year(2025))).toBeNull();
    expect(prepaidNote(p, year(2029))).toBeNull();
  });
});

describe("a budget's share", () => {
  const share = (total: number, list: CoveredPayment[], y: number) => yearlyShares(total ? [{ category: "utilities", total }] : [], list, year(y)).find((c) => c.category === "utilities")?.total ?? 0;
  it("counts one year of it, whether it was paid last year or before, and plans the renewal", () => {
    const p = pay("2026-02-09", "2026-02", "2028-01", 120000);
    expect(share(1500, [p], 2027)).toBe(900);
    expect(share(300, [p], 2028)).toBe(900);
    expect(share(300, [p], 2029)).toBe(300);
  });
  it("counts a service and its renewal once", () => {
    expect(share(2400, [pay("2024-01-05", "2024-01", "2025-12", 120000), pay("2026-01-05", "2026-01", "2027-12", 240000)], 2027)).toBe(1200);
  });
  it("leaves a year's insurance as it was paid", () => {
    expect(share(1200, [pay("2026-06-01", "2026-06", "2027-05", 120000)], 2027)).toBe(1200);
  });
});

describe("nothing else moves", () => {
  const expense = { id: "e", status: "paid", title: "Cameras", amount: "1200.00", category: "utilities", paid_date: "2026-02-09", vendor: "Acme" };
  const finances = (extra: object, viewer: "board" | "owner" = "board", y = 2026) =>
    buildFinances({ viewer, mode: "live", allocations: [], requestTypes: new Map(), expenses: [{ ...expense, ...extra }], funds: [{ id: "f", name: "Operating", kind: "operating", owner_visible: true }], startMonth: 1, today: "2026-12-31", year: y, category: "utilities" } as never);
  const dates = { covers_from: "2026-01-01", covers_to: "2027-12-31" };
  it("every Finances figure is the same with the dates and without", () => {
    for (const viewer of ["board", "owner"] as const) for (const y of [2026, 2027]) {
      const { prepaid: a, covered: _c, ...with_ } = finances(dates, viewer, y);
      const { prepaid: b, covered: _d, ...without } = finances({}, viewer, y);
      expect(with_).toEqual(without);
      expect([a.length, b.length]).toEqual([1, 0]);
    }
  });
  it("an owner is not told the vendor, nor sent the list", () => {
    const answer = finances(dates, "owner");
    expect(answer.covered).toBeNull();
    expect(answer.prepaid[0]!.note).not.toContain("Acme");
  });
});

describe("a Past Years line", () => {
  const line = { amountCents: -120000, kind: "expense" as const, category: "utilities", forMonths: spreadCents(-120000, monthsFromTo("2026-01", "2027-12")) };
  it("keeps the months a person chose on an expense, and no one else's", () => {
    expect(normaliseLine({ ...line, monthsBy: "person" } as never, {} as never).forMonths).toHaveLength(24);
    expect(normaliseLine({ ...line, monthsBy: "rule" } as never, {} as never).forMonths).toBeNull();
    expect(normaliseLine({ ...line, kind: "bank_fee", monthsBy: "person" } as never, {} as never).forMonths).toBeNull();
  });
  it("passes the routes' rules, and not when the months do not add up", () => {
    const ctx = { startDate: "2027-01-01", fundsOn: false, yearClosed: false, units: new Set(), funds: new Set(), loans: new Set() };
    const row = { amountCents: -120000, date: "2026-02-09", source: "upload" };
    const ok = normaliseLine({ ...line, monthsBy: "person" } as never, {} as never);
    expect(lineRefusal(row as never, [ok], ctx as never)).toBeNull();
    expect(lineRefusal(row as never, [{ ...ok, forMonths: ok.forMonths!.slice(1) }], ctx as never)?.reason).toBe("bad_line");
  });
});
