import { describe, expect, it } from "vitest";
import { bankAccessFrom } from "#core/shared/bank/access";
import { capabilitiesFor } from "#core/shared/permissions";

const none = { isAdmin: false, caps: [] as string[], billing: false, member: false };

describe("bankAccessFrom (spec §3)", () => {
  it("admin: everything; not the owner view", () => {
    expect(bankAccessFrom({ ...none, isAdmin: true })).toEqual({ canConnect: true, canMap: true, canReadFeed: true, canMatch: true, canMatchDeposits: true, ownerAccounts: false });
  });

  it("a board seat reads and acts on the feed; never connects or maps", () => {
    const caps = capabilitiesFor(["board_treasurer"]);
    expect(bankAccessFrom({ ...none, caps, member: true })).toEqual({ canConnect: false, canMap: false, canReadFeed: true, canMatch: true, canMatchDeposits: true, ownerAccounts: false });
  });

  it("money:read without money:enter reads only", () => {
    expect(bankAccessFrom({ ...none, caps: ["money:read"] })).toMatchObject({ canReadFeed: true, canMatch: false, canMatchDeposits: false });
  });

  it("a manager with billing matches deposits only", () => {
    expect(bankAccessFrom({ ...none, billing: true, member: true })).toEqual({ canConnect: false, canMap: false, canReadFeed: false, canMatch: false, canMatchDeposits: true, ownerAccounts: true });
  });

  it("an owner sees owner-visible balances only; a stranger sees nothing", () => {
    expect(bankAccessFrom({ ...none, member: true })).toEqual({ canConnect: false, canMap: false, canReadFeed: false, canMatch: false, canMatchDeposits: false, ownerAccounts: true });
    expect(Object.values(bankAccessFrom(none)).some(Boolean)).toBe(false);
  });

  it("money:enter without money:read does not open the feed", () => {
    expect(bankAccessFrom({ ...none, caps: ["money:enter"] })).toMatchObject({ canReadFeed: false, canMatch: false });
  });
});
