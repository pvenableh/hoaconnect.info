/** Faults the Past Years walk of 2027-01-01 found: search by a day, a fund that cannot be moved, and money each way. */
import { describe, expect, it } from "vitest";
import { adjustmentProposals } from "#core/shared/bank/into-books";
import { inAndOut, matchesSearch, type PastRow } from "../../app/components/PastBooks/past-years";

const row = (date: string, name = "ZELLE", amount = 150) => ({ id: date, date, amount, name, account: "chk", unit: null, vendor: null, lines: [] }) as unknown as PastRow;

describe("search by a day", () => {
  it.each(["Jan 5, 2023", "jan 5", "January 5, 2023", "Jan. 5", "1/5/2023", "1/5/23", "01/05/2023", "1/5", "2023-01-05", "Jan", "Jan 2023", "jan 5 zelle"])("%s finds Jan 5, 2023", (said) => {
    expect(matchesSearch(row("2023-01-05"), said)).toBe(true);
  });
  it.each([["1/5", "2023-11-05"], ["Jan 5", "2023-01-15"], ["Jan 5", "2023-01-03"], ["1/5/23", "2022-01-05"], ["Jan 5, 2022", "2023-01-05"], ["jan 5 acme", "2023-01-05"]])("%s does not find %s", (said, date) => {
    expect(matchesSearch(row(date), said)).toBe(false);
  });
  it("still finds a day in the bank's words, and an amount after a month's name", () => {
    expect(matchesSearch(row("2023-03-04", "TRANSFER TO MMA 03/03"), "03/03")).toBe(true);
    expect(matchesSearch(row("2023-03-04", "CHECK 11/5"), "1/5")).toBe(false);
    expect(matchesSearch(row("2023-01-20"), "jan 150")).toBe(true);
  });
});

describe("a fund that does not match", () => {
  const state = (shouldHoldCents: number, openingCents: number, underReviewOpeningCents: number) =>
    adjustmentProposals({
      figures: { funds: [{ fundId: "op", name: "Operating", shouldHoldCents }] } as never,
      opening: { fundLines: [{ fundId: "op", cents: openingCents, amountCents: openingCents }], underReviewOpeningCents } as never,
      adjustments: [], funds: [{ id: "op" }], pastYearId: null,
    }).funds[0]!;

  it("is not said to match when nothing can be moved", () => {
    expect(state(-519_550, 0, 0)).toMatchObject({ state: "capped", cappedBy: "fund" });
    expect(state(500, 0, 0)).toMatchObject({ state: "capped", cappedBy: "line" });
    expect(state(0, 0, 0)).toMatchObject({ state: "matches", cappedBy: null });
    expect(state(500, 0, 900)).toMatchObject({ state: "ask", proposedCents: 500 });
  });
});

it("says money each way", () => {
  expect(inAndOut(50400, 2489)).toBe("$50,400.00 in and $2,489.00 out");
  expect(inAndOut(0, 12)).toBe("$12.00 out");
  expect(inAndOut(0, 0)).toBe("");
});
