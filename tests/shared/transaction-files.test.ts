/** Who sees a file on a past payment (docs/spec-transaction-files.md §2). */
import { describe, expect, it } from "vitest";
import { namesMember, ownersMaySee, ownersSeeDefault, paymentWords, type FileRowFacts } from "#core/shared/bank/transaction-files";

const row = (over: Partial<FileRowFacts> = {}, line: Record<string, unknown> = {}): FileRowFacts => ({
  amount: -250, name: "ACME PLUMBING", unit: null, lines: [{ kind: "expense", category: "maintenance", vendor: "v1", unit: null, ...line }], ...over,
});
const on = (kind: any, rows: FileRowFacts[]) => ownersSeeDefault(kind, rows, ["jane smith"]).on;

describe("how the owners' switch starts", () => {
  it("is on for a vendor's invoice or receipt", () => {
    expect(on("invoice", [row()])).toBe(true);
    expect(on("receipt", [row()])).toBe(true);
  });
  it("is off for a check image and another document, whatever the payment", () => {
    expect(on("check", [row()])).toBe(false);
    expect(on("other", [row()])).toBe(false);
  });
  it("is off for a home's money, legal bills and a resident paid back", () => {
    expect(on("invoice", [row({ amount: 250 })])).toBe(false);
    expect(on("invoice", [row({ unit: "u1" })])).toBe(false);
    expect(on("invoice", [row({}, { kind: "owner_refund" })])).toBe(false);
    expect(on("invoice", [row({}, { category: "professional" })])).toBe(false);
    expect(on("receipt", [row({ name: "Zelle payment to Smith, Jane 123" })])).toBe(false);
    expect(on("receipt", [row({}, { vendor: null })])).toBe(false);
  });
  it("is off when any one of its payments is private, or it has none", () => {
    expect(on("invoice", [row(), row({}, { category: "professional" })])).toBe(false);
    expect(on("invoice", [])).toBe(false);
  });
  it("needs a first and a last name to call a payee a member", () => {
    expect(namesMember("SMITH ROOFING", ["jane smith"])).toBe(false);
    expect(namesMember("ZELLE JOSÉ PEÑA", ["jose pena"])).toBe(true);
    expect(namesMember("CHER", ["cher"])).toBe(false);
  });
});

describe("what owners may open", () => {
  const shared = new Set(["2026-01"]);
  const at = (month: string, fund: string | null = null) => ({ month, funds: [fund] });
  it("is a file switched on, with every payment in a shared month and a fund they see", () => {
    expect(ownersMaySee(true, [at("2026-01", "op")], shared, new Set())).toBe(true);
    expect(ownersMaySee(false, [at("2026-01")], shared, new Set())).toBe(false);
    expect(ownersMaySee(true, [at("2026-01"), at("2026-02")], shared, new Set())).toBe(false);
    expect(ownersMaySee(true, [at("2026-01", "secret")], shared, new Set(["secret"]))).toBe(false);
    expect(ownersMaySee(true, [], shared, new Set())).toBe(false);
  });
  it("says what it was for without a person, a home or the bank's words", () => {
    expect(paymentWords([{ kind: "expense", category: "maintenance" }])).toBe("Repairs and maintenance");
    expect(paymentWords([{ kind: "owner_payment", category: "dues" }])).toBe("Payment from a home");
    expect(paymentWords([])).toBe("Not labelled yet");
  });
});
