import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEMO_BANK_DEPOSIT_ID, demoBankAccountId, demoBankConnectionId, demoBankTransactionId, planDemoBank, seedDemoBank,
} from "../../core/shared/demo/bank";
import { demoBankAdapter } from "../../core/server/connections/demo";
import { connectionKeysFrom, openCredentials } from "../../core/server/utils/connection-secrets";
import { toTransactionDraft, type PlaidTransaction } from "../../core/shared/bank/plaid-map";
import { proposeTransferPairs } from "../../core/shared/bank/pairing";
import { proposeDepositMatches } from "../../core/shared/bank/deposit-match";
import { providerServes } from "../../core/shared/connections/records";
import { demoBankExternalId } from "../../core/shared/bank/demo-ids";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-04T12:00:00Z");
const KEYS = connectionKeysFrom(randomBytes(32).toString("base64"));
const FUNDS = { operating: "fund-op", reserve: "fund-res" };
const DEPOSIT = { reference: "Slip 1001", depositDate: "2026-11-24", bankTotal: 4310 };

describe("planDemoBank", () => {
  const plan = planDemoBank(ORG, NOW, FUNDS, DEPOSIT);

  it("one demo bank_feed connection the demo provider serves, with no secret or settings", () => {
    expect(plan.connection).toMatchObject({ id: demoBankConnectionId(ORG), category: "bank_feed", provider: "demo", status: "active", settings: null });
    expect(providerServes("demo", "bank_feed")).toBe(true);
    expect(plan.connection).not.toHaveProperty("secret");
  });

  it("maps Operating checking (online payments, owners see it) and Reserve savings (board only)", () => {
    expect(plan.accounts.map((a) => [a.mask, a.fund, a.owner_visible, a.receives_payments])).toEqual([
      ["0001", "fund-op", true, true],
      ["0002", "fund-res", false, false],
    ]);
    expect(plan.accounts.every((a) => a.connection === demoBankConnectionId(ORG))).toBe(true);
  });

  it("external ids are stored under the community: two communities on one instance never collide (they are unique)", () => {
    const other = planDemoBank("22222222-2222-4222-8222-222222222222", NOW, FUNDS, DEPOSIT);
    const mine = new Set([...plan.accounts, ...plan.transactions].map((r) => r.external_id));
    expect([...other.accounts, ...other.transactions].some((r) => mine.has(r.external_id))).toBe(false);
  });

  it("ids are per community and stable", () => {
    expect(planDemoBank(ORG, NOW, FUNDS, DEPOSIT)).toEqual(plan);
    expect(demoBankAccountId(ORG, "demo-acct-1")).not.toBe(demoBankAccountId("22222222-2222-4222-8222-222222222222", "demo-acct-1"));
    expect(new Set(plan.transactions.map((r) => r.id)).size).toBe(plan.transactions.length);
  });

  it("is the adapter's feed after its last page, row for row", async () => {
    const adapter = demoBankAdapter(() => NOW);
    const accountIds = new Map(plan.accounts.map((a) => [a.external_id, a.id]));
    const stored = new Map<string, PlaidTransaction>();
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const page = await adapter.syncTransactions(cursor);
      for (const t of page.added) {
        if (t.pending_transaction_id) stored.delete(t.pending_transaction_id);
        stored.set(t.transaction_id, t as PlaidTransaction);
      }
      for (const id of page.removed) stored.delete(typeof id === "string" ? id : (id as any).transaction_id);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
    // The sync stores a demo connection's ids under the community, as the plan does.
    const scoped = (t: PlaidTransaction): PlaidTransaction => ({
      ...t, transaction_id: demoBankExternalId(ORG, t.transaction_id), account_id: demoBankExternalId(ORG, t.account_id),
      ...(t.pending_transaction_id ? { pending_transaction_id: demoBankExternalId(ORG, t.pending_transaction_id) } : {}),
    });
    const want = [...stored.values()].map((t) => toTransactionDraft(scoped(t), accountIds)!);
    const have = plan.transactions.filter((r) => r.external_id !== demoBankExternalId(ORG, DEMO_BANK_DEPOSIT_ID));
    const pick = (r: { external_id: string; account: string; date: string; amount: number; name: string | null; merchant: string | null; category_hint: string | null; pending_external_id: string | null }) =>
      ({ external_id: r.external_id, account: r.account, date: r.date, amount: r.amount, name: r.name, merchant: r.merchant, category_hint: r.category_hint, pending_external_id: r.pending_external_id });
    const byId = (a: { external_id: string }, b: { external_id: string }) => a.external_id.localeCompare(b.external_id);
    expect(have.map(pick).sort(byId)).toEqual(want.map(pick).sort(byId));
    expect((await adapter.listAccounts()).map((a) => [demoBankExternalId(ORG, a.account_id), a.name, a.mask, a.balances.current])).toEqual(
      plan.accounts.map((a) => [a.external_id, a.name, a.mask, a.balance_current]),
    );
  });

  it("leaves one transfer pair and, with a closed deposit, one deposit candidate", () => {
    const rows = plan.transactions.map((r) => ({ id: r.id, account: r.account, date: r.date, amount: r.amount, pending: false, removed_at: null, match_kind: "none" as const }));
    expect(proposeTransferPairs(rows as any).map((p) => [p.outId, p.inId])).toEqual([[demoBankTransactionId(ORG, "demo-txn-xfer-out"), demoBankTransactionId(ORG, "demo-txn-xfer-in")]]);
    const deposits = [{ id: "dep-1", status: "closed", depositDate: DEPOSIT.depositDate, bankCents: 431000, totalCents: 431000, bankAccount: null }];
    expect(proposeDepositMatches(rows as any, deposits as any).map((p) => [p.transactionId, p.depositId, p.on])).toEqual([
      [demoBankTransactionId(ORG, DEMO_BANK_DEPOSIT_ID), "dep-1", "bank_total"],
    ]);
  });

  it("plans no deposit row without a closed deposit, and never dates it in the future", () => {
    expect(planDemoBank(ORG, NOW, FUNDS).transactions.some((r) => r.external_id === demoBankExternalId(ORG, DEMO_BANK_DEPOSIT_ID))).toBe(false);
    const today = planDemoBank(ORG, NOW, FUNDS, { ...DEPOSIT, depositDate: "2026-12-04" });
    expect(today.transactions.find((r) => r.external_id === demoBankExternalId(ORG, DEMO_BANK_DEPOSIT_ID))!.date).toBe("2026-12-04");
  });
});

// ── The writer, against an in-memory Directus ────────────────────────────────

type Row = Record<string, any>;
function fakeDirectus(extra: Partial<Record<string, Row[]>> = {}, opts: { noCollection?: boolean } = {}) {
  const t: Record<string, Row[]> = {
    hoa_organizations: [{ id: ORG, is_demo: true }],
    finance_funds: [{ id: "fund-op", organization: ORG, kind: "operating" }, { id: "fund-res", organization: ORG, kind: "reserve" }],
    hoa_connections: [],
    bank_accounts: [],
    bank_transactions: [],
    payment_deposits: [{ id: "dep-1", organization: ORG, status: "closed", reference: "Slip 1001", deposit_date: "2026-11-24", bank_total: 4310, bank_account: null }],
    ...extra,
  } as Record<string, Row[]>;
  const writes: { method: string; path: string; body?: any }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) =>
      "_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : "_nnull" in c ? row[k] != null : true);
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") {
      if (opts.noCollection) throw new Error("HTTP 403");
      return { data: {} };
    }
    const name = seg[1]!;
    const id = seg[2];
    const rows = tab(name);
    const body = options.body == null ? undefined : JSON.parse(String(options.body));
    if (method !== "GET") writes.push({ method, path: url.pathname, body });
    if (method === "GET") {
      if (id) return { data: rows.find((r) => r.id === id) ?? null };
      return { data: rows.filter((r) => match(r, JSON.parse(url.searchParams.get("filter") || "{}"))).map((r) => ({ ...r })) };
    }
    if (method === "POST") {
      const made = (Array.isArray(body) ? body : [body]).map((b) => ({ id: b.id ?? `id-${++n}`, user_created: "token-user", ...b }));
      rows.push(...made);
      return { data: Array.isArray(body) ? made : made[0] };
    }
    if (method === "PATCH") {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`fake: PATCH ${endpoint}: no row`);
      Object.assign(row, body);
      return { data: row };
    }
    if (method === "DELETE") {
      t[name] = rows.filter((r) => !body.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const logs: string[] = [];
  return { t, writes, logs, ctx: (dry = false) => ({ dx, findOne: async () => null, dry, log: (m: string) => logs.push(m), now: NOW }) };
}
const target = (keys: typeof KEYS | null = KEYS) => ({ orgId: ORG, adminUserId: "user-admin", keys });

describe("seedDemoBank", () => {
  it("writes the connection (sealed {}, authored by the demo admin), two mapped accounts and the feed with the deposit row", async () => {
    const d = fakeDirectus();
    await seedDemoBank(d.ctx(), target());
    const conn = d.t.hoa_connections![0]!;
    expect(conn).toMatchObject({ id: demoBankConnectionId(ORG), category: "bank_feed", provider: "demo", user_created: "user-admin", key_version: KEYS.current.version });
    expect(openCredentials(conn.secret, ORG, KEYS)).toEqual({});
    expect(d.t.bank_accounts!.map((a) => [a.mask, a.fund])).toEqual([["0001", "fund-op"], ["0002", "fund-res"]]);
    const rows = d.t.bank_transactions!;
    expect(rows.length).toBe(planDemoBank(ORG, NOW, FUNDS, DEPOSIT).transactions.length);
    expect(rows.find((r) => r.external_id === demoBankExternalId(ORG, DEMO_BANK_DEPOSIT_ID))).toMatchObject({ amount: 4310, date: "2026-11-25", match_kind: "none" });
  });

  it("a second run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoBank(d.ctx(), target());
    const before = d.writes.length;
    await seedDemoBank(d.ctx(), target());
    expect(d.writes.slice(before)).toEqual([]);
    expect(d.logs.at(-1)).toMatch(/already current/);
  });

  it("puts back what a visitor did: a match, a note, a mapping, a deposit's account; removes what they connected", async () => {
    const d = fakeDirectus();
    await seedDemoBank(d.ctx(), target());
    const row = d.t.bank_transactions![0]!;
    Object.assign(row, { match_kind: "ignored", note: "hi" });
    const acct = d.t.bank_accounts![1]!;
    Object.assign(acct, { fund: "fund-op", owner_visible: true });
    d.t.payment_deposits![0]!.bank_account = d.t.bank_accounts![0]!.id;
    d.t.hoa_connections!.push({ id: "visitor", organization: ORG, category: "bank_feed", provider: "plaid", secret: "x" });
    d.t.bank_accounts!.push({ id: "visitor-acct", organization: ORG, external_id: "v" });
    d.t.bank_transactions!.push({ id: "visitor-row", organization: ORG });
    await seedDemoBank(d.ctx(), target());
    expect(d.t.bank_transactions!.find((r) => r.id === row.id)).toMatchObject({ match_kind: "none", note: null });
    expect(d.t.bank_accounts!.map((a) => [a.id, a.fund, a.owner_visible])).toEqual([[demoBankAccountId(ORG, "demo-acct-1"), "fund-op", true], [acct.id, "fund-res", false]]);
    expect(d.t.hoa_connections!.map((r) => r.id)).toEqual([demoBankConnectionId(ORG)]);
    expect(d.t.bank_transactions!.some((r) => r.id === "visitor-row")).toBe(false);
    expect(d.t.payment_deposits![0]!.bank_account).toBeNull();
  });

  it("removes a transfer a visitor proposed from a bank pair, with its approval and votes; a seeded manual transfer stays", async () => {
    const d = fakeDirectus({
      fund_transfers: [
        { id: "tr-visitor", organization: ORG, source: "bank_pair", status: "proposed", approval: "ap-visitor" },
        { id: "tr-seeded", organization: ORG, source: "manual", status: "done" },
      ],
      money_approvals: [{ id: "ap-visitor", organization: ORG, kind: "transfer", transfer: "tr-visitor" }, { id: "ap-other", organization: ORG, kind: "spend", transfer: null }],
      money_approval_decisions: [{ id: "vote-1", approval: "ap-visitor" }, { id: "vote-2", approval: "ap-other" }],
    });
    await seedDemoBank(d.ctx(), target());
    expect(d.t.fund_transfers!.map((x) => x.id)).toEqual(["tr-seeded"]);
    expect(d.t.money_approvals!.map((x) => x.id)).toEqual(["ap-other"]);
    expect(d.t.money_approval_decisions!.map((x) => x.id)).toEqual(["vote-2"]);
    const before = d.writes.length;
    await seedDemoBank(d.ctx(), target());
    expect(d.writes.slice(before)).toEqual([]);
  });

  it("skips quietly before create:bank is applied; creates nothing without the key; refuses a real community", async () => {
    const off = fakeDirectus({}, { noCollection: true });
    await seedDemoBank(off.ctx(), target());
    expect(off.writes).toEqual([]);
    expect(off.logs.join("\n")).toMatch(/pnpm create:bank/);

    const nokey = fakeDirectus();
    await seedDemoBank(nokey.ctx(), target(null));
    expect(nokey.t.hoa_connections).toEqual([]);
    expect(nokey.t.bank_accounts).toEqual([]);

    const real = fakeDirectus({ hoa_organizations: [{ id: ORG, is_demo: false }] });
    await expect(seedDemoBank(real.ctx(), target())).rejects.toThrow(/not a demo org/);
    expect(real.writes).toEqual([]);
  });

  it("a dry run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoBank(d.ctx(true), target());
    expect(d.writes).toEqual([]);
  });
});
