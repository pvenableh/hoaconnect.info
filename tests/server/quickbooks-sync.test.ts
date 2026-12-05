/**
 * The QuickBooks sync worker (core/server/quickbooks/sync.ts;
 * docs/spec-quickbooks.md §5, §7): the demo adapter's sample company (the
 * same shapes as tests/fixtures/quickbooks) over an in-memory Directus. No
 * network: the demo adapter calls nothing, and `fetch` is a trap.
 *
 * - the backfill copies the sample company page by page, and every
 *   transaction's allocations sum to its net, to the cent;
 * - a crash mid-pass resumes from the saved cursor and ends where a clean run
 *   ends (no duplicate row);
 * - a replay of every page writes nothing;
 * - the lease refuses a second runner, and a pass that lost it stops;
 * - the budget stops a pass as `partial`, QuickBooks' 429 as `rate_limited`;
 *   both write the run and release the lease;
 * - change-data-capture: a deleted invoice cancels its charges and its
 *   payment becomes credit; customers confirmed later are mirrored;
 * - the cron's order and its no-op before the schema; the org routes.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matches } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  createItem: (collection: string, data: any, query?: any) => ({ cmd: "createMany", collection, data: [data], query, one: true }),
  createItems: (collection: string, data: any[], query?: any) => ({ cmd: "createMany", collection, data, query }),
  updateItem: (collection: string, id: string, data: any, query?: any) => ({ cmd: "update", collection, id, data, query }),
  updateItems: (collection: string, ids: any, data: any, query?: any) => ({ cmd: "updateMany", collection, ids, data, query }),
  updateItemsBatch: (collection: string, items: any[]) => ({ cmd: "updateBatch", collection, items }),
  deleteItems: (collection: string, ids: any) => ({ cmd: "delete", collection, ids }),
  deleteItem: (collection: string, id: string) => ({ cmd: "delete", collection, ids: [id] }),
}));
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({
  ...(await orig<any>()),
  readItemsBatch: async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    for (const [k, spec] of Object.entries(specs)) out[k] = await (globalThis as any).getTypedDirectus().request({ cmd: "read", collection: spec.collection, query: spec });
    return out;
  },
}));
vi.mock("#core/server/quickbooks/oauth", async (orig) => ({
  ...(await orig<any>()),
  quickbooksOrgId: async (_event: unknown, given: unknown) => String(given ?? ""),
  quickbooksGate: async (_event: unknown, _orgId: string, need: string) => {
    if (gateRefuses.includes(need)) throw Object.assign(new Error("forbidden"), { statusCode: 403 });
    return { userId: "uA", isAdmin: true, access: {}, org: null };
  },
}));

// ---- an in-memory Directus -------------------------------------------------

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let log: string[] = [];
let seq = 0;
let schemaMissing = false;
let gateRefuses: string[] = [];
const ledger: any[] = [];
/** Throw on the n-th write with this label (then run `then`). */
let crashOn: { label: string; nth: number; then?: () => void; pass?: boolean } | null = null;
/** Awaited before each create (a racing writer runs here). */
let beforeCreate: ((label: string) => Promise<void>) | null = null;
/**
 * The lease race (sync.ts takeLease): Directus runs an update-by-filter as a
 * read then a write, so two runners starting together can both see their own
 * name. While set, the lease clauses of a link update match whoever asks.
 */
let leaseBlind = false;
const withoutLease = (filter: any): any =>
  filter?._and ? { ...filter, _and: filter._and.filter((f: any) => !JSON.stringify(f).includes("lease_")) } : filter;

const UNIQUE: Record<string, string[]> = {
  payment_transactions: ["stripe_payment_intent_id"],
  payment_allocations: ["dedupe_key"],
  payment_requests: ["dedupe_key"],
};
const forbidden = () => Object.assign(new Error("forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
const duplicate = () => Object.assign(new Error("duplicate"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });

function shape(row: Row, fields?: readonly string[]): Row {
  if (!fields) return structuredClone(row);
  const out: Row = {};
  for (const f of fields) {
    const [head, sub] = f.split(".");
    if (sub) {
      const org = (db.hoa_organizations ?? []).find((o) => o.id === row[head!]);
      out[head!] = { ...(out[head!] ?? {}), [sub]: org?.[sub] ?? null };
    } else out[f] = row[f] === undefined ? null : structuredClone(row[f]);
  }
  return out;
}

function hit(label: string) {
  log.push(label);
  if (crashOn && label === crashOn.label && --crashOn.nth === 0) {
    const c = crashOn;
    crashOn = null;
    c.then?.();
    if (!c.pass) throw new Error("crash");
  }
}

const where = (collection: string, filter: any) => (db[collection] ??= []).filter((r) => matches(db as any, collection, r, filter));

vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => {
    const c: string = cmd.collection;
    if (schemaMissing && c.startsWith("quickbooks_")) throw forbidden();
    const table = (db[c] ??= []);
    switch (cmd.cmd) {
      case "read": {
        log.push(`read:${c}`);
        const q = cmd.query ?? {};
        let rows = where(c, q.filter);
        for (const s of [...(q.sort ?? [])].reverse()) {
          const desc = s.startsWith("-");
          const k = desc ? s.slice(1) : s;
          rows = [...rows].sort((a, b) => (desc ? -1 : 1) * String(a[k] ?? "").localeCompare(String(b[k] ?? "")));
        }
        if (q.offset) rows = rows.slice(q.offset);
        if (q.limit && q.limit > 0) rows = rows.slice(0, q.limit);
        return rows.map((r) => shape(r, q.fields));
      }
      case "createMany": {
        await beforeCreate?.(`create:${c}`);
        hit(`create:${c}`);
        const made = cmd.data.map((d: Row) => ({ id: `${c}-${++seq}`, date_created: NOW.toISOString(), ...structuredClone(d) }));
        for (const f of UNIQUE[c] ?? []) {
          for (const m of made) if (m[f] != null && [...table, ...made.filter((x: Row) => x !== m)].some((r) => r[f] === m[f])) throw duplicate();
        }
        table.push(...made);
        const out = made.map((r: Row) => shape(r, cmd.query?.fields));
        return cmd.one ? out[0] : out;
      }
      case "update": {
        hit(`update:${c}`);
        const row = table.find((r) => r.id === cmd.id);
        if (row) Object.assign(row, structuredClone(cmd.data));
        return row ? shape(row, cmd.query?.fields) : null;
      }
      case "updateMany": {
        hit(`updateMany:${c}`);
        const rows = Array.isArray(cmd.ids) ? table.filter((r) => cmd.ids.includes(r.id)) : where(c, leaseBlind && c === "quickbooks_links" ? withoutLease(cmd.ids.filter) : cmd.ids.filter);
        for (const r of rows) Object.assign(r, structuredClone(cmd.data));
        return rows.map((r) => shape(r, cmd.query?.fields));
      }
      case "updateBatch": {
        hit(`batch:${c}`);
        for (const { id, ...data } of cmd.items) Object.assign(table.find((r) => r.id === id)!, structuredClone(data));
        return cmd.items.map((i: Row) => ({ id: i.id }));
      }
      case "delete": {
        hit(`delete:${c}`);
        db[c] = table.filter((r) => !cmd.ids.includes(r.id));
        return null;
      }
    }
    throw new Error(`unknown ${cmd.cmd}`);
  },
}));
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage ?? "error"), o));
const KEY = randomBytes(32).toString("base64");
vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: KEY, public: {} }));
vi.stubGlobal("writeAuditEntry", async (e: any) => void ledger.push(e));
vi.stubGlobal("defineEventHandler", (h: any) => h);
vi.stubGlobal("readBody", async (e: any) => e.body ?? {});
vi.stubGlobal("getQuery", (e: any) => e.query ?? {});
vi.stubGlobal("fetch", () => {
  throw new Error("no network in tests");
});

const { connectionKeysFrom, sealCredentials } = await import("#core/server/utils/connection-secrets");
const { registerAdapter } = await import("#core/server/connections/index");
const { demoAccountingAdapter } = await import("#core/server/connections/demo");
const { ProviderFailure } = await import("#core/server/connections/call");
const { RateLimited } = await import("#core/server/connections/quickbooks");
const { DEMO_QBO_REALM } = await import("#core/shared/demo/quickbooks-sample");
const { cents } = await import("#core/shared/money/charge-corrections");
const sync = await import("#core/server/quickbooks/sync");
const { runSyncPass, takeLease, syncDue, cronQueue } = sync;

const NOW = new Date("2026-12-05T12:00:00.000Z");
const ORG = "org-1";
const REALM = DEMO_QBO_REALM;
const KEYS = connectionKeysFrom(KEY);
const LINK = "link-1";

let t = 0;
const clock = () => t;
const now = () => new Date(NOW.getTime() + t);
const opts = (extra: Record<string, unknown> = {}) => ({ trigger: "cron" as const, keys: KEYS, now, clock, ...extra });

// ---- the demo adapter, watched ----------------------------------------------

let adapterCalls: string[] = [];
let onCall: ((what: string) => void) | null = null;
let restoreAdapter: (() => void) | null = null;
function watchAdapter(override: Partial<ReturnType<typeof demoAccountingAdapter>> = {}) {
  restoreAdapter?.();
  restoreAdapter = registerAdapter({
    provider: "demo",
    credentialFields: [],
    create: () => {
      const a = { ...demoAccountingAdapter(), ...override };
      return {
        ...a,
        companyInfo: () => (adapterCalls.push("CompanyInfo"), onCall?.("CompanyInfo"), a.companyInfo()),
        query: ((entity: any, input: any) => (adapterCalls.push(entity), onCall?.(entity), a.query(entity, input))) as any,
        changedSince: ((entities: any, since: string) => (adapterCalls.push("cdc"), onCall?.("cdc"), a.changedSince(entities, since))) as any,
      };
    },
  });
}

function seed(customers: Record<string, string | null> = { "cu-1": "m-1", "cu-2": "m-2", "cu-3": "m-3" }) {
  seq = 0;
  t = 0;
  db = {
    hoa_organizations: [{ id: ORG, allocation_order: null, modules: { finance_level: "track" } }],
    finance_funds: [
      { id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", date_created: "2026-01-01" },
      { id: "f-res", organization: ORG, name: "Reserve", kind: "reserve", status: "active", date_created: "2026-01-01" },
      { id: "f-roof", organization: ORG, name: "Roof", kind: "special_assessment", status: "active", date_created: "2026-01-01" },
    ],
    hoa_connections: [
      { id: "conn-1", organization: ORG, category: "accounting", provider: "demo", label: "Harbor", status: "active", secret: sealCredentials({}, ORG, KEYS).sealed, settings: null, last_ok_at: null, last_error: null },
    ],
    quickbooks_links: [
      {
        id: LINK, organization: ORG, connection: "conn-1", realm_id: REALM, company_name: "Harbor Books (Sample)", environment: "demo", mode: "quickbooks_leads",
        status: "backfilling", cutover_date: null, backfill_cursor: null, cdc_since: null, dirty_since: null, lease_until: null, lease_owner: null,
        last_run_at: null, connected_at: "2026-12-05T11:00:00.000Z", date_created: "2026-12-05T11:00:00.000Z",
      },
    ],
    quickbooks_customer_map: Object.entries(customers).map(([qbo, member], i) => ({
      id: `cm-row-${i}`, organization: ORG, link: LINK, qbo_customer_id: qbo, display_name: qbo, address: null,
      member, unit: member ? `u-${member}` : null, status: member ? "confirmed" : "unmatched", needs_backfill: false,
    })),
    quickbooks_fund_map: [
      { id: "fm-1", organization: ORG, link: LINK, qbo_kind: "class", qbo_id: "c-2", qbo_name: "Reserve", fund: "f-res", request_type: null },
      { id: "fm-2", organization: ORG, link: LINK, qbo_kind: "class", qbo_id: "c-3", qbo_name: "Roof assessment", fund: "f-roof", request_type: null },
      { id: "fm-3", organization: ORG, link: LINK, qbo_kind: "item", qbo_id: "i-4", qbo_name: "Roof special assessment", fund: "f-roof", request_type: "assessment" },
    ],
    quickbooks_sync_runs: [],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
  };
  log = [];
  adapterCalls = [];
  ledger.length = 0;
}

const link = () => db.quickbooks_links!.find((l) => l.id === LINK)!;
const mirrorWrites = () => log.filter((l) => /^(create|update|updateMany|batch):(payment_|quickbooks_customer_map|quickbooks_fund_map)/.test(l));

/** The mirror, by keys rather than ids: comparable across runs. */
function snapshot() {
  const chargeKey = new Map(db.payment_requests!.map((r) => [r.id, r.metadata?.qbo?.key]));
  const txKey = new Map(db.payment_transactions!.map((r) => [r.id, r.stripe_payment_intent_id]));
  return {
    charges: db.payment_requests!.map((r) => ({ key: r.metadata.qbo.key, amount: r.amount, paid: r.amount_paid, status: r.status, fund: r.fund, member: r.member })).sort((a, b) => a.key.localeCompare(b.key)),
    txs: db.payment_transactions!.map((r) => ({ intent: r.stripe_payment_intent_id, amount: r.amount, net: r.net_amount, status: r.status })).sort((a, b) => a.intent.localeCompare(b.intent)),
    allocs: db.payment_allocations!
      .map((a) => [txKey.get(a.transaction), chargeKey.get(a.payment_request) ?? null, a.kind, a.amount, a.fund, a.refund_ref].join("|"))
      .sort(),
  };
}

/** Every mirrored transaction's allocations sum to its net, in cents. */
function expectNets() {
  for (const tx of db.payment_transactions!) {
    const sum = db.payment_allocations!.filter((a) => a.transaction === tx.id).reduce((s, a) => s + cents(a.amount), 0);
    expect({ tx: tx.stripe_payment_intent_id, sum }).toEqual({ tx: tx.stripe_payment_intent_id, sum: tx.status === "succeeded" ? cents(tx.amount) : 0 });
  }
  for (const c of db.payment_requests!) {
    const on = db.payment_allocations!.filter((a) => a.payment_request === c.id).reduce((s, a) => s + cents(a.amount), 0);
    expect({ charge: c.metadata.qbo.key, paid: cents(c.amount_paid) }).toEqual({ charge: c.metadata.qbo.key, paid: Math.min(cents(c.amount), on) });
  }
}

beforeEach(() => {
  seed();
  watchAdapter();
  schemaMissing = false;
  gateRefuses = [];
  crashOn = null;
  beforeCreate = null;
  leaseBlind = false;
  onCall = null;
  delete process.env.FUNDS_DEDUPE_KEYS;
  delete process.env.RECEIVABLES_FIELDS;
});
afterEach(() => {
  restoreAdapter?.();
  restoreAdapter = null;
});

// ---------------------------------------------------------------------------

describe("the backfill", () => {
  it("copies the sample company page by page; every transaction's allocations sum to its net", async () => {
    const r = await runSyncPass({ id: LINK }, opts({ trigger: "connect" }));
    expect(r).toMatchObject({ state: "ran", outcome: "ok", more: false, error: null, pages: 7 });
    expect(adapterCalls).toEqual(["CompanyInfo", "Class", "Item", "Customer", "Invoice", "CreditMemo", "Payment"]);
    expect(link()).toMatchObject({ status: "live", backfill_cursor: null, cdc_since: "2026-12-05T11:00:00.000Z", lease_owner: null, lease_until: null, last_error: null });

    // One charge per (invoice, fund): dues split Operating 190 / Reserve 25, the roof in its own fund.
    const charges = db.payment_requests!;
    expect(charges.map((c) => `${c.qbo_id}:${c.fund}:${c.amount}`).sort()).toEqual([
      "inv-1:f-op:190", "inv-1:f-res:25", "inv-2:f-op:190", "inv-2:f-res:25", "inv-3:f-op:190", "inv-3:f-res:25", "inv-4:f-roof:600",
    ]);
    expect(charges.every((c) => c.source === "quickbooks" && c.source_id === null && c.qbo_realm === REALM)).toBe(true);
    expect(charges.find((c) => c.qbo_id === "inv-4")).toMatchObject({ amount_paid: 200, amount_remaining: 400, status: "partially_paid", request_type: "assessment" });
    expect(charges.filter((c) => c.qbo_id === "inv-1").every((c) => c.status === "paid")).toBe(true);

    expect(db.payment_transactions!.map((t) => t.stripe_payment_intent_id).sort()).toEqual([
      `qbo_${REALM}_CreditMemo_cm-1`, `qbo_${REALM}_Payment_pay-1`, `qbo_${REALM}_Payment_pay-2`,
    ]);
    // Without RECEIVABLES_FIELDS the method and day go into notes.
    const pay2 = db.payment_transactions!.find((t) => t.qbo_id === "pay-2")!;
    expect(pay2).toMatchObject({ status: "succeeded", amount: 415, net_amount: 415, notes: expect.stringContaining("1208") });
    expect(pay2).not.toHaveProperty("method");
    expect(db.payment_allocations!.every((a) => /^qbo:.+:v1$/.test(a.refund_ref) && !("dedupe_key" in a))).toBe(true);
    expectNets();

    // Every customer, class and item has a map row; matching never calls Intuit.
    expect(db.quickbooks_customer_map!.map((c) => c.qbo_customer_id).sort()).toEqual(["cu-1", "cu-2", "cu-3", "cu-4", "cu-5", "cu-6"]);
    expect(db.quickbooks_fund_map!.map((f) => `${f.qbo_kind}:${f.qbo_id}`).sort()).toEqual(["class:c-1", "class:c-2", "class:c-3", "item:i-1", "item:i-2", "item:i-3", "item:i-4"]);

    expect(db.quickbooks_sync_runs).toEqual([
      expect.objectContaining({ organization: ORG, link: LINK, trigger: "connect", outcome: "ok", calls: 7, error: null, counts: expect.objectContaining({ created: 10 }) }),
    ]);
    expect(ledger).toEqual([expect.objectContaining({ event_type: "quickbooks_backfill_done", summary: "Copied 4 invoices and 2 payments from QuickBooks; 3 customers wait on matching." })]);
  });

  it("writes the replay keys and the receivables fields once their schema is applied", async () => {
    process.env.FUNDS_DEDUPE_KEYS = "1";
    process.env.RECEIVABLES_FIELDS = "1";
    await runSyncPass({ id: LINK }, opts());
    expect(db.payment_requests!.every((c) => c.dedupe_key === c.metadata.qbo.key)).toBe(true);
    expect(db.payment_allocations!.every((a) => typeof a.dedupe_key === "string" && a.dedupe_key.startsWith(a.refund_ref))).toBe(true);
    expect(db.payment_transactions!.find((t) => t.qbo_id === "pay-2")).toMatchObject({ method: "other", reference: "1208", received_on: "2026-11-12" });
    expect(db.payment_transactions!.find((t) => t.qbo_id === "cm-1")).toMatchObject({ method: "credit_memo" });
    expectNets();
  });

  it("a replay of every page writes nothing", async () => {
    await runSyncPass({ id: LINK }, opts());
    const before = snapshot();
    Object.assign(link(), { status: "backfilling", backfill_cursor: null });
    log = [];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "ok", counts: { created: 0, updated: 0, voided: 0 } });
    expect(mirrorWrites()).toEqual([]);
    expect(snapshot()).toEqual(before);
  });

  it.each([
    ["the credit memo's allocations", "create:payment_allocations", 1],
    ["the payments' commit, after their rows", "batch:payment_transactions", 2],
    ["the charges' settlement", "batch:payment_requests", 1],
  ])("resumes from the saved cursor after a crash on %s, and ends as a clean run ends", async (_what, label, nth) => {
    await runSyncPass({ id: LINK }, opts());
    const clean = snapshot();

    seed();
    crashOn = { label, nth };
    const first = await runSyncPass({ id: LINK }, opts());
    expect(first).toMatchObject({ outcome: "failed", error: expect.stringContaining("HOA Connect") });
    expect(link()).toMatchObject({ status: "backfilling", lease_owner: null });
    const resumedAt = link().backfill_cursor.entity;
    expect(["CreditMemo", "Payment"]).toContain(resumedAt);

    adapterCalls = [];
    const second = await runSyncPass({ id: LINK }, opts());
    expect(second.outcome).toBe("ok");
    expect(adapterCalls[0]).toBe(resumedAt);
    expect(snapshot()).toEqual(clean);
    expectNets();
    expect(db.quickbooks_sync_runs!.map((r) => r.outcome)).toEqual(["failed", "ok"]);
  });
});

describe("the lease", () => {
  it("refuses a second runner until it is released or runs out", async () => {
    expect(await takeLease(LINK, "runner-a", 60_000, NOW)).toBe(true);
    expect(await takeLease(LINK, "runner-b", 60_000, NOW)).toBe(false);
    expect(await takeLease(LINK, "runner-a", 60_000, NOW)).toBe(true);

    const busy = await runSyncPass({ id: LINK }, opts({ owner: "runner-b" }));
    expect(busy).toMatchObject({ state: "busy", outcome: null });
    expect(db.quickbooks_sync_runs).toEqual([]);
    expect(db.payment_requests).toEqual([]);
    expect(link().lease_owner).toBe("runner-a");

    expect(await takeLease(LINK, "runner-b", 60_000, new Date(NOW.getTime() + 61_000))).toBe(true);
  });

  it("a pass that lost its lease stops before its next page's writes", async () => {
    // Another runner takes over while the Class page is read.
    onCall = (what) => {
      if (what === "Class") link().lease_owner = "intruder";
    };
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "partial", error: "Another sync of this company took over.", pages: 1 });
    expect(db.quickbooks_fund_map!.map((f) => f.id)).toEqual(["fm-1", "fm-2", "fm-3"]);
    expect(link()).toMatchObject({ lease_owner: "intruder", backfill_cursor: { entity: "Class", startPosition: 1 } });
  });
});

describe("two passes racing past the lease (FUNDS_DEDUPE_KEYS=1)", () => {
  it.each([
    ["charges", "create:payment_requests"],
    ["transactions", "create:payment_transactions"],
    ["allocation rows", "create:payment_allocations"],
  ])("the second writer of %s is refused as already written, not failed; the mirror ends as a clean run ends", async (_what, label) => {
    process.env.FUNDS_DEDUPE_KEYS = "1";
    await runSyncPass({ id: LINK }, opts());
    const clean = snapshot();

    seed();
    leaseBlind = true;
    // Runner B starts in the same instant as A and writes the page A planned,
    // between A's read of what is stored and A's own write.
    let b: Awaited<ReturnType<typeof runSyncPass>> | null = null;
    beforeCreate = async (l) => {
      if (l !== label || b) return;
      beforeCreate = null;
      b = await runSyncPass({ id: LINK }, opts({ owner: "runner-b" }));
    };
    const a = await runSyncPass({ id: LINK }, opts({ owner: "runner-a" }));
    expect(b).toMatchObject({ state: "ran", outcome: "ok" });
    expect(a).toMatchObject({ state: "ran", outcome: "partial", more: true, error: "Another sync of this company wrote these rows first." });
    expect(link()).toMatchObject({ status: "live", last_error: null, lease_owner: null });
    expect(snapshot()).toEqual(clean);
    expectNets();

    // The next pass finds nothing left to write.
    leaseBlind = false;
    log = [];
    const next = await runSyncPass({ id: LINK }, opts());
    expect(next.outcome).toBe("ok");
    expect(mirrorWrites()).toEqual([]);
    expect(snapshot()).toEqual(clean);
  });
});

describe("stopping", () => {
  it("the budget stops a pass as partial; the next pass carries on from the cursor", async () => {
    onCall = () => void (t += 4_000);
    const r = await runSyncPass({ id: LINK }, opts({ budgetMs: 10_000 }));
    expect(r).toMatchObject({ outcome: "partial", more: true, pages: 3, error: null });
    expect(link()).toMatchObject({ status: "backfilling", backfill_cursor: expect.objectContaining({ entity: "Customer", startPosition: 1 }), lease_owner: null, last_error: null });
    expect(db.quickbooks_sync_runs![0]).toMatchObject({ outcome: "partial", calls: 3 });

    adapterCalls = [];
    const next = await runSyncPass({ id: LINK }, opts({ budgetMs: 60_000 }));
    expect(next).toMatchObject({ outcome: "ok", more: false });
    expect(adapterCalls).toEqual(["Customer", "Invoice", "CreditMemo", "Payment"]);
    expectNets();
  });

  it("QuickBooks' 429 stops the pass as rate_limited, cursor kept, lease released", async () => {
    await runSyncPass({ id: LINK }, opts({ budgetMs: 60_000 }));
    Object.assign(link(), { backfill_cursor: { entity: "Invoice", startPosition: 1 }, status: "backfilling" });
    watchAdapter({ query: async () => { throw new RateLimited(60_000); } });
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "rate_limited", more: true });
    expect(link()).toMatchObject({ backfill_cursor: { entity: "Invoice", startPosition: 1 }, lease_owner: null, last_error: expect.stringContaining("slow down") });
    expect(db.quickbooks_sync_runs!.at(-1)).toMatchObject({ outcome: "rate_limited" });
    // The connection is not marked as failing for it.
    expect(db.hoa_connections![0]).toMatchObject({ status: "active", last_error: null });
  });

  it("refused credentials fail the pass and set the link failing", async () => {
    watchAdapter({ companyInfo: async () => { throw new ProviderFailure("provider_auth"); } });
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "failed" });
    expect(link()).toMatchObject({ status: "failing", lease_owner: null, last_error: expect.stringContaining("refused") });
    expect(db.quickbooks_sync_runs![0]).toMatchObject({ outcome: "failed" });
  });
});

describe("after the backfill", () => {
  it("change-data-capture: a deleted invoice cancels its charges and its payment becomes credit", async () => {
    await runSyncPass({ id: LINK }, opts());
    link().dirty_since = "2026-12-05T11:30:00.000Z";
    watchAdapter({ changedSince: async () => ({ Invoice: [{ id: "inv-1", deleted: true }] }) as any });
    t += 60_000;
    const r = await runSyncPass({ id: LINK }, opts({ trigger: "webhook" }));
    expect(r).toMatchObject({ outcome: "ok", counts: expect.objectContaining({ voided: 2 }) });
    expect(adapterCalls.at(-1)).toBe("cdc");
    expect(db.payment_requests!.filter((c) => c.qbo_id === "inv-1").map((c) => [c.status, c.withdrawn_reason, c.amount_paid])).toEqual([
      ["canceled", "Deleted in QuickBooks", 0],
      ["canceled", "Deleted in QuickBooks", 0],
    ]);
    const pay1 = db.payment_transactions!.find((t) => t.qbo_id === "pay-1")!;
    const rows = db.payment_allocations!.filter((a) => a.transaction === pay1.id);
    expect(rows.filter((a) => a.kind === "refund").map((a) => a.refund_ref)).toEqual([`qbo:${REALM}:Payment:pay-1:v1`, `qbo:${REALM}:Payment:pay-1:v1`]);
    expect(rows.filter((a) => a.refund_ref.endsWith(":v2")).map((a) => [a.kind, a.amount, a.fund])).toEqual([["credit", 215, "f-op"]]);
    expectNets();
    expect(link()).toMatchObject({ dirty_since: null, cdc_since: now().toISOString() });
  });

  it("a customer confirmed later is mirrored on the next pass", async () => {
    seed({ "cu-1": "m-1", "cu-2": null, "cu-3": "m-3" });
    await runSyncPass({ id: LINK }, opts());
    expect(db.payment_requests!.some((c) => c.qbo_id === "inv-2")).toBe(false);
    expect(db.payment_transactions!.some((t) => t.qbo_id === "cm-1")).toBe(false);

    Object.assign(db.quickbooks_customer_map!.find((c) => c.qbo_customer_id === "cu-2")!, { member: "m-2", unit: "u-m-2", status: "confirmed", needs_backfill: true });
    adapterCalls = [];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.outcome).toBe("ok");
    expect(adapterCalls).toEqual(["cdc", "Invoice", "CreditMemo", "Payment"]);
    expect(db.payment_requests!.filter((c) => c.qbo_id === "inv-2").map((c) => c.member)).toEqual(["m-2", "m-2"]);
    expect(db.payment_transactions!.find((t) => t.qbo_id === "cm-1")).toMatchObject({ member: "m-2", status: "succeeded" });
    expect(db.quickbooks_customer_map!.find((c) => c.qbo_customer_id === "cu-2")!.needs_backfill).toBe(false);
    expectNets();
  });

  it("a CDC answer with 1,000 changes of one entity may be cut short: a reconcile takes the next pass, then CDC resumes from the ask", async () => {
    await runSyncPass({ id: LINK }, opts());
    const before = link().cdc_since;
    const many = Array.from({ length: 1000 }, (_, i) => ({ Id: `x-${i}`, Name: `Class ${i}`, FullyQualifiedName: `Class ${i}`, Active: true }));
    watchAdapter({ changedSince: async () => ({ Class: many }) as any });
    t += 60_000;
    const asked = now().toISOString();
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "ok", more: true });
    expect(link().cdc_since).toBe(before);
    expect(link().backfill_cursor).toMatchObject({ entity: "CompanyInfo", startPosition: 1, since: asked, reconcile: true });

    watchAdapter({});
    adapterCalls = [];
    t += 60_000;
    const next = await runSyncPass({ id: LINK }, opts());
    expect(next).toMatchObject({ outcome: "ok", more: false });
    expect(adapterCalls).not.toContain("cdc");
    expect(link()).toMatchObject({ status: "live", backfill_cursor: null, cdc_since: asked });
    expectNets();
  });

  it("past 29 days without CDC, a reconcile re-lists everything and cancels what QuickBooks no longer has", async () => {
    await runSyncPass({ id: LINK }, opts());
    link().cdc_since = "2026-10-01T00:00:00.000Z";
    const { DEMO_QBO_PAYMENTS } = await import("#core/shared/demo/quickbooks-sample");
    watchAdapter({
      query: (async (entity: any, input: any) => {
        const page = await demoAccountingAdapter().query(entity, input);
        return entity === "Payment" ? { items: page.items.filter((p: any) => p.Id !== "pay-1"), total: DEMO_QBO_PAYMENTS.length - 1 } : page;
      }) as any,
    });
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r).toMatchObject({ outcome: "ok", more: false });
    expect(adapterCalls).not.toContain("cdc");
    expect(db.payment_transactions!.find((t) => t.qbo_id === "pay-1")).toMatchObject({ status: "canceled", net_amount: 0 });
    expect(db.payment_requests!.filter((c) => c.qbo_id === "inv-1").every((c) => c.status === "active" || c.status === "overdue")).toBe(true);
    expect(link()).toMatchObject({ status: "live", backfill_cursor: null });
    expectNets();
  });
});

describe("the cron", () => {
  it("is a no-op before the schema is applied", async () => {
    schemaMissing = true;
    const r = await syncDue({ now, clock, keys: KEYS });
    expect(r).toMatchObject({ schemaMissing: true, eligible: 0, ran: 0 });
    expect(log.filter((l) => !l.startsWith("read:"))).toEqual([]);
  });

  it("takes dirty links first, then live links due, then backfills; skips failing, frozen and below Track", () => {
    const org = { id: ORG, modules: { finance_level: "track" } };
    const base = { organization: org, connection: "c", realm_id: "r", status: "live", last_run_at: "2026-12-05T08:00:00.000Z" };
    const rows: any[] = [
      { ...base, id: "backfill", status: "backfilling", last_run_at: null },
      { ...base, id: "due-later", last_run_at: "2026-12-05T10:00:00.000Z" },
      { ...base, id: "fresh", last_run_at: "2026-12-05T11:30:00.000Z" },
      { ...base, id: "due-first", last_run_at: "2026-12-05T06:00:00.000Z" },
      { ...base, id: "dirty", dirty_since: "2026-12-05T11:55:00.000Z", last_run_at: "2026-12-05T11:50:00.000Z" },
      { ...base, id: "failing", status: "failing", dirty_since: "2026-12-05T11:00:00.000Z" },
      { ...base, id: "frozen", status: "frozen" },
      { ...base, id: "no-connection", connection: null },
      { ...base, id: "collect", organization: { id: "o2", modules: { finance_level: "collect" } } },
      { ...base, id: "reconciling", backfill_cursor: { entity: "Invoice", startPosition: 1, reconcile: true }, last_run_at: "2026-12-05T11:58:00.000Z" },
    ];
    expect(cronQueue(rows, NOW).map((q) => `${q.link.id}:${q.trigger}`)).toEqual([
      "dirty:webhook", "due-first:cron", "due-later:cron", "backfill:cron", "reconciling:cron",
    ]);
  });

  it("runs the due passes within its budget and skips a link another pass holds", async () => {
    const r1 = await syncDue({ now, clock, keys: KEYS });
    expect(r1).toMatchObject({ schemaMissing: false, eligible: 1, ran: 1, failed: 0 });
    expect(db.quickbooks_sync_runs![0]).toMatchObject({ trigger: "cron", outcome: "ok" });

    link().dirty_since = now().toISOString();
    await takeLease(LINK, "someone-else", 60_000, now());
    const r2 = await syncDue({ now, clock, keys: KEYS });
    expect(r2).toMatchObject({ eligible: 1, ran: 0, busy: 1 });
    expect(db.quickbooks_sync_runs).toHaveLength(1);
  });

  it("is a Vercel cron every ten minutes and an ops job", async () => {
    const crons = (await import("../../vercel.json")).default.crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    const job = OPS_JOBS.find((j) => j.key === "quickbooks-sync");
    expect(job).toMatchObject({ runner: "vercel", schedule: "*/10 * * * *", everyMinutes: 10, source: "/api/quickbooks/sync" });
    expect(crons).toContainEqual({ path: "/api/quickbooks/sync", schedule: "*/10 * * * *" });
  });
});

describe("the org routes", () => {
  const syncNow = async () => (await import("#core/server/api/org/quickbooks/sync.post")).default as any;
  const runs = async () => (await import("#core/server/api/org/quickbooks/runs.get")).default as any;

  it("Sync now runs one pass; 409 sync_running while the lease is held", async () => {
    const r = await (await syncNow())({ body: { orgId: ORG } });
    expect(r.run).toMatchObject({ state: "ran", outcome: "ok" });
    expect(db.quickbooks_sync_runs![0]).toMatchObject({ trigger: "manual" });

    await takeLease(LINK, "someone-else", 600_000, new Date());
    await expect((await syncNow())({ body: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "sync_running" } });
  });

  it("refuses who may not sync, a community without a link, and answers 409 before the schema", async () => {
    gateRefuses = ["canSync"];
    await expect((await syncNow())({ body: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 403 });
    gateRefuses = [];
    link().status = "frozen";
    await expect((await syncNow())({ body: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_connected" } });
    schemaMissing = true;
    await expect((await syncNow())({ body: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_not_available" } });
    await expect((await runs())({ query: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_not_available" } });
    expect(db.payment_requests).toEqual([]);
  });

  it("the sync log is paged, newest first, and never another community's", async () => {
    db.quickbooks_sync_runs = Array.from({ length: 5 }, (_, i) => ({
      id: `run-${i}`, organization: ORG, link: LINK, trigger: "cron", started_at: `2026-12-0${i + 1}T00:00:00.000Z`, finished_at: null, outcome: "ok", calls: i, counts: { created: i }, error: null,
    }));
    db.quickbooks_sync_runs.push({ id: "run-x", organization: "org-2", link: "l2", trigger: "cron", started_at: "2026-12-09T00:00:00.000Z", outcome: "ok" });
    const p1 = await (await runs())({ query: { orgId: ORG, limit: "2" } });
    expect(p1).toMatchObject({ page: 1, limit: 2, hasMore: true });
    expect(p1.runs.map((r: any) => r.id)).toEqual(["run-4", "run-3"]);
    expect(p1.runs[0]).toMatchObject({ linkId: LINK, counts: { created: 4, updated: 0, voided: 0, held: 0, unmapped: 0 } });
    const p3 = await (await runs())({ query: { orgId: ORG, limit: "2", page: "3" } });
    expect(p3).toMatchObject({ hasMore: false, runs: [expect.objectContaining({ id: "run-0" })] });
  });
});

describe("the schema", () => {
  it("nothing of QuickBooks hangs off hoa_connections by CASCADE", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const script = readFileSync(resolve(__dirname, "../../scripts/create-quickbooks.ts"), "utf8");
    const refs = [...script.matchAll(/addRef\(c, "(\w+)", "(\w+)", "([A-Z ]+)"/g)].map((m) => ({ field: m[1], to: m[2], onDelete: m[3] }));
    expect(refs.filter((r) => r.to === "hoa_connections")).toEqual([{ field: "connection", to: "hoa_connections", onDelete: "SET NULL" }]);
    expect(refs.filter((r) => r.field === "link" && r.onDelete === "CASCADE").length).toBe(2); // the maps go with the link, never with the connection
  });
});
