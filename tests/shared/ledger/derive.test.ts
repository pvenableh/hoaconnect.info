import { describe, expect, it } from "vitest";
import { deriveLedger, planPosting, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { expectBalanced } from "./helpers";

const base = (): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-06-20",
  mode: "test",
  bankAccounts: [
    { id: "OPB", fund: "OP", receives_payments: true },
    { id: "RSB", fund: "RS" },
  ],
  charges: [
    { id: "c1", status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-05-01", request_type: "monthly_dues" },
    { id: "c2", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-06-01", request_type: "monthly_dues" },
    { id: "c3", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-07-01", request_type: "monthly_dues" },
    { id: "c4", status: "draft", member: "m1", unit: "u1", fund: "OP", amount: 50, due_date: "2026-05-01", request_type: "late_fee" },
  ],
  transactions: [
    { id: "t1", status: "succeeded", method: "zelle", received_on: "2026-05-10" },
    { id: "t2", status: "succeeded", method: "online", received_on: "2026-06-05", convenience_fee: 3, stripe_fee: 1 },
    { id: "t3", status: "pending", method: "online", received_on: "2026-06-06" },
    { id: "t4", status: "succeeded", method: "check", received_on: "2026-06-08", deposit: "d1" },
    { id: "t5", status: "succeeded", method: "zelle", received_on: "2026-06-10" },
  ],
  allocations: [
    { id: "a1", kind: "payment", amount: 340, date: "2026-05-10", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" },
    { id: "a2", kind: "payment", amount: 340, date: "2026-06-05", transaction: "t2", payment_request: "c2", fund: "OP", member: "m1" },
    { id: "a3", kind: "payment", amount: 340, date: "2026-06-06", transaction: "t3", payment_request: "c3", fund: "OP", member: "m1" },
    { id: "a4", kind: "credit", amount: 100, date: "2026-06-08", transaction: "t4", payment_request: null, fund: "RS", member: "m1" },
    { id: "a5", kind: "payment", amount: 340, date: "2026-06-10", transaction: "t5", payment_request: "c3", fund: "OP", member: "m1" },
  ],
  expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }, { id: "e2", status: "draft", amount: 9 }],
  transfers: [{ id: "x1", status: "done", kind: "fund_move", from_fund: "OP", to_fund: "RS", amount: 200, date: "2026-06-12" }],
  deposits: [{ id: "d1", status: "closed", deposit_date: "2026-06-09", bank_account: "OPB" }],
});

const store = (entries: ReturnType<typeof deriveLedger>["entries"]): StoredEntry[] =>
  entries.map((e, i) => ({ id: `s${i}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));

describe("deriveLedger", () => {
  it("posts what has happened, and every entry balances per fund", () => {
    const { entries, gaps } = deriveLedger(base());
    expect(gaps).toEqual([]);
    const keys = entries.map((e) => e.source_key);
    // c1, c2 fell due; c3 not yet; c4 is a draft.
    expect(keys).toContain("L1:payment_requests:c1");
    expect(keys).toContain("L1:payment_requests:c2");
    expect(keys.some((k) => k.includes("c3") || k.includes("c4"))).toBe(false);
    // t3 pending posts nothing; t5 is paid ahead (G9) on c3.
    expect(keys.some((k) => k.endsWith(":t3"))).toBe(false);
    const t5 = entries.find((e) => e.source_key === "L7:payment_transactions:t5")!;
    expect(t5.lines.map((l) => l.account).sort()).toEqual(["1000", "2100"]);
    expect(keys).toContain("L4:payment_transactions:t2");
    expect(keys).toContain("L6:payment_deposits:d1");
    expect(keys).toContain("L18:payment_expenses:e1");
    expect(keys).toContain("L20:fund_transfers:x1");
    entries.forEach((e) => expectBalanced(e));
  });

  it("posts a charge's G9 line when it was paid before it fell due", () => {
    const input = base();
    input.today = "2026-07-02";
    const c3 = deriveLedger(input).entries.find((e) => e.source_key === "L1:payment_requests:c3")!;
    expect(c3.lines.map((l) => [l.account, l.amount_cents])).toEqual([["1100", 34000], ["4000", -34000], ["2100", 34000], ["1100", -34000]]);
  });
});

describe("planPosting", () => {
  it("writes everything once, then nothing the second time", () => {
    const { entries } = deriveLedger(base());
    const first = planPosting(entries, [], { today: "2026-06-20" });
    expect(first.write).toHaveLength(entries.length);
    const second = planPosting(entries, store(first.write), { today: "2026-06-20" });
    expect(second.write).toEqual([]);
  });

  it("reverses and reposts a source that changed, never editing the stored entry", () => {
    const { entries } = deriveLedger(base());
    const stored = store(planPosting(entries, [], { today: "2026-06-20" }).write);
    const changed = base();
    changed.expenses[0]!.amount = 450;
    const plan = planPosting(deriveLedger(changed).entries, stored, { today: "2026-06-21" });
    expect(plan.write.map((e) => [e.kind, e.source_key])).toEqual([
      ["reversal", "rev:L18:payment_expenses:e1:1"],
      ["event", "L18:payment_expenses:e1~1"],
    ]);
    expect(plan.write[0]!.reverses_key).toBe("L18:payment_expenses:e1");
    plan.write.forEach((e) => expectBalanced(e));
    // Applying it, then planning again, settles.
    const after = [...stored, ...plan.write.map((e, i) => ({ id: `n${i}`, source_key: e.source_key, kind: e.kind, period: e.period, reverses: e.reverses_key === "L18:payment_expenses:e1" ? "s" + stored.findIndex((s) => s.source_key === e.reverses_key) : null, lines: e.lines }))];
    expect(planPosting(deriveLedger(changed).entries, after, { today: "2026-06-21" }).write).toEqual([]);
  });

  it("reverses a stored entry whose source is gone only when asked (the rebuild)", () => {
    const { entries } = deriveLedger(base());
    const stored = store(planPosting(entries, [], { today: "2026-06-20" }).write);
    const gone = base();
    gone.expenses = [];
    const d = deriveLedger(gone).entries;
    expect(planPosting(d, stored, { today: "2026-06-21" }).write).toEqual([]);
    expect(planPosting(d, stored, { today: "2026-06-21", reverseMissing: true }).write.map((e) => e.source_key)).toEqual(["rev:L18:payment_expenses:e1:1"]);
  });
});

describe("planRebuild", () => {
  const stored = (entries: ReturnType<typeof deriveLedger>["entries"], period?: string): StoredEntry[] =>
    entries.map((e, i) => ({ id: `s${i}`, source_key: e.source_key, kind: e.kind, period: period ?? e.period, lines: e.lines }));

  it("plans nothing when the ledger already equals the derivation (twice gives the same ledger)", async () => {
    const { planRebuild } = await import("#core/shared/ledger/books/derive");
    const { entries } = deriveLedger(base());
    const first = planRebuild(entries, [], new Set());
    expect(first.write).toHaveLength(entries.length);
    expect(first.write.every((e) => e.made_by === "rebuild")).toBe(true);
    const again = planRebuild(entries, stored(first.write), new Set());
    expect(again).toEqual({ remove: [], write: [], refused: [] });
  });

  it("keeps a correction on its edit day, and writes a source once when it changed again since", async () => {
    const { planRebuild } = await import("#core/shared/ledger/books/derive");
    const { entries } = deriveLedger(base());
    const changed = base();
    changed.expenses[0]!.amount = 450;
    const st = store(planPosting(entries, [], { today: "2026-06-20" }).write);
    const withRevision = [...st, ...planPosting(deriveLedger(changed).entries, st, { today: "2026-06-21" }).write.map((e, i) => ({ id: `r${i}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }))];
    expect(planRebuild(deriveLedger(changed).entries, withRevision, new Set())).toEqual({ remove: [], write: [], refused: [] });
    changed.expenses[0]!.amount = 425;
    const plan = planRebuild(deriveLedger(changed).entries, withRevision, new Set());
    expect(plan.remove).toHaveLength(3); // the first entry, its reversal and the revision
    expect(plan.write.map((e) => [e.source_key, e.entry_date, e.lines[0]!.amount_cents])).toEqual([["L18:payment_expenses:e1", "2026-06-02", 42500]]);
  });

  it("refuses, changing nothing, when a signed-off month would change", async () => {
    const { planRebuild } = await import("#core/shared/ledger/books/derive");
    const { entries } = deriveLedger(base());
    const changed = base();
    changed.expenses[0]!.amount = 450;
    const plan = planRebuild(deriveLedger(changed).entries, stored(entries), new Set(["2026-06"]));
    expect(plan.refused.map((r) => [r.period, r.source_key])).toEqual([["2026-06", "L18:payment_expenses:e1"]]);
    expect(plan.remove).toEqual([]);
    expect(plan.write).toEqual([]);
  });

  it("leaves a signed-off month alone and rebuilds the open ones", async () => {
    const { planRebuild } = await import("#core/shared/ledger/books/derive");
    const { entries } = deriveLedger(base());
    const may = entries.filter((e) => e.period === "2026-05");
    const plan = planRebuild(entries, stored(may), new Set(["2026-05"]));
    expect(plan.refused).toEqual([]);
    expect(plan.write.every((e) => e.period !== "2026-05")).toBe(true);
    expect(plan.write.length).toBe(entries.length - may.length);
  });
});

describe("credit memos (L14)", () => {
  it("posts Dr 4900 / Cr 1100 with no cash, even though a credit memo is not counted money", () => {
    const i = base();
    i.transactions.push({ id: "tm", status: "succeeded", method: "credit_memo", received_on: "2026-06-15" });
    i.allocations.push({ id: "am", kind: "payment", amount: 40, date: "2026-06-15", transaction: "tm", payment_request: "c2", fund: "OP", member: "m1" });
    const e = deriveLedger(i).entries.find((x) => x.source_key === "L14:payment_transactions:tm")!;
    expect(e.lines.map((l) => [l.account, l.amount_cents])).toEqual([["4900", 4000], ["1100", -4000]]);
    expectBalanced(e);
  });
});

describe("old online payments with no method", () => {
  it("read as online (Stripe), posting L4 with the fee lines", () => {
    const i = base();
    i.transactions = [{ id: "t9", status: "succeeded", method: null, received_on: "2026-06-05", convenience_fee: 3, stripe_fee: 1 }];
    i.allocations = [{ id: "a9", kind: "payment", amount: 340, date: "2026-06-05", transaction: "t9", payment_request: "c2", fund: "OP", member: "m1" }];
    const r = deriveLedger(i);
    expect(r.gaps).toEqual([]);
    expect(r.entries.map((e) => e.source_key)).toContain("L4:payment_transactions:t9");
  });
});
