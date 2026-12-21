import { describe, it, expect } from "vitest";
import { cleanZelleAddress, detailsChanged, memoFor, payToOfFund } from "#core/shared/payments/pay-to";

const accounts = [{ id: "def", is_default: true }, { id: "roof" }, { id: "old", status: "archived" }];

describe("pay-to", () => {
  it("fund's account, then the default, then none", () => {
    expect(payToOfFund({ pay_to: "roof" }, accounts)?.id).toBe("roof");
    expect(payToOfFund({ pay_to: "old" }, accounts)?.id).toBe("def");
    expect(payToOfFund(null, accounts)?.id).toBe("def");
    expect(payToOfFund({ pay_to: null }, [{ id: "x" }])).toBeNull();
  });

  it("fills the memo with the units", () => {
    expect(memoFor({}, ["4B"])).toBe("Unit 4B");
    expect(memoFor({}, ["4A", "4B"])).toBe("Unit 4A, 4B");
    expect(memoFor({}, [])).toBe("");
    expect(memoFor({ memo: "Dues for Apt {unit}" }, [])).toBe("Dues for");
  });

  it("cleans a Zelle email or US phone", () => {
    expect(cleanZelleAddress(" dues@x.test ")).toBe("dues@x.test");
    expect(cleanZelleAddress("+1 305.555.0142")).toBe("(305) 555-0142");
    expect(cleanZelleAddress("555-0142")).toBeNull();
    expect(cleanZelleAddress("dues")).toBeNull();
  });

  it("names the details a member sends by", () => {
    expect(detailsChanged({ zelle_address: "a@x.test" }, { zelle_address: "b@x.test", name: "n" } as any)).toEqual(["Zelle address"]);
    expect(detailsChanged(null, { check_payee: "Lenox", memo: null })).toEqual(["check payee"]);
  });
});
