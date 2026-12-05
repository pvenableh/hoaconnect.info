import { describe, expect, it } from "vitest";
import { quickbooksAccessFrom } from "#core/shared/quickbooks/access";

const none = { isAdmin: false, caps: [] as string[], billing: false };

describe("quickbooksAccessFrom (spec §3)", () => {
  it("admin does everything", () => {
    expect(quickbooksAccessFrom({ ...none, isAdmin: true })).toEqual({ canConnect: true, canMapFunds: true, canMatchCustomers: true, canSync: true, canReadStatus: true });
  });
  it("billing manager matches and syncs, reads; never connects or maps", () => {
    expect(quickbooksAccessFrom({ ...none, billing: true })).toEqual({ canConnect: false, canMapFunds: false, canMatchCustomers: true, canSync: true, canReadStatus: true });
  });
  it("board seat reads only", () => {
    expect(quickbooksAccessFrom({ ...none, caps: ["money:read"] })).toEqual({ canConnect: false, canMapFunds: false, canMatchCustomers: false, canSync: false, canReadStatus: true });
  });
  it("an owner sees nothing", () => {
    expect(Object.values(quickbooksAccessFrom(none)).every((v) => v === false)).toBe(true);
  });
});
