import { describe, expect, it } from "vitest";
import { householdWays, type HouseholdRows } from "#core/shared/payments/household";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { presetFor } from "#core/shared/payments/options";

// An owner must see where to send money before the day it is due.
const charge = (id: string, amount: number, due: string, fund: string | null = null) => ({
  id, title: id, request_type: id.startsWith("dues") ? "monthly_dues" : "assessment", amount, amount_paid: 0, due_date: due, status: "active", fund, unit: "u1", source: "manual",
});
const rows = (charges: any[], over: Partial<HouseholdRows> = {}): HouseholdRows => ({
  org: { payment_setup: "hoa_connect", payment_options: { v: 1, ...presetFor("hoa_connect"), external: null } },
  payTo: [
    { id: "op", name: "Operating", is_default: true, zelle_address: "dues@x.test", status: "active" },
    { id: "rs", name: "Reserve", zelle_address: "reserve@x.test", status: "active" },
  ],
  funds: [{ id: "f-op", name: "Operating", kind: "operating" }, { id: "f-rs", name: "Reserve", kind: "reserve", pay_to: "rs" }],
  charges,
  order: asApplyOrder(null),
  units: [{ id: "u1", label: "Unit 101", home: true }],
  ...over,
});
const opts = { today: "2026-12-21", billUrl: "/x/payments", onlineUrl: null };
const shown = (r: HouseholdRows, o = {}) => householdWays(r, { ...opts, ...o }).groups.map((g) => [g.label, g.cents, g.sends[0]!.address]);

describe("householdWays with nothing due yet", () => {
  const upcoming = [charge("dues-jan", 350, "2027-01-04"), charge("roof", 150, "2027-01-20")];

  it("shows where to send the next bill, not every later one", () => {
    expect(shown(rows(upcoming))).toEqual([["Send to", 35_000, "dues@x.test"]]);
  });

  it("splits the next bills by account when one day has both", () => {
    expect(shown(rows([charge("dues-jan", 350, "2027-01-04"), charge("res", 150, "2027-01-04", "f-rs")]))).toEqual([
      ["Operating", 35_000, "dues@x.test"],
      ["Reserve", 15_000, "reserve@x.test"],
    ]);
  });

  it("on a charge's own page, shows that charge", () => {
    expect(shown(rows(upcoming), { charge: "roof" })).toEqual([["Send to", 15_000, "dues@x.test"]]);
  });

  it("skips a bill with a payment on its way, and one credit covers", () => {
    expect(shown(rows(upcoming, { onTheirWay: new Set(["dues-jan"]) }))).toEqual([["Send to", 15_000, "dues@x.test"]]);
    expect(shown(rows(upcoming, { covers: new Map([["dues-jan", 35_000]]) }))).toEqual([["Send to", 15_000, "dues@x.test"]]);
  });

  it("what is due stays what is shown, and nothing open shows nothing", () => {
    expect(shown(rows([charge("dues-dec", 350, "2026-12-01"), ...upcoming]))).toEqual([["Send to", 35_000, "dues@x.test"]]);
    expect(householdWays(rows([]), opts).empty).toBe(true);
  });
});
