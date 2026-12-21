/** Ways to pay in email and on paper (docs/spec-payment-options.md §8): one set of lines, escaped, three cases. */
import { describe, it, expect } from "vitest";
import { householdWays, type HouseholdRows } from "#core/shared/payments/household";
import { emailWaysLines, waysEmailRows, waysMergeValue } from "#core/shared/payments/ways-email";
import { WAYS_CASES, waysCase } from "../fixtures/ways-cases";

const opts = { today: "2027-01-10", billUrl: "https://app.test/lenox/payments", onlineUrl: "https://app.test/pay/x", include: "open" as const };
const of = (name: keyof typeof WAYS_CASES, over: Partial<HouseholdRows> = {}) => householdWays({ ...waysCase(name), ...over }, opts);

describe("ways in an email", () => {
  it("one Zelle address: one group with the whole amount and the unit memo", () => {
    const ways = of("one");
    expect(ways.groups).toHaveLength(1);
    expect(emailWaysLines(ways)).toEqual(["Send $500.00:", expect.stringContaining("Zelle to dues@example.org (Lenox Plaza Association), memo “Unit 4B”"), expect.stringContaining("Check to Lenox Plaza Association")]);
  });

  it("one account per fund: a block each, to the cent", () => {
    const lines = emailWaysLines(of("perFund"));
    expect(lines).toContain("Operating $350.00:");
    expect(lines).toContain("Roof assessment $150.00:");
  });

  it("no pay-to account: no rows; the merge field has the online link alone", () => {
    const ways = of("none");
    expect(waysEmailRows(ways)).toBe("");
    expect(waysMergeValue(ways)).toBe("Online: https://app.test/pay/x (A fee applies)");
  });

  it("escapes everything and leaves the online line to the button", () => {
    const rows = waysEmailRows(of("one", { payTo: [{ ...waysCase("one").payTo[0], zelle_name: "<script>x</script>" }] }));
    expect(rows).toContain("&lt;script&gt;");
    expect(rows).not.toContain("<script>");
    expect(rows).not.toContain("app.test/pay/x");
    expect(waysMergeValue(of("one"))).toContain("app.test/pay/x");
  });

  it("names only the charges a reminder is about", () => {
    const ways = householdWays(waysCase("perFund"), { ...opts, include: ["roof"] });
    expect(ways.groups.map((g) => g.cents)).toEqual([15000]);
  });

  it("is blank for someone who owes nothing", () => {
    expect(waysMergeValue(of("one", { charges: [] }))).toBe("");
  });
});
