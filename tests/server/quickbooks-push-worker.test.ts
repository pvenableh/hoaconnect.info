/**
 * Writing to QuickBooks (core/server/quickbooks/push.ts, the phase of
 * sync.ts runSyncPass; docs/spec-quickbooks-push.md §5, §10): an in-memory
 * Directus and a fake QuickBooks behind the demo connection. No network, no
 * email, nothing reaches a real instance.
 *
 * - a lost answer is adopted by the next copy that meets our marker;
 * - a lost answer the copy did not meet is sent again with the same request id,
 *   and never within the pass that lost it;
 * - two workers, one send;
 * - 429, 5xx, 400, 401 and 6210;
 * - a failing send leaves the copy `ok`; the budget stops sending;
 * - test money never reaches a production company;
 * - with QUICKBOOKS_PUSH unset nothing new is named in a read.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matches } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  createItems: (collection: string, data: any[], query?: any) => ({ cmd: "createMany", collection, data, query }),
  updateItem: (collection: string, id: string, data: any, query?: any) => ({ cmd: "update", collection, id, data, query }),
  updateItems: (collection: string, ids: any, data: any, query?: any) => ({ cmd: "updateMany", collection, ids, data, query }),
  updateItemsBatch: (collection: string, items: any[]) => ({ cmd: "updateBatch", collection, items }),
}));
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({
  ...(await orig<any>()),
  readItemsBatch: async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    for (const [k, spec] of Object.entries(specs)) out[k] = await (globalThis as any).getTypedDirectus().request({ cmd: "read", collection: spec.collection, query: spec });
    return out;
  },
}));

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let seq = 0;
/** Every read: `collection|field,field`. */
let reads: string[] = [];
/** Throw on a read of this collection. */
let failRead: string | null = null;

const UNIQUE: Record<string, string[]> = { quickbooks_outbox: ["dedupe_key"], quickbooks_holds: ["hold_key"] };
const duplicate = () => Object.assign(new Error("duplicate"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });
const shape = (row: Row, fields?: readonly string[]): Row => {
  if (!fields) return structuredClone(row);
  const out: Row = {};
  for (const f of fields) if (!f.includes(".")) out[f] = row[f] === undefined ? null : structuredClone(row[f]);
  return out;
};
const where = (c: string, filter: any) => (db[c] ??= []).filter((r) => matches(db as any, c, r, filter));

vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => {
    const c: string = cmd.collection;
    const table = (db[c] ??= []);
    switch (cmd.cmd) {
      case "read": {
        reads.push(`${c}|${(cmd.query?.fields ?? []).join(",")}`);
        if (failRead === c) throw new Error(`read ${c} failed`);
        let rows = where(c, cmd.query?.filter);
        if (cmd.query?.limit > 0) rows = rows.slice(0, cmd.query.limit);
        return rows.map((r) => shape(r, cmd.query?.fields));
      }
      case "createMany": {
        const made = cmd.data.map((d: Row) => ({ id: `${c}-${++seq}`, date_created: `${now().toISOString().slice(0, 19)}.${String(seq).padStart(3, "0")}Z`, ...structuredClone(d) }));
        for (const f of UNIQUE[c] ?? []) for (const m of made) if ([...table, ...made.filter((x: Row) => x !== m)].some((r) => r[f] === m[f])) throw duplicate();
        table.push(...made);
        return made.map((r: Row) => shape(r, cmd.query?.fields));
      }
      case "update": {
        const row = table.find((r) => r.id === cmd.id);
        if (row) Object.assign(row, structuredClone(cmd.data));
        return row ? shape(row) : null;
      }
      case "updateMany": {
        const rows = Array.isArray(cmd.ids) ? table.filter((r) => cmd.ids.includes(r.id)) : where(c, cmd.ids.filter);
        for (const r of rows) Object.assign(r, structuredClone(cmd.data));
        return rows.map((r) => shape(r, cmd.query?.fields));
      }
      case "updateBatch": {
        for (const { id, ...data } of cmd.items) {
          const row = table.find((r) => r.id === id);
          if (row) Object.assign(row, structuredClone(data));
        }
        return cmd.items.map((i: Row) => ({ id: i.id }));
      }
    }
    throw new Error(`unknown ${cmd.cmd}`);
  },
}));
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? o.message ?? "error"), o));
const KEY = randomBytes(32).toString("base64");
vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: KEY, public: {} }));
vi.stubGlobal("writeAuditEntry", async () => undefined);
vi.stubGlobal("fetch", () => {
  throw new Error("no network in tests");
});

const { connectionKeysFrom, sealCredentials } = await import("#core/server/utils/connection-secrets");
const { registerAdapter } = await import("#core/server/connections/index");
const { demoAccountingAdapter } = await import("#core/server/connections/demo");
const { ProviderFailure } = await import("#core/server/connections/call");
const { OutcomeUnknown, PushRefused, RateLimited } = await import("#core/server/connections/quickbooks");
const { DEMO_QBO_REALM } = await import("#core/shared/demo/quickbooks-sample");
const { runSyncPass } = await import("#core/server/quickbooks/sync");
const push = await import("#core/server/quickbooks/push");

const NOW = new Date("2026-12-10T12:00:00.000Z");
const ORG = "org-1";
const LINK = "link-1";
const REALM = DEMO_QBO_REALM;
const KEYS = connectionKeysFrom(KEY);
let t = 0;
const clock = () => t;
const now = () => new Date(NOW.getTime() + t);
const opts = (extra: Record<string, unknown> = {}) => ({ trigger: "cron" as const, keys: KEYS, now, clock, ...extra });
/** Move the clock (an hour by default: the next pass). */
const later = (ms = 3_600_000) => void (t += ms);

// ---- a fake QuickBooks behind the demo connection --------------------------

type Behaviour = "ok" | "unknown" | "429" | "5xx" | "5xx-answer" | "400" | "6210" | "401" | "throw" | "slow" | "stale";
let behave: Behaviour[] = [];
let writes: Array<{ entity: string; requestId: string }> = [];
let updates: Array<{ requestId: string; syncToken: string }> = [];
let cdc: Record<string, any[]> = {};
let nextId = 900;
const answers = new Map<string, string>();
let restore: (() => void) | null = null;

function install() {
  restore?.();
  restore = registerAdapter({
    provider: "demo",
    credentialFields: [],
    create: () => ({
      ...demoAccountingAdapter(),
      changedSince: async (entities: readonly string[]) => Object.fromEntries(entities.map((e) => [e, structuredClone(cdc[e] ?? [])])),
      push: {
        async write(record: any, { requestId }: { requestId: string }) {
          writes.push({ entity: record.entity, requestId });
          const b = behave.shift() ?? "ok";
          if (b === "unknown") throw new OutcomeUnknown();
          if (b === "429") throw new RateLimited(90_000);
          if (b === "5xx") throw new ProviderFailure("provider_down");
          if (b === "5xx-answer") throw new OutcomeUnknown(true);
          if (b === "401") throw new ProviderFailure("provider_auth");
          if (b === "400") throw new PushRefused("6000", "A business validation error has occurred");
          if (b === "6210") throw new PushRefused("closed_period", "The account period has closed");
          if (b === "throw") throw new Error("boom");
          if (b === "slow") t += 60_000;
          const id = answers.get(requestId) ?? String(++nextId);
          answers.set(requestId, id);
          return { id, syncToken: "0" };
        },
        async update(_r: any, ref: any, { requestId }: { requestId: string }) {
          updates.push({ requestId, syncToken: String(ref.syncToken) });
          if (behave[0] === "unknown") {
            behave.shift();
            throw new OutcomeUnknown();
          }
          if (behave[0] === "stale") {
            behave.shift();
            throw new PushRefused("stale_token", "Stale object");
          }
          return { id: ref.id, syncToken: String(Number(ref.syncToken) + 1) };
        },
        voidInvoice: async () => {
          if (behave.shift() === "unknown") throw new OutcomeUnknown();
        },
        readOne: async (_e: string, id: string) => ({ id, syncToken: "5" }),
        invoiceLink: async () => null,
        accounts: async () => [],
        departments: async () => [],
        preferences: async () => ({ classes: false, locations: false }),
      },
    }) as any,
  });
}

function seed(over: { link?: Row } = {}) {
  seq = 0;
  t = 0;
  nextId = 900;
  answers.clear();
  writes = [];
  updates = [];
  behave = [];
  cdc = {};
  reads = [];
  failRead = null;
  db = {
    hoa_organizations: [{ id: ORG, allocation_order: null }],
    finance_funds: [
      { id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", date_created: "2026-01-01" },
    ],
    hoa_connections: [
      { id: "conn-1", organization: ORG, category: "accounting", provider: "demo", label: "Sample", status: "active", secret: sealCredentials({}, ORG, KEYS).sealed, settings: null, last_ok_at: null, last_error: null },
    ],
    quickbooks_links: [
      {
        id: LINK, organization: ORG, connection: "conn-1", realm_id: REALM, company_name: "Sample", environment: "demo", mode: "app_leads", status: "live",
        cutover_date: null, backfill_cursor: null, cdc_since: new Date(NOW.getTime() - 3_600_000).toISOString(), dirty_since: null, lease_until: null, lease_owner: null,
        last_run_at: null, connected_at: "2026-12-01T00:00:00.000Z", date_created: "2026-12-01T00:00:00.000Z",
        offline_recorder: "app", push_from: "2026-12-01", push_state: "on", tracking: null, ...(over.link ?? {}),
      },
    ],
    quickbooks_customer_map: [{ id: "cm-1", organization: ORG, link: LINK, qbo_customer_id: "cu-1", display_name: "4B Reyes", unit: "u-1", member: "m-1", status: "confirmed", needs_backfill: false }],
    quickbooks_fund_map: [],
    quickbooks_account_map: [
      { id: "am-1", organization: ORG, link: LINK, role: "item", fund: null, request_type: null, qbo_id: "it-1" },
      { id: "am-2", organization: ORG, link: LINK, role: "clearing", fund: null, request_type: null, qbo_id: "ac-clear" },
      { id: "am-3", organization: ORG, link: LINK, role: "receivable", fund: null, request_type: null, qbo_id: "ac-ar" },
      { id: "am-4", organization: ORG, link: LINK, role: "bank", fund: "f-op", request_type: null, qbo_id: "ac-bank" },
      { id: "am-5", organization: ORG, link: LINK, role: "fee", fund: null, request_type: null, qbo_id: "ac-fee" },
    ],
    quickbooks_outbox: [],
    quickbooks_holds: [],
    quickbooks_sync_runs: [],
    hoa_units: [{ id: "u-1", organization: ORG, unit_number: "4B" }],
    payment_requests: [
      { id: "ch-1", organization: ORG, member: "m-1", unit: "u-1", fund: null, request_type: "monthly_dues", title: "Dues", amount: 300, amount_paid: 300, status: "paid", source: "schedule", period_start: "2026-12-01", date_created: "2026-12-01T08:00:00.000Z", due_date: "2026-12-10", origin: null, qbo_id: null },
    ],
    payment_transactions: [
      { id: "tx-1", organization: ORG, member: "m-1", unit: "u-1", status: "succeeded", amount: 300, convenience_fee: 0, net_amount: 291, livemode: false, origin: null, stripe_payment_intent_id: "pi_1", date_created: "2026-12-03T10:00:00.000Z", method: null, received_on: null, payout: null },
    ],
    payment_allocations: [{ id: "al-1", organization: ORG, transaction: "tx-1", payment_request: "ch-1", kind: "payment", amount: 300, date: "2026-12-03", refund_ref: null }],
    stripe_payouts: [],
    fund_transfers: [],
  };
}

const outbox = (key: string) => db.quickbooks_outbox!.find((r) => r.dedupe_key === key);
const linkRow = () => db.quickbooks_links!.find((l) => l.id === LINK)!;

beforeEach(() => {
  seed();
  install();
  process.env.QUICKBOOKS_PUSH = "1";
  process.env.RECEIVABLES_FIELDS = "1";
  process.env.FUNDS_DEDUPE_KEYS = "0";
});
afterEach(() => {
  restore?.();
  restore = null;
  delete process.env.QUICKBOOKS_PUSH;
  delete process.env.RECEIVABLES_FIELDS;
});

describe("a Zelle payment goes to the bank of the account it landed in", () => {
  beforeEach(() => {
    process.env.PAYMENT_OPTIONS = "1";
    db.finance_funds!.push({ id: "f-res", organization: ORG, name: "Reserve", kind: "reserve", status: "active", date_created: "2026-01-02", pay_to: "pt-res" });
    db.pay_to_accounts = [
      { id: "pt-main", organization: ORG, bank_account: null, is_default: true, status: "active" },
      { id: "pt-res", organization: ORG, bank_account: "ba-res", is_default: false, status: "active" },
    ];
    db.bank_accounts = [{ id: "ba-res", organization: ORG, fund: null }];
    db.quickbooks_account_map!.push({ id: "am-6", organization: ORG, link: LINK, role: "bank", fund: "f-res", request_type: null, qbo_id: "ac-res" });
    Object.assign(db.payment_transactions![0]!, { method: "zelle", received_on: "2026-12-03", livemode: null, stripe_payment_intent_id: "offline_1", deposit: null });
  });
  afterEach(() => {
    delete process.env.PAYMENT_OPTIONS;
  });
  const depositedTo = async () =>
    (await push.readPushState({ orgId: ORG, link: { ...linkRow() } as any, operatingFundId: "f-op", fundNames: {} })).state.transactions[0]!.landedFundIds;

  it("by the fund's pay-to, then the matched notice, then the deposit's account", async () => {
    expect(await depositedTo()).toEqual(["f-op"]); // the charge is Operating's, sent to the default
    db.payment_requests![0]!.fund = "f-res";
    expect(await depositedTo()).toEqual(["f-res"]);
    db.payment_notices = [{ id: "n-1", organization: ORG, status: "matched", transaction: "tx-1", pay_to: "pt-main" }];
    expect(await depositedTo()).toEqual(["f-op"]);
    db.payment_deposits = [{ id: "dep-1", organization: ORG, bank_account: "ba-res" }];
    db.payment_transactions![0]!.deposit = "dep-1";
    expect(await depositedTo()).toEqual(["f-res"]);
  });

  it("a bank line keeps what the rest said, and when it was matched, for a payment written before it", async () => {
    db.payment_deposits = [{ id: "dep-1", organization: ORG, bank_account: null }];
    db.bank_transactions = [{ id: "bt-1", organization: ORG, account: "ba-res", deposit: "dep-1", removed_at: null, matched_at: "2026-12-05T10:00:00.000Z" }];
    db.payment_transactions![0]!.deposit = "dep-1";
    const t = (await push.readPushState({ orgId: ORG, link: { ...linkRow() } as any, operatingFundId: "f-op", fundNames: {} })).state.transactions[0]!;
    expect(t).toMatchObject({ landedFundIds: ["f-res"], landedBeforeBankFundIds: ["f-op"], bankSeenAt: "2026-12-05T10:00:00.000Z" });
  });
});

describe("the phase after the copy", () => {
  it("writes the invoice, then its payment on the next pass, and stamps our rows", async () => {
    const first = await runSyncPass({ id: LINK }, opts());
    expect(first).toMatchObject({ outcome: "ok", push: { sent: 1, stopped: null } });
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "sent", qbo_entity: "Invoice", qbo_id: "901", amount: 300, request_id: expect.stringMatching(/^[0-9a-f]{40}$/) });
    // The payment waits for its invoice in the same list.
    expect(outbox("wait:payment:tx-1")).toMatchObject({ status: "waiting", reason: "invoice_waiting" });
    expect(db.payment_requests![0]).toMatchObject({ qbo_realm: REALM, qbo_id: "901", origin: "app" });

    later();
    const second = await runSyncPass({ id: LINK }, opts());
    expect(second.push).toMatchObject({ sent: 1 });
    expect(outbox("pay:tx-1")).toMatchObject({ status: "sent", qbo_entity: "Payment", qbo_id: "902" });
    expect(outbox("wait:payment:tx-1")!.status).toBe("not_needed");
    expect(db.payment_transactions![0]).toMatchObject({ qbo_realm: REALM, qbo_id: "902", origin: "app" });
    expect(writes.map((w) => w.entity)).toEqual(["Invoice", "Payment"]);

    // Plan, apply, plan: nothing more.
    later();
    expect((await runSyncPass({ id: LINK }, opts())).push).toMatchObject({ planned: 0, sent: 0 });
    expect(writes).toHaveLength(2);
  });

  it("a lost answer, then adopted: the next copy meets our marker and the invoice is not written twice", async () => {
    behave = ["unknown"];
    await runSyncPass({ id: LINK }, opts());
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "unknown", attempts: 1 });
    expect(writes).toHaveLength(1);

    later();
    cdc = { Invoice: [{ Id: "777", SyncToken: "2", TotalAmt: 300, TxnDate: "2026-12-01", CustomerRef: { value: "cu-1" }, PrivateNote: "HOA Connect hc:ch-1", Line: [] }] };
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.outcome).toBe("ok");
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "sent", qbo_id: "777", sync_token: "2" });
    expect(db.payment_requests!.filter((c) => c.qbo_id === "777")).toHaveLength(1); // ours, not a copy
    expect(writes.map((w) => w.entity)).toEqual(["Invoice", "Payment"]);
    expect(db.quickbooks_holds).toHaveLength(0);
  });

  it("a lost answer the copy did not meet is sent again with the same request id, never in the pass that lost it", async () => {
    behave = ["unknown"];
    const first = await runSyncPass({ id: LINK }, opts());
    expect(first.push).toMatchObject({ unknown: 1, sent: 0 });
    const lost = outbox("inv:ch-1:cu-1")!;

    // Phase again inside the same copy's time: not sent.
    await push.runPushPhase(
      { orgId: ORG, link: { ...linkRow() }, operatingFundId: "f-op", fundNames: {} },
      { send: push.connectionSender(db.hoa_connections![0] as any, { now, keys: KEYS }), now, clock, deadline: t + 30_000, copyStartedAt: new Date(NOW.getTime() - 1).toISOString() }
    );
    expect(writes).toHaveLength(1);

    later();
    await runSyncPass({ id: LINK }, opts());
    expect(writes.map((w) => w.requestId)).toEqual([lost.request_id, lost.request_id]);
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "sent", attempts: 2 });
  });

  describe("an invoice that changes", () => {
    const invoice = (over: Row) => ({ Id: "901", SyncToken: "3", TotalAmt: 300, TxnDate: "2026-12-01", CustomerRef: { value: "cu-1" }, PrivateNote: "HOA Connect hc:ch-1", Line: [], ...over });
    beforeEach(() => {
      Object.assign(db.payment_requests![0]!, { status: "active", amount_paid: 0 });
      db.payment_transactions = [];
      db.payment_allocations = [];
    });

    it("a lost update the copy meets is adopted, not held as changed in QuickBooks", async () => {
      await runSyncPass({ id: LINK }, opts());
      later();
      db.payment_requests![0]!.amount = 250;
      behave = ["unknown"];
      await runSyncPass({ id: LINK }, opts());
      const row = db.quickbooks_outbox!.find((r) => r.kind === "invoice_update")!;
      expect(row).toMatchObject({ status: "unknown", amount: 250 });
      later();
      cdc = { Invoice: [invoice({ TotalAmt: 250 })] };
      await runSyncPass({ id: LINK }, opts());
      expect(row).toMatchObject({ status: "sent", qbo_id: "901", sync_token: "3" });
      expect(outbox("inv:ch-1:cu-1")!.sync_token).toBe("3");
      expect(db.quickbooks_holds).toHaveLength(0);
      expect(updates).toHaveLength(1);
      // Someone else's change is still held.
      later();
      cdc = { Invoice: [invoice({ TotalAmt: 111, SyncToken: "4" })] };
      await runSyncPass({ id: LINK }, opts());
      expect(db.quickbooks_holds).toEqual([expect.objectContaining({ reason: "changed_in_quickbooks" })]);
    });

    it("a lost void the copy meets is adopted, not held as deleted in QuickBooks", async () => {
      await runSyncPass({ id: LINK }, opts());
      later();
      db.payment_requests![0]!.status = "canceled";
      behave = ["unknown"];
      await runSyncPass({ id: LINK }, opts());
      expect(outbox("invv:ch-1:cu-1")!.status).toBe("unknown");
      later();
      cdc = { Invoice: [invoice({ TotalAmt: 0, PrivateNote: "Voided HOA Connect hc:ch-1" })] };
      await runSyncPass({ id: LINK }, opts());
      expect(outbox("invv:ch-1:cu-1")).toMatchObject({ status: "sent", qbo_id: "901" });
      expect(db.quickbooks_holds).toHaveLength(0);
    });

    it("a lost invoice sent again after the charge changed is updated at once: QuickBooks may answer with the first one", async () => {
      behave = ["unknown"];
      await runSyncPass({ id: LINK }, opts());
      later();
      db.payment_requests![0]!.amount = 250;
      const r = await runSyncPass({ id: LINK }, opts());
      expect(r.push).toMatchObject({ sent: 1, stopped: null });
      expect(writes.map((w) => w.requestId)).toEqual([writes[0]!.requestId, writes[0]!.requestId]);
      expect(updates).toHaveLength(1);
      expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "sent", amount: 250, sync_token: "1" });
      later();
      expect((await runSyncPass({ id: LINK }, opts())).push).toMatchObject({ planned: 0, sent: 0 });
    });

    it("canceled while the invoice's answer is lost: the void waits, and nothing else stops for it", async () => {
      behave = ["unknown"];
      await runSyncPass({ id: LINK }, opts());
      later();
      db.payment_requests![0]!.status = "canceled";
      const other = { ...db.payment_requests![0]!, id: "ch-2", status: "active", amount: 40, amount_paid: 0 };
      db.payment_requests!.push(other);
      const r = await runSyncPass({ id: LINK }, opts());
      expect(r.push).toMatchObject({ stopped: null });
      expect(outbox("inv:ch-2:cu-1")!.status).toBe("sent");
      expect(outbox("invv:ch-1:cu-1")!.status).toBe("waiting");
    });
  });

  it("two workers, one send", async () => {
    await runSyncPass({ id: LINK }, opts({}));
    later();
    // Both read the waiting payment row before either claims it.
    const ctx = { orgId: ORG, link: { ...linkRow() }, operatingFundId: "f-op", fundNames: {} };
    const deps = () => ({ send: push.connectionSender(db.hoa_connections![0] as any, { now, keys: KEYS }), now, clock, deadline: t + 30_000, copyStartedAt: now().toISOString() });
    const [a, b] = await Promise.all([push.runPushPhase(ctx, deps()), push.runPushPhase(ctx, deps())]);
    expect(writes.filter((w) => w.entity === "Payment")).toHaveLength(1);
    expect(a.sent + b.sent).toBe(1);
    expect(db.quickbooks_outbox!.filter((r) => r.dedupe_key === "pay:tx-1")).toHaveLength(1);
  });
});

describe("QuickBooks' answers", () => {
  it("429: waits at least as long as asked, keeps its place and stops sending", async () => {
    behave = ["429"];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "ok", push: { stopped: "rate_limited" } });
    const row = outbox("inv:ch-1:cu-1")!;
    expect(row).toMatchObject({ status: "waiting", reason: "rate_limited", lease_until: null });
    expect(Date.parse(row.next_try) - now().getTime()).toBeGreaterThanOrEqual(90_000);
  });

  it("5xx: waits a minute, then five", async () => {
    behave = ["5xx"];
    await runSyncPass({ id: LINK }, opts());
    const row = outbox("inv:ch-1:cu-1")!;
    expect(row).toMatchObject({ status: "waiting", reason: "quickbooks_down", attempts: 1 });
    expect(Date.parse(row.next_try) - now().getTime()).toBe(60_000);
    // Not yet due.
    later(30_000);
    await runSyncPass({ id: LINK }, opts({ trigger: "manual" }));
    expect(writes).toHaveLength(1);
    later(60_000);
    behave = ["5xx"];
    await runSyncPass({ id: LINK }, opts({ trigger: "manual" }));
    expect(Date.parse(outbox("inv:ch-1:cu-1")!.next_try) - now().getTime()).toBe(5 * 60_000);
  });

  it("a 5xx answer to a write is a lost answer: unknown, sending stops, and it goes again only with the same request id after a copy", async () => {
    db.payment_requests!.push({ ...db.payment_requests![0]!, id: "ch-2", period_start: "2026-12-02", date_created: "2026-12-02T08:00:00.000Z", amount_paid: 0, status: "pending" });
    behave = ["5xx-answer"];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.push).toMatchObject({ unknown: 1, sent: 0, stopped: "down" });
    expect(writes).toHaveLength(1); // the second invoice was not tried
    const lost = outbox("inv:ch-1:cu-1")!;
    expect(lost).toMatchObject({ status: "unknown", lease_until: null });
    later();
    await runSyncPass({ id: LINK }, opts());
    expect(writes.filter((w) => w.requestId === lost.request_id)).toHaveLength(2);
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "sent" });
  });

  it("a stale SyncToken: read once, then try once more with a new request id (an answer kept for the old one is not taken again)", async () => {
    await runSyncPass({ id: LINK }, opts());
    db.payment_requests![0]!.title = "Dues, December";
    later();
    behave = ["stale"];
    await runSyncPass({ id: LINK }, opts());
    expect(updates).toHaveLength(2);
    expect(updates[1]!.syncToken).toBe("5"); // as read back
    expect(updates[1]!.requestId).not.toBe(updates[0]!.requestId);
    expect(db.quickbooks_outbox!.find((r) => String(r.dedupe_key).startsWith("invu:"))).toMatchObject({ status: "sent" });
  });

  it("400: needs a person, with Intuit's code; it is not sent again by itself", async () => {
    behave = ["400"];
    await runSyncPass({ id: LINK }, opts());
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "needs_person", reason: "refused:6000" });
    later();
    await runSyncPass({ id: LINK }, opts());
    expect(writes.filter((w) => w.entity === "Invoice")).toHaveLength(1);
  });

  it("6210: closed books", async () => {
    behave = ["6210"];
    await runSyncPass({ id: LINK }, opts());
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "needs_person", reason: "closed_period" });
  });

  it("401: the link becomes failing and the row keeps its place", async () => {
    behave = ["401"];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.push).toMatchObject({ stopped: "auth", linkFailing: true });
    expect(linkRow().status).toBe("failing");
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "waiting", attempts: 0, reason: "sign_in" });
  });

  it("a failing send, or a failing read in the phase, leaves the copy ok", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    behave = ["throw"];
    expect(await runSyncPass({ id: LINK }, opts())).toMatchObject({ outcome: "ok", error: null });
    later();
    failRead = "quickbooks_account_map";
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "ok", error: null });
    expect(r.push).toBeUndefined();
    expect(db.quickbooks_sync_runs!.every((r) => r.outcome === "ok")).toBe(true);
    quiet.mockRestore();
  });

  it("the budget: no send starts without time left, and the copy keeps its reserve", async () => {
    const r = await push.runPushPhase(
      { orgId: ORG, link: { ...linkRow() }, operatingFundId: "f-op", fundNames: {} },
      { send: push.connectionSender(db.hoa_connections![0] as any, { now, keys: KEYS }), now, clock, deadline: t + 1_000, copyStartedAt: now().toISOString() }
    );
    expect(r).toMatchObject({ stopped: "budget", sent: 0, planned: 1 });
    expect(writes).toHaveLength(0);
    expect(outbox("inv:ch-1:cu-1")).toMatchObject({ status: "waiting", attempts: 0 });
  });

  it("paused queues and sends nothing", async () => {
    linkRow().push_state = "paused";
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.push).toMatchObject({ stopped: "paused", planned: 1 });
    expect(writes).toHaveLength(0);
    expect(outbox("inv:ch-1:cu-1")!.status).toBe("waiting");
  });
});

describe("test money and a production company", () => {
  it("a test-mode online payment is never written to a production link; the invoice is", async () => {
    linkRow().environment = "production";
    await runSyncPass({ id: LINK }, opts());
    later();
    await runSyncPass({ id: LINK }, opts());
    expect(writes.map((w) => w.entity)).toEqual(["Invoice"]);
    expect(db.quickbooks_outbox!.some((r) => r.kind === "payment")).toBe(false);
  });
});

describe("the copy sorts what it reads while HOA Connect writes", () => {
  it("a payment entered in QuickBooks while the app records is held, not copied", async () => {
    cdc = { Payment: [{ Id: "p-55", SyncToken: "0", TotalAmt: 80, TxnDate: "2026-12-04", CustomerRef: { value: "cu-1" }, Line: [] }] };
    await runSyncPass({ id: LINK }, opts());
    expect(db.quickbooks_holds).toEqual([expect.objectContaining({ hold_key: `${REALM}:Payment:p-55`, reason: "recorded_in_quickbooks", status: "open", amount: 80 })]);
    expect(db.payment_transactions!.some((t) => String(t.stripe_payment_intent_id).startsWith("qbo_"))).toBe(false);
    // Read again: one hold, not two.
    later();
    await runSyncPass({ id: LINK }, opts());
    expect(db.quickbooks_holds).toHaveLength(1);
  });

  it("the same cents for the same customer within three days of ours is a possible duplicate, and ours waits", async () => {
    cdc = { Payment: [{ Id: "p-56", SyncToken: "0", TotalAmt: 300, TxnDate: "2026-12-05", CustomerRef: { value: "cu-1" }, Line: [] }] };
    await runSyncPass({ id: LINK }, opts());
    expect(db.quickbooks_holds![0]).toMatchObject({ reason: "possible_duplicate", transaction: "tx-1" });
    later();
    cdc = {};
    await runSyncPass({ id: LINK }, opts());
    expect(outbox("wait:payment:tx-1")).toMatchObject({ status: "needs_person", reason: "possible_duplicate" });
    expect(writes.map((w) => w.entity)).toEqual(["Invoice"]);
  });
});

describe("with QUICKBOOKS_PUSH unset", () => {
  it("the sync names no new field or collection, and writes nothing to QuickBooks", async () => {
    delete process.env.QUICKBOOKS_PUSH;
    cdc = { Payment: [{ Id: "p-55", SyncToken: "0", TotalAmt: 80, TxnDate: "2026-12-04", CustomerRef: { value: "cu-1" }, Line: [] }] };
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.outcome).toBe("ok");
    expect(r.push).toBeUndefined();
    expect(writes).toHaveLength(0);
    const NEW = ["quickbooks_outbox", "quickbooks_holds", "quickbooks_account_map"];
    const NEW_FIELDS = ["origin", "push_from", "push_state", "offline_recorder", "tracking", "active_key"];
    for (const line of reads) {
      const [collection, fields] = line.split("|");
      expect(NEW).not.toContain(collection);
      for (const f of fields!.split(",")) expect(NEW_FIELDS).not.toContain(f);
    }
    expect(db.quickbooks_holds).toHaveLength(0);
  });
});
