/**
 * Names on payments (docs/spec-bank-accounts.md §12): what a description is
 * reduced to, and that a suggestion needs the whole name.
 */
import { describe, expect, it } from "vitest";
import { isDay, nameInUse, nameKey, payeeOf, suggestParties, type PaymentNameFacts } from "../../core/shared/bank/payment-names";

const name = (id: string, over: Partial<PaymentNameFacts> & { name: string }): PaymentNameFacts => ({
  id, unit: null, vendor: null, start_date: null, end_date: null, key: nameKey(over.name), ...over,
});

describe("payeeOf", () => {
  it.each([
    ["Zelle payment from SUNRISE FLATS LLC 23274973682", "SUNRISE FLATS LLC"],
    ["Zelle payment from ANA STEFANOU TDP020KUTLLC", "ANA STEFANOU"],
    ["Zelle payment from Ana Stefanou Tdp021Ckv8Kw", "Ana Stefanou"],
    ["Zelle payment from GIL MORENO BACoowfxtkvg", "GIL MORENO"],
    ["Zelle payment from NINA L COSTA", "NINA L COSTA"],
    ["Zelle Payment To Maverick Lifts JPM99abc12de", "Maverick Lifts"],
    ["05/04 Online Payment 24581234567 To Vista Consulting LLC", "Vista Consulting LLC"],
    ["Online Payment 1234 To Touch Phones, Inc. 02/03", "Touch Phones, Inc."],
    ["ORIG CO NAME:WASTE HAULERS ORIG ID:9049038216 DESC DATE:250103 CO ENTRY DESCR:PAYMENT SEC:CCD TRACE#:021", "WASTE HAULERS"],
    ["CHIPS CREDIT VIA: CITIBANK N.A./0008 B/O: NO WORRY CAPITAL LLC C/O JO DOE FL 33139 REF: NBNF=OAK", "NO WORRY CAPITAL LLC"],
    ["CHIPS CREDIT VIA: CITIBANK N.A./0008 B/O: NO WORRY CAPITAL LLCC/O JO DOE REF: NBNF=OAK", "NO WORRY CAPITAL LLC"],
    ["Online ACH Payment 11186107076 To RedFire (_#######9649)", "RedFire"],
    ["Lawn Co", "Lawn Co"],
  ])("%s", (text, payee) => expect(payeeOf(text)).toBe(payee));

  it("a row that names nobody has no payee", () => {
    for (const t of ["REMOTE ONLINE DEPOSIT #          1", "DEPOSIT  ID NUMBER 12345", "Online Transfer to CHK ...1234 transaction#: 23298599557", "DOMESTIC INCOMING WIRE FEE", "CHECK 1042", "", "LLC"])
      expect(payeeOf(t), t).toBeNull();
    expect(payeeOf(null)).toBeNull();
  });

  it("a surname is never taken for a reference", () => {
    expect(payeeOf("Zelle payment from John Featherstone")).toBe("John Featherstone");
    expect(payeeOf("Zelle payment from John Baccigaluppi")).toBe("John Baccigaluppi");
  });
});

describe("nameKey", () => {
  it("capitals, punctuation, accents and the bank's wrapping don't matter", () => {
    const k = nameKey("Sunrise Flats LLC");
    for (const v of ["SUNRISE FLATS LLC", "Sunrise Flats, L.L.C.", "Zelle payment from SUNRISE FLATS LLC 23274973682"]) expect(nameKey(v), v).toBe(k);
    expect(nameKey("Peña & Sons")).toBe(nameKey("PENA AND SONS"));
  });
  it("a different whole name is a different key", () => {
    expect(nameKey("Sunrise Flats LLC")).not.toBe(nameKey("Sunrise Flats"));
    expect(nameKey("Nina L Costa")).not.toBe(nameKey("Nina L Costa PA"));
  });
});

describe("suggestParties", () => {
  const names = [
    name("n1", { unit: "u308", name: "Sunrise Flats LLC", end_date: "2027-06-01" }),
    name("n2", { unit: "u308", name: "New Name LLC", start_date: "2027-06-01" }),
    name("n3", { vendor: "v1", name: "Florida Power and Light" }),
    name("n4", { vendor: "v2", name: "Vista Consulting LLC" }),
  ];
  const on = (n: string, date = "2026-01-02", merchant: string | null = null) => suggestParties({ name: n, merchant, date }, names).map((s) => s.id);

  it("suggests the unit for any wording of its name", () => {
    expect(on("Zelle payment from SUNRISE FLATS LLC 23274973682")).toEqual(["u308"]);
    expect(on("Something else", "2026-01-02", "Florida Power & Light")).toEqual(["v1"]);
  });
  it("one shared word is never a match", () => {
    expect(on("Online Payment 1 To Vista Consulting LLC")).toEqual(["v2"]);
    expect(on("Zelle payment to Florida Garage Door 23274973682")).toEqual([]);
    expect(on("ORIG CO NAME:SOUTH FLORIDA TE ORIG ID:1")).toEqual([]);
  });
  it("only names in use that day, with the changeover day in both", () => {
    expect(on("SUNRISE FLATS LLC", "2027-06-01")).toEqual(["u308"]);
    expect(on("SUNRISE FLATS LLC", "2027-06-02")).toEqual([]);
    expect(on("NEW NAME LLC", "2027-05-31")).toEqual([]);
    expect(on("NEW NAME LLC", "2027-06-01")).toEqual(["u308"]);
    expect(nameInUse({ start_date: null, end_date: null }, "1999-01-01")).toBe(true);
  });
  it("offers every unit that shares a name, once each", () => {
    const two = [...names, name("n5", { unit: "u202", name: "Sunrise Flats LLC" }), name("n6", { unit: "u202", name: "SUNRISE FLATS LLC" })];
    expect(suggestParties({ name: "Sunrise Flats LLC", date: "2026-01-02" }, two).map((s) => s.id)).toEqual(["u308", "u202"]);
  });
  it("a row that names nobody suggests nothing", () => expect(on("REMOTE ONLINE DEPOSIT # 1")).toEqual([]));
});

it("isDay", () => {
  expect(isDay("2026-02-28")).toBe(true);
  for (const v of ["2026-02-30", "2026-2-3", "", null, 5]) expect(isDay(v)).toBe(false);
});
