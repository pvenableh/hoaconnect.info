/**
 * The payee key (docs/spec-bank-learner.md §2). Every payee here is made up.
 */
import { describe, expect, it } from "vitest";
import { payeeKey, payeeLabel, payeeOfRow, storedPayeeKey } from "#core/shared/bank/payee-key";
import { nameKey } from "#core/shared/bank/payment-names";

const KEYS: Array<[string, string]> = [
  // §2.2's worked examples
  ["SQ *GREENLEAF LAWN 0042 SPRINGFIELD IL", "greenleaf lawn"],
  ["SQ *GREENLEAF LAWN #118 SHELBYVILLEIL", "greenleaf lawn"],
  ["GREENLEAF LAWN CARE", "greenleaf lawn care"],
  ["ORIG CO NAME:RIVERTOWN WATER ORIG ID:9900112233 DESC DATE:120326", "rivertown water"],
  ["RIVERTOWN WATER UTIL 8005550142", "rivertown water util"],
  ["GOOGLE *ADS4455667788", "google ads"],
  ["GOOGLE WORKSPACE examplehoa.org", "google workspace examplehoa org"],
  ["PAYPAL *POOLPRO SUPPLY", "poolpro supply"],
  ["ZELLE TO MAPLE GATE REPAIR CONF# BACabc123xyz", "maple gate repair"],
  ["ONLINE TRANSFER TO CHK 1234 12/03", ""],
  ["MONTHLY SERVICE FEE", ""],
  ["SUMMIT PEST CONTROL INC", "summit pest control"],
  ["SQ *IL FORNO", "il forno"],
  // glued city and state
  ["TST* BLUE HERON CAFE SPRINGFIELDIL", "blue heron cafe"],
  ["CEDAR HARDWARE 0117 SAN DIEGO CA", "cedar hardware"],
  ["CEDAR HARDWARE #22 SAN DIEGOCA", "cedar hardware"],
  ["OAKWOOD POOL CHEM FAIRVIEW TX", "oakwood pool chem"],
  // trailing digits and ids
  ["BRIGHTSPARK ELECTRIC0099", "brightspark electric"],
  ["BRIGHTSPARK ELECTRIC 555-201-7788", "brightspark electric"],
  ["1203TO HILLSIDE PAVING", "to hillside paving"],
  ["24HR LOCKSMITH PRO", "locksmith pro"],
  ["1PASSWORD", "1password"],
  ["ACH DEBIT PURCHASE NORTHWIND INSURANCE", "northwind insurance"], // stacked prefixes, from the front
  ["DEBIT PURCHASE NORTHWIND INSURANCE 4411", "northwind insurance"],
  // processor prefixes
  ["CHECKCARD 1203 MEADOWBROOK NURSERY", "meadowbrook nursery"],
  ["POS STARLIGHT SIGNS", "starlight signs"],
  ["BILL PAY RIVERTOWN WATER", "rivertown water"],
  ["RECURRING PINECREST SOFTWARE", "pinecrest software"],
  ["STRIPE*HOAPORTAL", "hoaportal"],
  ["SP * WILLOW PAINT CO", "willow paint"],
  ["UNKNOWNPAY *GREENLEAF LAWN", "unknownpay greenleaf lawn"],
  // product prefixes stay apart
  ["INTUIT *QUICKBOOKS", "intuit quickbooks"],
  ["INTUIT *MAILCHIMP", "intuit mailchimp"],
  // tails
  ["LAWN.COM", "lawn"],
  ["HARBOR ROOFING LLC", "harbor roofing"],
  ["HARBOR ROOFING CORP W", "harbor roofing"],
  ["WWW CLEANSWEEP COM", "www cleansweep"],
  ["INTEREST PAYMENT", ""],
  ["REMOTE ONLINE DEPOSIT #1", ""],
];

describe("payeeKey (§2.1)", () => {
  it.each(KEYS)("%s → %s", (name, key) => {
    expect(payeeKey({ name })).toBe(key);
  });

  it("the label keys to the key, for every row above", () => {
    for (const [name] of KEYS) expect(nameKey(payeeLabel({ name }))).toBe(payeeKey({ name }));
  });

  it("two endings of one merchant give one key", () => {
    expect(payeeKey({ name: "SQ *GREENLEAF LAWN 0042 SPRINGFIELD IL" })).toBe(payeeKey({ name: "SQ *GREENLEAF LAWN #118 SHELBYVILLEIL" }));
    expect(payeeKey({ name: "BRIGHTSPARK ELECTRIC0099" })).toBe(payeeKey({ name: "BRIGHTSPARK ELECTRIC 555-201-7788" }));
  });

  it("a longer name and product prefixes stay apart", () => {
    expect(payeeKey({ name: "SQ *BLUE PINE" })).toBe("blue pine");
    expect(payeeKey({ name: "SQ *BLUE PINE NURSERY" })).toBe("blue pine nursery");
    expect(payeeKey({ name: "GOOGLE *ADS4455667788" })).not.toBe(payeeKey({ name: "GOOGLE WORKSPACE examplehoa.org" }));
    expect(payeeKey({ name: "INTUIT *QUICKBOOKS" })).not.toBe(payeeKey({ name: "INTUIT *MAILCHIMP" }));
  });

  it("never drops the tail down to nothing", () => {
    expect(payeeKey({ name: "SPRINGFIELD IL" })).toBe("springfield");
    expect(payeeKey({ name: "ACME INC" })).toBe("acme");
  });

  it("an empty payee falls back to the merchant field", () => {
    expect(payeeKey({ name: "MONTHLY SERVICE FEE", merchant: "Greenleaf Lawn" })).toBe("greenleaf lawn");
    expect(payeeKey({ name: null, merchant: "SQ *POOLPRO SUPPLY" })).toBe("poolpro supply");
    expect(payeeKey({ name: "", merchant: "" })).toBe("");
    expect(payeeKey({})).toBe("");
  });

  it("cuts a long key to 120 characters", () => {
    const name = Array.from({ length: 40 }, (_, i) => `WORD${String.fromCharCode(65 + (i % 26))}X`).join(" ");
    const key = payeeKey({ name });
    expect(key.length).toBeLessThanOrEqual(120);
    expect(key.length).toBeGreaterThan(100);
    expect(nameKey(payeeLabel({ name }))).toBe(key);
  });
});

describe("person rails (§2.1)", () => {
  it("Zelle, Venmo, Cash App and payment to are keyed and marked", () => {
    expect(payeeOfRow({ name: "ZELLE TO MAPLE GATE REPAIR CONF# BACabc123xyz" })).toEqual({ key: "maple gate repair", label: "MAPLE GATE REPAIR", rail: "person" });
    expect(payeeOfRow({ name: "VENMO PAYMENT TO JUNIPER HANDYMAN" }).rail).toBe("person");
    expect(payeeOfRow({ name: "CASH APP*FOXGLOVE CLEANING" }).rail).toBe("person");
    expect(payeeOfRow({ name: "PAYPAL *POOLPRO SUPPLY" }).rail).toBeNull();
    expect(payeeOfRow({ name: "SQ *GREENLEAF LAWN" }).rail).toBeNull();
  });
});

describe("ACH wording cut back to the company", () => {
  it.each([
    "Orig CO Name:Sample Gas Desc Date: CO Entry Descr:Bill Sec:PPD Ind Name:Maple Court",
    "Orig CO Name:Sample Gas Orig Desc Date: CO Entry Descr:Bill Sec:PPD Eed: Ind ID: Ind Name:Maple Court",
    "Orig CO Name:Sample Gas Desc Entry Descr:Bill",
    "Orig CO Name:Sample Gas Entry Descr:Bill",
    "Orig CO Name:Sample Gas Ind Name:Maple Court",
    "Orig CO Name:Sample Gas Desc:Bill Ind Ind Name:Maple Court",
    "ORIG CO NAME:SAMPLE GAS ORIG ID:9900 DESC DATE:10/25 CO ENTRY DESCR:BILL",
  ])("%s", (name) => expect(payeeKey({ name })).toBe("sample gas"));

  it("reads a stored ACH row again, and leaves any other stored key", () => {
    expect(storedPayeeKey({ name: "Orig CO Name:Sample Gas Ind Name:Maple Court", payee_key: "sample gas ind name maple court" })).toBe("sample gas");
    expect(storedPayeeKey({ name: "SOMETHING ELSE", payee_key: "kept as saved" })).toBe("kept as saved");
  });
});
