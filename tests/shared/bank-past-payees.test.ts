/**
 * Past rows by payee, the bank's own words, refunds and the pack's newer names
 * (docs/spec-bank-history-import.md F6, F14, F18). Every name is made up.
 */
import { describe, expect, it } from "vitest";
import { groupByPayee, isStillToExplain } from "#core/shared/bank/past-payees";
import { yearSummary, type SummaryInput } from "#core/shared/bank/past-summary";
import { payeeKey } from "#core/shared/bank/payee-key";
import { bankOwnKind, needsVendor, ownerPaymentDefaults, suggestLines } from "#core/shared/bank/row-lines";
import { packCategory } from "#core/shared/bank/vendor-pack";

const row = (id: string, amount: number, name: string, suggestion: any = null) => ({ id, name, amount, lines: [], payeeKey: payeeKey({ name }), suggestion });
const sugg = (vendor: string) => ({ kind: "expense", category: "utilities", vendor });

describe("groupByPayee", () => {
  it("groups people and bill payments, most rows first, and leaves out transfers and nameless rows", () => {
    const groups = groupByPayee([
      row("a", 500, "Zelle payment from TESSA MOORHEN 20000000001"),
      row("b", -80, "Online Payment 1 To Sample Locksmith 01/12"),
      row("c", -90, "Online Payment 2 To Sample Locksmith 02/12"),
      row("d", -100, "Online Transfer to MMA ...2222 transaction#: 9 01/05"),
      row("e", 900, "REMOTE ONLINE DEPOSIT #          1"),
      row("f", 1.25, "INTEREST PAYMENT"),
      row("g", -35, "DOMESTIC OUTGOING WIRE FEE"),
      { ...row("h", -80, "Online Payment 3 To Sample Locksmith 03/12"), lines: [{}] },
    ]);
    expect(groups.map((g) => [g.id, g.rowIds, g.totalCents])).toEqual([
      ["out|sample locksmith", ["b", "c"], 17000],
      ["in|tessa moorhen", ["a"], 50000],
      ["bank|fee", ["g"], 3500],
      ["bank|interest", ["f"], 125],
    ]);
  });

  it("keeps a suggestion only when every row has the same one", () => {
    const one = groupByPayee([row("a", -5, "Sample Waste", sugg("v1")), row("b", -6, "Sample Waste", sugg("v1"))]);
    expect(one[0]!.suggestion).toMatchObject({ vendor: "v1" });
    expect(groupByPayee([row("a", -5, "Sample Waste", sugg("v1")), row("b", -6, "Sample Waste", sugg("v2"))])[0]!.suggestion).toBeNull();
  });

  it("is one answer when a sender's home pays dues and an assessment, and two for two expense categories", () => {
    const owed = (category: string) => ({ kind: "owner_payment", unit: "u1", category });
    expect(groupByPayee([row("a", 5, "Tessa Moorhen", owed("dues")), row("b", 6, "Tessa Moorhen", owed("assessment"))])[0]!.suggestion).toMatchObject({ unit: "u1" });
    const spent = (category: string) => ({ kind: "expense", category, vendor: "v1" });
    expect(groupByPayee([row("a", -5, "Sample Waste", spent("utilities")), row("b", -6, "Sample Waste", spent("maintenance"))])[0]!.suggestion).toBeNull();
  });
});

describe("the bank's own words", () => {
  it("knows interest and fees, and not a company's payment that says fee", () => {
    expect(bankOwnKind("INTEREST PAYMENT", 125)).toBe("bank_interest");
    expect(bankOwnKind("MONTHLY SERVICE FEE", -1500)).toBe("bank_fee");
    expect(bankOwnKind("ORIG CO NAME:SAMPLE CO PERMIT FEE", -1500)).toBeNull();
    expect(bankOwnKind("Zelle payment to Sample Person fee", -1500)).toBeNull();
    expect(bankOwnKind("Coffee Supply", -500)).toBeNull();
    expect(suggestLines({ amountCents: 125, name: "INTEREST PAYMENT" }, {})).toEqual([expect.objectContaining({ kind: "bank_interest", suggestedFrom: "pack", suggestedReason: "The bank's own words" })]);
  });

  it("the pack knows the newer national and Florida names", () => {
    const ach = (co: string) => packCategory(payeeKey({ name: `ORIG CO NAME:${co} ORIG ID:9000000001` }));
    for (const co of ["BREEZELINE", "COMCAST CABLE", "XFINITY", "SPECTRUM", "AT&T", "TECO PEOPLES GAS", "FLORIDA CITY GAS"]) expect(ach(co)).toBe("utilities");
    for (const co of ["OTIS ELEVATOR CO", "KONE INC", "SCHINDLER ELEVATOR", "TK ELEVATOR CORP"]) expect(ach(co)).toBe("maintenance");
    expect(ach("CITIZENS PROPERTY")).toBe("insurance");
  });
});

describe("a refund in the year's summary", () => {
  it("is a line of its own under money in", () => {
    const summary = yearSummary({
      year: 2025, startMonth: 1, startDate: "2026-01-01", accounts: [], statements: [], funds: [], units: [],
      rows: [{ id: "a", accountId: "x", date: "2025-03-01", cents: 500, name: "Back", lines: [{ kind: "expense", cents: 500, category: "utilities", fundId: null, unitId: null, confirmed: true, forMonths: null }] }],
    } as unknown as SummaryInput);
    expect(summary.in).toEqual([expect.objectContaining({ key: "refund:utilities", label: "Refunds: Utilities", cents: 500 })]);
  });
});

describe("isStillToExplain", () => {
  it("keeps what the bank gives no name for, and what a person could not explain", () => {
    expect(isStillToExplain(row("e", 900, "REMOTE ONLINE DEPOSIT #          1"))).toBe(true);
    expect(isStillToExplain(row("w", -40, "WITHDRAWAL 03/02"))).toBe(true);
    for (const r of [
      row("s", 900, "REMOTE ONLINE DEPOSIT #          1", { kind: "owner_payment" }),
      row("z", 500, "Zelle payment from TESSA MOORHEN"),
      row("t", -100, "Online Transfer to MMA ...4444 transaction#: 9 01/05"),
      row("f", -35, "DOMESTIC OUTGOING WIRE FEE"),
      { ...row("l", 900, "REMOTE ONLINE DEPOSIT #          1"), lines: [{ kind: "not_ours" }] },
    ]) expect(isStillToExplain(r), r.id).toBe(false);
    expect(isStillToExplain({ ...row("u", 500, "Zelle payment from TESSA MOORHEN"), lines: [{ kind: "unexplained" }] })).toBe(true);
  });
});

describe("what a suggestion is saved with", () => {
  const line = { amountCents: 100, kind: "owner_payment" as const, unitId: "u1" };

  it("fills an owner payment's category and fund from its account, and leaves what is said", () => {
    expect(ownerPaymentDefaults(line, { fundId: "op", fundKind: "operating" })).toMatchObject({ category: "dues", fundId: "op" });
    expect(ownerPaymentDefaults(line, { fundId: "sa", fundKind: "special_assessment" })).toMatchObject({ category: "assessment", fundId: "sa" });
    expect(ownerPaymentDefaults({ ...line, category: "late_fee", fundId: "res" }, { fundId: "op", fundKind: "operating" })).toMatchObject({ category: "late_fee", fundId: "res" });
    expect(ownerPaymentDefaults({ amountCents: -100, kind: "expense" as const }, { fundId: "op", fundKind: "operating" })).not.toHaveProperty("fundId");
  });

  it("asks for a vendor on a guessed expense, not on one a person answered", () => {
    expect(needsVendor({ kind: "expense", suggestedFrom: "pack" })).toBe(true);
    expect(needsVendor({ kind: "expense", vendor: "v1", suggestedFrom: "pack" })).toBe(false);
    expect(needsVendor({ kind: "expense", suggestedFrom: "same_payee" })).toBe(false);
    expect(needsVendor({ kind: "bank_fee", suggestedFrom: "pack" })).toBe(false);
  });
});
