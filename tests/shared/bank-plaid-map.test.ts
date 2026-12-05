import { describe, expect, it } from "vitest";
import { applySyncPage, flipSign, toAccountDraft, toTransactionDraft, type PlaidTransaction } from "#core/shared/bank/plaid-map";

const accountIds = new Map([["plaid-chk", "acct-1"], ["plaid-sav", "acct-2"]]);
const tx = (over: Partial<PlaidTransaction> = {}): PlaidTransaction => ({
  transaction_id: "t1",
  account_id: "plaid-chk",
  amount: 12.34,
  date: "2026-12-06",
  name: "ACH Debit Landscaping",
  merchant_name: "Green Lawns",
  pending: false,
  pending_transaction_id: null,
  personal_finance_category: { primary: "GENERAL_SERVICES" },
  ...over,
});

describe("toTransactionDraft / toAccountDraft", () => {
  it("flips Plaid's sign: money out is negative, money in positive, to the cent", () => {
    expect(toTransactionDraft(tx({ amount: 12.34 }), accountIds)!.amount).toBe(-12.34);
    expect(toTransactionDraft(tx({ amount: -4310 }), accountIds)!.amount).toBe(4310);
    expect(flipSign(0.1 + 0.2)).toBe(-0.3);
    expect(Object.is(flipSign(0), 0)).toBe(true);
  });

  it("maps the fields and trims names to the columns", () => {
    const d = toTransactionDraft(
      tx({ name: `  ${"N".repeat(250)}  `, merchant_name: "M".repeat(130), personal_finance_category: { primary: "C".repeat(90) }, date: "2026-12-06T00:00:00Z" }),
      accountIds,
    )!;
    expect(d).toMatchObject({ account: "acct-1", external_id: "t1", pending_external_id: null, date: "2026-12-06", pending: false });
    expect(d.name).toHaveLength(200);
    expect(d.merchant).toHaveLength(120);
    expect(d.category_hint).toHaveLength(80);
    expect(toTransactionDraft(tx({ name: "   ", merchant_name: null, personal_finance_category: null }), accountIds)).toMatchObject({ name: null, merchant: null, category_hint: null });
  });

  it("skips a row on an account the org does not have", () => {
    expect(toTransactionDraft(tx({ account_id: "plaid-card" }), accountIds)).toBeNull();
  });

  it("maps an account, balances in dollars", () => {
    expect(
      toAccountDraft({ account_id: "plaid-sav", name: "Reserve savings", mask: "56789", subtype: "savings", type: "depository", balances: { current: 50000.005, available: null } }),
    ).toEqual({ external_id: "plaid-sav", name: "Reserve savings", mask: "5678", subtype: "savings", balance_current: 50000.01, balance_available: null });
    expect(toAccountDraft({ account_id: "x", official_name: "Official", type: "depository" })).toMatchObject({ name: "Official", subtype: "depository", balance_current: null });
  });
});

describe("applySyncPage", () => {
  it("creates new rows and updates modified ones", () => {
    const w = applySyncPage(new Map([["t2", "row-2"]]), { added: [tx()], modified: [tx({ transaction_id: "t2", amount: 5 })], removed: [] }, accountIds);
    expect(w.creates.map((c) => c.external_id)).toEqual(["t1"]);
    expect(w.updates).toEqual([{ id: "row-2", data: expect.objectContaining({ amount: -5, external_id: "t2" }) }]);
    expect(w.removedIds).toEqual([]);
  });

  it("pending to posted: the posted row replaces the pending one in place, so its match stays", () => {
    const existing = new Map([["p1", { id: "row-p", account: "acct-1", external_id: "p1", amount: -12.34, pending: true }]]);
    const w = applySyncPage(
      existing,
      { added: [tx({ transaction_id: "t9", pending_transaction_id: "p1" })], modified: [], removed: [{ transaction_id: "p1" }] },
      accountIds,
    );
    expect(w.creates).toEqual([]);
    expect(w.removedIds).toEqual([]);
    expect(w.updates).toHaveLength(1);
    expect(w.updates[0]!.id).toBe("row-p");
    expect(w.updates[0]!.data).toMatchObject({ external_id: "t9", pending_external_id: "p1", pending: false });
    // Match fields are never written by a sync page.
    expect(Object.keys(w.updates[0]!.data)).not.toEqual(expect.arrayContaining(["match_kind"]));
  });

  it("a posted row whose pending id is unknown is a plain create", () => {
    const w = applySyncPage(new Map(), { added: [tx({ transaction_id: "t9", pending_transaction_id: "p-unknown" })], modified: [], removed: [] }, accountIds);
    expect(w.creates).toEqual([expect.objectContaining({ external_id: "t9", pending_external_id: "p-unknown" })]);
  });

  it("removed: the stored row's id, once; unknown and already-marked rows are skipped", () => {
    const existing = new Map<string, string | { id: string; removed_at?: string | null }>([
      ["t1", "row-1"],
      ["t2", { id: "row-2", removed_at: "2026-12-01T00:00:00Z" }],
    ]);
    const w = applySyncPage(existing, { added: [], modified: [], removed: ["t1", { transaction_id: "t1" }, "t2", "t3"] }, accountIds);
    expect(w).toEqual({ creates: [], updates: [], removedIds: ["row-1"] });
  });

  it("a replayed page writes nothing", () => {
    const page = {
      added: [tx(), tx({ transaction_id: "t9", pending_transaction_id: "p1" })],
      modified: [tx({ transaction_id: "t2", amount: 5, name: "Changed" })],
      removed: [{ transaction_id: "p1" }, { transaction_id: "t3" }],
    };
    // The state after the first run: t1 created, p1 renamed to t9, t2 updated, t3 marked removed.
    const stored = (id: string, t: PlaidTransaction, extra = {}) => ({ id, ...toTransactionDraft(t, accountIds)!, ...extra });
    const existing = new Map<string, any>([
      ["t1", stored("row-1", tx())],
      ["t9", stored("row-p", tx({ transaction_id: "t9", pending_transaction_id: "p1" }))],
      ["t2", stored("row-2", tx({ transaction_id: "t2", amount: "5.00" as any, name: "Changed" }))],
      ["t3", { id: "row-3", removed_at: "2026-12-06T11:15:00Z" }],
    ]);
    expect(applySyncPage(existing, page, accountIds)).toEqual({ creates: [], updates: [], removedIds: [] });
  });

  it("a row repeated within a page is written once; rows on unknown accounts are skipped", () => {
    const w = applySyncPage(new Map(), { added: [tx(), tx(), tx({ transaction_id: "t5", account_id: "plaid-card" })], modified: [tx()], removed: [] }, accountIds);
    expect(w.creates.map((c) => c.external_id)).toEqual(["t1"]);
    expect(w.updates).toEqual([]);
  });
});
