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
  it("no pay-to accounts: Operating", () => {
    expect(landed({ payTos: [], funds: [{ id: "op" }, { id: "res" }], chargeFundIds: ["res"] })).toEqual([]);
  });
});
