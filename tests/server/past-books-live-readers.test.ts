/**
 * Live readers never see an uploaded row, and the feed's actions refuse past
 * rows (docs/spec-past-books.md §1 rules 1–3, §3; P1).
 *
 * The fixture: the books start on 2027-01-01. On the linked checking account,
 * one Plaid row and one uploaded row on the same day and amount before the
 * start (money in, and a pair of money out), and Plaid rows after it. Every
 * reader answers byte-for-byte what it answers without the uploaded rows, and
 * each refusing route answers 409 `before_start` for both past rows.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const UNIT = uuid(901);
const START = "2027-01-01";

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", external_id: `plaid-${id}`, source: "plaid", date: "2026-12-10", amount: "300.00", name: "ZELLE FROM SMITH J", merchant: null,
    category_hint: null, pending: false, removed_at: null, match_kind: "none", deposit: null, transfer: null, expense: null, payout: null, pair: null, matched_by: null,
    matched_at: null, note: null, unit: UNIT, vendor: null, date_created: "2027-01-02T00:00:00Z", ...extra,
  });
  const upload = (id: string, extra: Record<string, unknown>) =>
    tx(id, { external_id: `upload:imp-1:${id}`, source: "upload", statement_import: "imp-1", running_balance: "1300.00", ...extra });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: START, fiscal_year_start_month: 1, timezone: "America/New_York" }
        : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    hoa_member_units: [{ id: uuid(921), member_id: ID.memberBob, unit_id: UNIT, start_date: "2026-01-01", end_date: null, member_type: "owner", status: "published" }],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active", owner_visible: true, opening_balance: "0.00", date_created: "2026-01-01T00:00:00Z" }],
    bank_accounts: [
      { id: "chk", organization: ORG, connection: "c1", external_id: "a-chk", name: "Operating checking", mask: "1234", subtype: "checking", fund: null, owner_visible: true, receives_payments: true, status: "active", balance_current: "5000.00", balance_at: new Date().toISOString() },
      { id: "sav", organization: ORG, connection: "c1", external_id: "a-sav", name: "Savings", mask: "5678", subtype: "savings", fund: null, owner_visible: true, receives_payments: false, status: "active", balance_current: "100.00", balance_at: new Date().toISOString() },
      { id: "old", organization: ORG, connection: null, external_id: "manual:1", name: "Old savings", mask: "1111", subtype: null, fund: null, owner_visible: false, receives_payments: false, status: "statements", balance_current: "999.00", balance_at: new Date().toISOString() },
    ],
    bank_transactions: [
      tx("past", {}),
      upload("up", {}),
      tx("pastOut", { amount: "-120.00", name: "LAWN CO", unit: null }),
      upload("upOut", { amount: "-120.00", name: "LAWN CO", unit: null }),
      tx("live", { date: "2027-01-05" }),
      tx("liveOut", { account: "sav", date: "2027-01-06", amount: "-300.00", name: "TRANSFER", unit: null }),
      // An uploaded row on the statements account: it bends nothing.
      upload("upOld", { account: "old", date: "2026-11-01", amount: "999.00", unit: null }),
    ],
    bank_statement_imports: [{ id: "imp-1", organization: ORG, account: "chk", state: "imported" }],
    payment_deposits: [
      { id: "dep-live", organization: ORG, status: "closed", deposit_date: "2027-01-05", bank_total: "300.00", bank_account: null, reference: "Slip 1" },
      { id: "dep-past", organization: ORG, status: "closed", deposit_date: "2026-12-09", bank_total: "300.00", bank_account: null, reference: "Slip 0" },
    ],
    payment_transactions: [],
    payment_allocations: [],
    payment_requests: [],
    payment_expenses: [{ id: "e-120", organization: ORG, fund: null, status: "paid", title: "Mowing", vendor: "Lawn Co", amount: "120.00", paid_date: "2026-12-09", expense_date: "2026-12-09", category: null }],
    stripe_payouts: [
      { id: "po", organization: ORG, stripe_payout_id: "po_1", amount: "300.00", status: "paid", arrival_date: "2026-12-10", automatic: true, destination_last4: "1234", bank_account: null, bank_transaction: null },
    ],
    fund_transfers: [],
    money_approvals: [],
    money_approval_decisions: [],
    budgets: [],
    budget_lines: [],
    books_openings: [{ id: "bo", organization: ORG, state: "open", statement_lines: [], fund_lines: [] }],
    opening_adjustments: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (o: { query?: any; body?: any; params?: any }) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
const refused = (p: Promise<any>) => p.then(() => null, (e) => ({ status: e.statusCode, reason: e.data?.reason ?? null, message: e.statusMessage }));
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;

const READERS: Record<string, () => Promise<any>> = {
  feed: () => h.feed!(ev({ query: { orgId: ORG } })),
  feedPast: () => h.feed!(ev({ query: { orgId: ORG, to: "2026-12-31" } })),
  accounts: () => h.accounts!(ev({ query: { orgId: ORG } })),
  matches: () => h.matches!(ev({ query: { orgId: ORG } })),
  payouts: () => h.payouts!(ev({ query: { orgId: ORG } })),
  funds: () => h.funds!(ev({ query: { orgId: ORG } })),
  finances: () => h.finances!(ev({ query: { orgId: ORG, year: "2026" } })),
};

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  const funds = await import("#core/server/utils/funds");
  for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  // Finances reads the community's Stripe mode (B.2 I2, B.3).
  vi.stubGlobal("isStripeLiveMode", () => false);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  const gate = async (_e: unknown, orgId: string, keys: string | string[]) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && [keys].flat().some((k) => featureOn(org.modules, k))) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  };
  vi.stubGlobal("requireModule", gate);
  vi.stubGlobal("requireAnyModule", gate);
  const load = async (p: string) => (await import(/* @vite-ignore */ p)).default;
  h.feed = await load("#core/server/api/org/bank/transactions/index.get");
  h.accounts = await load("#core/server/api/org/bank/accounts/index.get");
  h.matches = await load("#core/server/api/org/bank/matches/index.get");
  h.payouts = await load("#core/server/api/org/money/payouts/index.get");
  h.funds = await load("#core/server/api/org/funds/index.get");
  h.finances = await load("#core/server/api/org/money/finances.get");
  h.recordPayment = await load("#core/server/api/org/bank/transactions/[id]/record-payment.post");
  h.recordUnidentified = await load("#core/server/api/org/bank/transactions/[id]/record-unidentified.post");
  h.payout = await load("#core/server/api/org/bank/matches/payout.post");
  h.deposit = await load("#core/server/api/org/bank/matches/deposit.post");
  h.transfer = await load("#core/server/api/org/bank/matches/transfer.post");
  h.patch = await load("#core/server/api/org/bank/transactions/[id].patch");
  h.undeposit = await load("#core/server/api/org/bank/matches/deposit.delete");
  h.unpayout = await load("#core/server/api/org/bank/matches/payout.delete");
  h.unpair = await load("#core/server/api/org/bank/matches/transfer.delete");
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
});

describe("§3: live readers answer byte-for-byte as without the uploaded rows", () => {
  for (const [name, read] of Object.entries(READERS)) {
    it(name, async () => {
      const withUploads = JSON.stringify(await read());
      expect(withUploads).not.toMatch(/"(up|upOut|upOld)"/);
      expect(withUploads).not.toContain("upload:");
      state.db.bank_transactions = state.db.bank_transactions!.filter((r) => r.source !== "upload");
      expect(JSON.stringify(await read())).toBe(withUploads);
    });
  }

  it("the feed marks rows before the start, and leaves out the statements account", async () => {
    const { transactions } = await READERS.feed!();
    expect(Object.fromEntries(transactions.map((t: any) => [t.id, t.beforeStart]))).toEqual({ liveOut: false, live: false, past: true, pastOut: true });
    expect((await READERS.accounts!()).accounts.map((a: any) => a.id)).toEqual(["chk", "sav"]);
  });

  it("matches and payout candidates take no row before the start", async () => {
    const m = await READERS.matches!();
    const ids = JSON.stringify(m);
    expect(ids).not.toMatch(/"(past|pastOut)"/);
    expect(m.deposits.map((d: any) => [d.transaction.id, d.deposit.id])).toEqual([["live", "dep-live"]]);
    expect((await READERS.payouts!()).payouts[0].candidates).toEqual([]);
  });
});

describe("rule 3: the feed's actions refuse both past rows with 409 before_start", () => {
  const expectBeforeStart = async (p: Promise<any>) => {
    const r = await refused(p);
    expect(r).toMatchObject({ status: 409, reason: "before_start" });
    return r!;
  };
  const key = () => crypto.randomUUID();

  it("Record as Payment", async () => {
    for (const id of ["past", "up"]) {
      const r = await expectBeforeStart(h.recordPayment!(ev({ params: { id }, body: { orgId: ORG, clientKey: key(), memberId: ID.memberBob, method: "check" } })));
      expect(r.message).toBe("This row is from before your books start on Jan 1, 2027. Label it in Past Years.");
    }
    expect(state.db.payment_transactions).toEqual([]);
    expect(state.db.payment_deposits).toHaveLength(2);
  });

  it("Record as Unidentified", async () => {
    for (const id of ["past", "up"]) await expectBeforeStart(h.recordUnidentified!(ev({ params: { id }, body: { orgId: ORG, clientKey: key(), method: "check" } })));
    expect(state.db.payment_transactions).toEqual([]);
  });

  it("payout match", async () => {
    for (const id of ["past", "up"]) await expectBeforeStart(h.payout!(ev({ body: { orgId: ORG, transactionId: id, payoutId: "po" } })));
    expect(row("past").match_kind).toBe("none");
  });

  it("deposit match: to a deposit on or after the start; an uploaded row to any", async () => {
    await expectBeforeStart(h.deposit!(ev({ body: { orgId: ORG, transactionId: "past", depositId: "dep-live" } })));
    await expectBeforeStart(h.deposit!(ev({ body: { orgId: ORG, transactionId: "up", depositId: "dep-past" } })));
    // A feed row before the start may match a deposit dated before it (cleared checks, §21.7).
    expect(await h.deposit!(ev({ body: { orgId: ORG, transactionId: "past", depositId: "dep-past" } }))).toMatchObject({ transaction: { match_kind: "deposit" } });
  });

  it("transfer pairing across the start, or with an uploaded row", async () => {
    await expectBeforeStart(h.transfer!(ev({ body: { orgId: ORG, outId: "liveOut", inId: "past" } })));
    await expectBeforeStart(h.transfer!(ev({ body: { orgId: ORG, outId: "liveOut", inId: "up" } })));
    expect(row("liveOut").match_kind).toBe("none");
  });

  it("an uploaded row takes a note only; a feed row before the start is unchanged", async () => {
    await expectBeforeStart(h.patch!(ev({ params: { id: "up" }, body: { orgId: ORG, match_kind: "ignored" } })));
    await expectBeforeStart(h.patch!(ev({ params: { id: "upOut" }, body: { orgId: ORG, expense: "e-120" } })));
    expect(await h.patch!(ev({ params: { id: "up" }, body: { orgId: ORG, note: "Smith, Jan dues" } }))).toMatchObject({ transaction: { note: "Smith, Jan dues" } });
    expect(await h.patch!(ev({ params: { id: "pastOut" }, body: { orgId: ORG, expense: "e-120" } }))).toMatchObject({ transaction: { match_kind: "expense" } });
  });

  it("undoing a match: refused on an uploaded row", async () => {
    for (const undo of [h.undeposit!, h.unpayout!, h.unpair!]) await expectBeforeStart(undo(ev({ query: { orgId: ORG, transactionId: "up" } })));
  });

  it("the draft opening's day is the start before the books open", async () => {
    const org = state.db.hoa_organizations!.find((o) => o.id === ORG)!;
    org.books_start_date = null;
    state.db.books_openings = [{ id: "bo", organization: ORG, state: "draft", statement_lines: [{ label: "Checking", endingCents: 0, startDate: "2026-12-15" }], fund_lines: [] }];
    const r = await expectBeforeStart(h.payout!(ev({ body: { orgId: ORG, transactionId: "past", payoutId: "po" } })));
    expect(r.message).toContain("Dec 15, 2026");
  });
});
