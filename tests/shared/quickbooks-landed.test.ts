import { describe, expect, it } from "vitest";
import { landedFundIds, type LandedInput } from "#core/shared/quickbooks/landed";

// Operating and Parking use the default pay-to; Reserve and Roof have their own.
const base: LandedInput = {
  operatingFundId: "op",
  funds: [{ id: "op" }, { id: "park" }, { id: "res", pay_to: "pt-res" }, { id: "roof", pay_to: "pt-roof" }],
  payTos: [
    { id: "pt-main", bank_account: "ba-op", is_default: true },
    { id: "pt-res", bank_account: "ba-res" },
    { id: "pt-roof", bank_account: null },
  ],
  bankAccounts: [{ id: "ba-op", fund: null }, { id: "ba-res", fund: null }],
};
const landed = (over: Partial<LandedInput>) => landedFundIds({ ...base, ...over });

describe("which funds' bank account a payment landed in", () => {
  it("the deposit's account wins over the notice and the charges", () => {
    expect(landed({ bankAccountId: "ba-res", noticePayToId: "pt-main", chargeFundIds: ["op"] })).toEqual(["res"]);
  });
  it("a bank account's own fund, else the funds sent there, else Operating (empty)", () => {
    expect(landed({ bankAccountId: "ba-res", bankAccounts: [{ id: "ba-res", fund: "roof" }] })).toEqual(["roof"]);
    expect(landed({ bankAccountId: "ba-op" })).toEqual(["op"]);
    expect(landed({ bankAccountId: "ba-other" })).toEqual([]);
  });
  it("the notice's pay-to, with and without a bank account", () => {
    expect(landed({ noticePayToId: "pt-res", chargeFundIds: ["op"] })).toEqual(["res"]);
    expect(landed({ noticePayToId: "pt-roof" })).toEqual(["roof"]);
  });
  it("else the pay-to of the funds it paid; two places is Operating", () => {
    expect(landed({ chargeFundIds: ["res", "res"] })).toEqual(["res"]);
    expect(landed({ chargeFundIds: ["roof"] })).toEqual(["roof"]);
    expect(landed({ chargeFundIds: ["park"] })).toEqual(["op"]);
    expect(landed({ chargeFundIds: [null, "res"] })).toEqual([]);
    expect(landed({ chargeFundIds: [] })).toEqual([]);
  });
  it("evidence that names no fund gives way to the next, unless it names another bank account", () => {
    // The bank feed account is no fund's and no pay-to's: the notice says where it was sent.
    expect(landed({ bankAccountId: "ba-other", noticePayToId: "pt-roof" })).toEqual(["roof"]);
    expect(landed({ bankAccountId: "ba-other", chargeFundIds: ["roof"] })).toEqual(["roof"]);
    // A pay-to on another bank account than the one the money reached says nothing.
    expect(landed({ bankAccountId: "ba-other", noticePayToId: "pt-res", chargeFundIds: ["res"] })).toEqual([]);
    // An archived pay-to no fund uses: the charges say.
    const payTos = [...base.payTos.filter((a) => a.id !== "pt-roof"), { id: "pt-old", bank_account: null, status: "archived" }, { id: "pt-roof", bank_account: null }];
    expect(landed({ payTos, noticePayToId: "pt-old", chargeFundIds: ["roof"] })).toEqual(["roof"]);
  });
  it("no pay-to accounts: Operating", () => {
    expect(landed({ payTos: [], funds: [{ id: "op" }, { id: "res" }], chargeFundIds: ["res"] })).toEqual([]);
  });
});
