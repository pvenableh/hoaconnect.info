/** The lender's list of payments and the year's principal (docs/plan-loan-tracking.md LN.10). */
import { describe, it, expect } from "vitest";
import { readSchedule } from "#core/shared/loans/schedule-csv";
import { principalInYear } from "#core/shared/loans/year-principal";

const CSV = `Date,Payment,Interest,Principal,Balance
2/1/2027,"6,245.14","2,979.17","3,265.97","546,734.03"
2027-03-01,6245.14,2961.48,3283.66,543450.37
`;

describe("the lender's list of payments", () => {
  it("is read to the cent", () => {
    expect(readSchedule(CSV)).toEqual({ lines: [{ due: "2027-02-01", interest: 297917, principal: 326597 }, { due: "2027-03-01", interest: 296148, principal: 328366 }] });
  });

  it.each([
    ["no headings", "2027-02-01,1,2", "The first row needs the headings Date, Interest and Principal."],
    ["a date nobody can read", "Date,Interest,Principal\nFeb,1,2", "Row 2: the date can't be read."],
    ["a missing amount", "Date,Interest,Principal\n2027-02-01,1,", "Row 2: interest and principal must both be amounts."],
    ["parts that don't add up", CSV.replace("2961.48", "2961.49"), "Row 3: $2,961.49 interest and $3,283.66 principal don't add up to the payment."],
    ["a balance that doesn't follow", CSV.replace("543450.37", "543450.00"), "Row 3: the balance should be $543,450.37."],
    ["the same month twice", "Date,Interest,Principal\n2027-02-01,1,2\n2027-02-15,1,2", "Row 3: the date is not in a later month than the row before."],
    ["no payments", "Date,Interest,Principal\n", "That file has no payments in it."],
  ])("is refused for %s", (_name, text, error) => {
    expect(readSchedule(text)).toEqual({ error });
  });
});

describe("the year's principal", () => {
  const terms = [{ from: "2027-01-01", rate: 6.5, pays: "equal" as const, payment: 624514, firstDue: "2027-02-01", lastDue: "2037-01-01" }];
  it("is what was paid plus what is still due, counting a paid month once", () => {
    const year = { from: "2027-01-01", to: "2027-12-31", terms };
    const all = principalInYear({ ...year, today: "2027-01-15", owed: 55000000, paid: [] })!;
    const after = principalInYear({ ...year, today: "2027-02-02", owed: 54673403, paid: [{ date: "2027-02-01", principal: 326597 }] })!;
    expect(all).toBeGreaterThan(3500000);
    expect(after).toBe(all);
  });
  it("is not known without terms", () => {
    expect(principalInYear({ from: "2027-01-01", to: "2027-12-31", today: "2027-01-15", terms: [], owed: 1, paid: [] })).toBeNull();
  });
});
