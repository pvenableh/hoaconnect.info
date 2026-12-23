/** G4 (S10): a Zelle, ACH or wire posts to the bank account it landed in, not to today's `receives_payments` account. */
import { describe, expect, it } from "vitest";
import { deriveLedger, planPosting, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { deriveAll } from "#core/shared/ledger/books/derive-more";
import { expectBalanced } from "./helpers";

const input = (over: Partial<DeriveInput> = {}, receives = "OPB"): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-06-30",
  mode: "test",
  bankAccounts: ["OPB", "OPX", "RSB"].map((id) => ({ id, fund: id === "RSB" ? "RS" : "OP", receives_payments: id === receives })),
  charges: [{ id: "c1", status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-06-01", request_type: "monthly_dues" }],
  transactions: [{ id: "t1", status: "succeeded", method: "zelle", received_on: "2026-06-10" }],
  allocations: [{ id: "a1", kind: "payment", amount: 340, date: "2026-06-10", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }],
  expenses: [],
  transfers: [],
  deposits: [],
  ...over,
});
const tx = (over: Record<string, unknown>) => [{ id: "t1", status: "succeeded", method: "zelle", received_on: "2026-06-10", ...over }];
const banksOf = (i: DeriveInput) => {
  const r = deriveLedger(i);
  expect(r.gaps).toEqual([]);
  r.entries.forEach((e) => expectBalanced(e));
  return r.entries.flatMap((e) => e.lines).filter((l) => l.account === "1000").map((l) => [l.bank_account, l.amount_cents]);
};

describe("G4 the bank account a payment landed in", () => {
  it("changing which account receives payments moves nothing already booked", () => {
    const before = deriveLedger(input({}, "OPB")).entries;
    const stored: StoredEntry[] = before.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date, lines: e.lines }));
    for (const now of ["OPX", "RSB", "none"]) expect(planPosting(deriveLedger(input({}, now)).entries, stored, { today: "2026-06-30", reverseMissing: true }).write).toEqual([]);
  });

  it("the bank row it was recorded from says where it landed", () => {
    expect(banksOf(input({ transactions: tx({ dedupe_key: "bank_row:br1:1" }), landed: { bankRows: [{ id: "br1", account: "OPX" }] } }))).toEqual([["OPX", 34000]]);
  });

  it("a payment recorded from a bank row sits in a deposit too: the bank takes the money once", () => {
    const i = input({ transactions: tx({ deposit: "d1" }), deposits: [{ id: "d1", status: "closed", closed_at: "2026-06-10", bank_account: "OPX" }] });
    expect(banksOf(i)).toEqual([["OPX", 34000]]);
    expect(deriveLedger(i).entries.some((e) => e.lines.some((l) => l.account === "1050"))).toBe(false);
  });

  it("then the pay-to on the notice it answered, then its charges' own pay-to, then Operating's first account", () => {
    const payTos = [{ id: "p1", bank_account: "OPX", is_default: true }, { id: "p2", bank_account: "RSB" }];
    expect(banksOf(input({ landed: { payTos, notices: [{ transaction: "t1", pay_to: "p2" }] } }))).toEqual([["RSB", 34000]]);
    expect(banksOf(input({ landed: { payTos, funds: [{ id: "OP", pay_to: null }] } }))).toEqual([["OPX", 34000]]);
    expect(banksOf(input({}, "RSB"))).toEqual([["OPB", 34000]]);
  });

  it("a hidden account is a listed gap, not a move to another account", () => {
    const r = deriveLedger(input({ transactions: tx({ dedupe_key: "bank_row:br1:1" }), landed: { bankRows: [{ id: "br1", account: "hidden" }] } }));
    expect(r.gaps.map((g) => g.rule)).toEqual(["L7"]);
  });

  it("a refund leaves the account the payment landed in", () => {
    const i = input({ transactions: tx({ dedupe_key: "bank_row:br1:1" }), landed: { bankRows: [{ id: "br1", account: "OPX" }] } });
    i.allocations = [...i.allocations, { id: "r1", kind: "refund", amount: -340, date: "2026-06-12", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }];
    const l11 = deriveAll(i, { payments: {} }).entries.find((e) => e.rule === "L11")!;
    expect(l11.lines.find((l) => l.account === "1000")).toMatchObject({ bank_account: "OPX", amount_cents: -34000 });
  });
});

describe("call 43: a direct payment keeps the account it was first posted to", () => {
  const payTos = (bank: string) => [{ id: "p1", bank_account: bank, is_default: true }];
  const landed = (bank: string) => ({ payTos: payTos(bank), funds: [{ id: "OP", pay_to: "p1" }] });

  it("reports the account to save when none is stored, and nothing once it is stored", () => {
    const r = deriveAll(input({ landed: landed("OPX") }));
    expect(r.landedStore).toEqual([{ transaction: "t1", bank_account: "OPX" }]);
    const kept = deriveAll(input({ transactions: tx({ landed_bank_account: "OPX" }), landed: landed("OPX") }));
    expect(kept.landedStore).toEqual([]);
  });

  it("changing the pay-to's bank account, or the receiving setting, no longer moves an old payment", () => {
    const stored = tx({ landed_bank_account: "OPB" });
    expect(banksOf(input({ transactions: stored, landed: landed("OPX") }, "OPX"))).toEqual([["OPB", 34000]]);
    expect(banksOf(input({ transactions: stored, landed: landed("RSB") }, "RSB"))).toEqual([["OPB", 34000]]);
  });

  it("a new payment (nothing stored) uses the new setting", () => {
    expect(banksOf(input({ landed: landed("OPX") }))).toEqual([["OPX", 34000]]);
  });

  it("a deliberate correction (a record of where it really went) beats the stored account, and is saved", () => {
    const i = input({ transactions: tx({ landed_bank_account: "OPB", dedupe_key: "bank_row:br1:1" }), landed: { bankRows: [{ id: "br1", account: "OPX" }] } });
    expect(banksOf(i)).toEqual([["OPX", 34000]]);
    expect(deriveAll(i).landedStore).toEqual([{ transaction: "t1", bank_account: "OPX" }]);
  });

  it("a rebuild is stable: with the account stored, a later setting change writes nothing", () => {
    const first = deriveAll(input({ transactions: tx({ landed_bank_account: "OPB" }), landed: landed("OPB") }, "OPB")).entries;
    const stored: StoredEntry[] = first.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date, lines: e.lines }));
    const later = deriveAll(input({ transactions: tx({ landed_bank_account: "OPB" }), landed: landed("RSB") }, "RSB")).entries;
    expect(planPosting(later, stored, { today: "2026-06-30", reverseMissing: true }).write).toEqual([]);
  });
});
