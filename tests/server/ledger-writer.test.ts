/**
 * The ledger writer (docs/spec-fund-ledger.md §8, §9): each event posts its entry in the same request,
 * through the app's client only, once. An in-memory Directus stands in; made-up ids only.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, row: any) => ({ op: "create", collection, row }),
  createItems: (collection: string, rows: any[]) => ({ op: "createMany", collection, rows }),
  updateItem: (collection: string, id: string, patch: any) => ({ op: "update", collection, id, patch }),
}));

import { postLedger } from "#core/server/utils/ledger-writer";

type Db = Record<string, any[]>;
function directus(db: Db) {
  let n = 0;
  const log: string[] = [];
  const match = (row: any, filter: Record<string, any>) =>
    Object.entries(filter).every(([k, v]) => (v && typeof v === "object" && "_eq" in v ? String(row[k]) === String(v._eq) : true));
  return {
    log,
    request: async (op: any) => {
      if (op.op === "read") return (db[op.collection] ?? []).filter((r) => match(r, op.query.filter ?? {}));
      if (op.op === "create") {
        const row = { id: `gen-${++n}`, ...op.row };
        (db[op.collection] ??= []).push(row);
        log.push(`create ${op.collection}`);
        return row;
      }
      if (op.op === "update") {
        Object.assign((db[op.collection] ?? []).find((r) => r.id === op.id), op.patch);
        log.push(`update ${op.collection}`);
        return {};
      }
      for (const r of op.rows) (db[op.collection] ??= []).push({ id: `gen-${++n}`, ...r });
      log.push(`createMany ${op.collection}`);
      return [];
    },
  };
}

const ORG = "org-1";
const seed = (over: Partial<Db> = {}, org: Record<string, any> = {}): Db => ({
  hoa_organizations: [{ id: ORG, slug: "test-condo", modules: { finance_level: "track" }, payment_setup: "hoa_connect", timezone: "America/New_York", ...org }],
  finance_funds: [{ id: "OP", organization: ORG, kind: "operating" }, { id: "RS", organization: ORG, kind: "reserve" }],
  bank_accounts: [{ id: "OPB", organization: ORG, fund: "OP", receives_payments: true }, { id: "RSB", organization: ORG, fund: "RS" }],
  payment_requests: [], payment_transactions: [], payment_allocations: [], payment_expenses: [], fund_transfers: [], payment_deposits: [], ledger_periods: [],
  ledger_entries: [], ledger_lines: [],
  ...over,
});
const keys = (db: Db) => db.ledger_entries!.map((e) => e.source_key);
const opts = { now: new Date("2026-06-20T16:00:00Z"), flag: "1" };

describe("postLedger", () => {
  it("does nothing, and reads nothing, without FUND_LEDGER=1", async () => {
    const db = seed();
    const d = directus(db);
    expect(await postLedger(d, ORG, { ...opts, flag: undefined })).toMatchObject({ kept: false });
    expect(d.log).toEqual([]);
  });

  it("never touches 605 Lincoln, a Records community, or another system's books", async () => {
    for (const org of [{ slug: "605-lincoln" }, { modules: { finance_level: "records" } }, { payment_setup: "other_system" }]) {
      const db = seed({ payment_expenses: [{ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 50, paid_date: "2026-06-02" }] }, org);
      expect((await postLedger(directus(db), ORG, opts)).kept).toBe(false);
      expect(db.ledger_entries).toEqual([]);
    }
  });

  it("an expense paid posts L18 in the same request, once", async () => {
    const db = seed({ payment_expenses: [{ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }] });
    const d = directus(db);
    expect((await postLedger(d, ORG, opts)).written).toBe(1);
    expect(keys(db)).toEqual(["L18:payment_expenses:e1"]);
    expect(db.ledger_lines!.map((l) => [l.account, l.fund, l.amount_cents, l.bank_account ?? null])).toEqual([["5000", "OP", 50000, null], ["1000", "OP", -50000, "OPB"]]);
    expect(db.ledger_entries![0]).toMatchObject({ organization: ORG, period: "2026-06", entry_date: "2026-06-02", rules_version: 2, made_by: "app" });
    expect((await postLedger(d, ORG, opts)).written).toBe(0); // a retried request writes nothing
    expect(db.ledger_entries).toHaveLength(1);
  });

  it("an expense changed after posting is reversed and posted again, never edited", async () => {
    const db = seed({ payment_expenses: [{ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }] });
    const d = directus(db);
    await postLedger(d, ORG, opts);
    db.payment_expenses![0]!.amount = 450;
    await postLedger(d, ORG, opts);
    expect(keys(db)).toEqual(["L18:payment_expenses:e1", "rev:L18:payment_expenses:e1:1", "L18:payment_expenses:e1~1"]);
    expect(db.ledger_entries![1]).toMatchObject({ kind: "reversal", reverses: "gen-1" });
    const net = db.ledger_lines!.filter((l) => l.account === "5000").reduce((s, l) => s + l.amount_cents, 0);
    expect(net).toBe(45000);
  });

  it("a fund transfer done posts L20", async () => {
    const db = seed({ fund_transfers: [{ id: "x1", organization: ORG, status: "done", kind: "fund_move", from_fund: "OP", to_fund: "RS", amount: 200, date: "2026-06-12" }] });
    await postLedger(directus(db), ORG, opts);
    expect(keys(db)).toEqual(["L20:fund_transfers:x1"]);
    expect(db.ledger_lines!.map((l) => l.account).sort()).toEqual(["1200", "2200", "3100", "3100"]);
  });

  it("a charge posts on its due day; an offline payment lands in the bank and clears it", async () => {
    const db = seed({
      payment_requests: [{ id: "c1", organization: ORG, status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-06-01", request_type: "monthly_dues" }],
      payment_transactions: [{ id: "t1", organization: ORG, status: "succeeded", method: "zelle", received_on: "2026-06-03" }],
      payment_allocations: [{ id: "a1", organization: ORG, kind: "payment", amount: 340, date: "2026-06-03", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }],
    });
    await postLedger(directus(db), ORG, { ...opts, platformLive: false });
    expect(keys(db).sort()).toEqual(["L1:payment_requests:c1", "L7:payment_transactions:t1"]);
    const net = (a: string) => db.ledger_lines!.filter((l) => l.account === a).reduce((s, l) => s + l.amount_cents, 0);
    expect([net("1100"), net("4000"), net("1000")]).toEqual([0, -34000, 34000]);
  });

  it("call 43: the first post saves where a direct payment landed, and a later setting change leaves it", async () => {
    const db = seed({
      payment_requests: [{ id: "c1", organization: ORG, status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-06-01", request_type: "monthly_dues" }],
      payment_transactions: [{ id: "t1", organization: ORG, status: "succeeded", method: "zelle", received_on: "2026-06-03" }],
      payment_allocations: [{ id: "a1", organization: ORG, kind: "payment", amount: 340, date: "2026-06-03", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }],
    });
    await postLedger(directus(db), ORG, { ...opts, platformLive: false });
    expect(db.payment_transactions![0]!.landed_bank_account).toBe("OPB");
    // A first account that sorts earlier appears: the old payment stays where it was posted.
    db.bank_accounts!.push({ id: "AAA", organization: ORG, fund: "OP" });
    const before = db.ledger_entries!.length;
    await postLedger(directus(db), ORG, { ...opts, platformLive: false });
    expect(db.ledger_entries!.length).toBe(before);
    expect(db.payment_transactions![0]!.landed_bank_account).toBe("OPB");
  });

  it("a correction for a signed-off month posts in the open month and names it", async () => {
    const db = seed({
      ledger_periods: [{ organization: ORG, period: "2026-06", state: "signed_off" }],
      payment_expenses: [{ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }],
    });
    await postLedger(directus(db), ORG, { ...opts, now: new Date("2026-07-05T16:00:00Z") });
    expect(db.ledger_entries![0]).toMatchObject({ period: "2026-07", entry_date: "2026-07-01", corrects_period: "2026-06" });
  });

  it("an entry that cannot balance fails the request and saves nothing", async () => {
    const db = seed({ payment_expenses: [{ id: "e1", organization: ORG, status: "paid", category: "insurance", fund: "OP", amount: 500.5, paid_date: "2026-06-02" }] });
    db.bank_accounts = []; // no bank to pay from: a gap, not a guess
    const res = await postLedger(directus(db), ORG, opts);
    expect(res.gaps).toHaveLength(1);
    expect(db.ledger_entries).toEqual([]);
  });
});

describe("bank loans", () => {
  it("a draw posts once and its 2300 line names the loan; voided, it is reversed", async () => {
    const db = seed(
      {
        hoa_loans: [{ id: "L1", organization: ORG, fund: "RS", status: "active", date_created: "2026-02-01T00:00:00Z" }],
        hoa_loan_entries: [{ id: "d1", organization: ORG, loan: "L1", kind: "draw", date: "2026-03-03", principal: "400000.00", bank_row: "b1", voided_at: null }],
        bank_transactions: [{ id: "b1", organization: ORG, account: "RSB", date: "2026-03-03", amount: 400000, match_kind: "loan", source: "plaid", pending: false }],
      },
      { books_start_date: "2026-01-01" },
    );
    const d = directus(db);
    expect((await postLedger(d, ORG, opts)).gaps).toEqual([]);
    expect((await postLedger(d, ORG, opts)).written).toBe(0);
    expect(keys(db)).toEqual(["L38:hoa_loan_entries:d1"]);
    expect(db.ledger_entries![0]).toMatchObject({ rule: "L38", rules_version: 2, entry_date: "2026-03-03" });
    expect(db.ledger_lines!.map((l) => [l.account, l.fund, l.amount_cents, l.bank_account, l.loan])).toEqual([["1000", "RS", 40000000, "RSB", null], ["2300", "RS", -40000000, null, "L1"]]);
    db.hoa_loan_entries![0].voided_at = "2026-06-01T00:00:00Z";
    expect((await postLedger(d, ORG, opts)).written).toBe(1);
    expect(db.ledger_lines!.filter((l) => l.loan === "L1").reduce((s, l) => s + l.amount_cents, 0)).toBe(0);
  });
});
