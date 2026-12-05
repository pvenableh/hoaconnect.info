/**
 * Step 10's finish line (docs/spec-quickbooks.md §8): confirming a customer
 * through POST org/quickbooks/customers/match makes the next sync pass mirror
 * that customer's held invoices, credit memos and payments. The route and the
 * step 7 worker run against one in-memory Directus with the demo adapter's
 * sample company; no network.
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
  quickbooksGate: async () => ({ userId: "uA", isAdmin: true, access: {}, org: null }),
}));

// ---- an in-memory Directus -------------------------------------------------

type Row = Record<string, any>;
let db: Record<string, Row[]> = {};
let log: string[] = [];
let seq = 0;
let schemaMissing = false;
const ledger: any[] = [];
/** Throw on the n-th write with this label (then run `then`). */
let crashOn: { label: string; nth: number; then?: () => void; pass?: boolean } | null = null;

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
        const rows = Array.isArray(cmd.ids) ? table.filter((r) => cmd.ids.includes(r.id)) : where(c, cmd.ids.filter);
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
const { DEMO_QBO_REALM } = await import("#core/shared/demo/quickbooks-sample");
const { cents } = await import("#core/shared/money/charge-corrections");
const sync = await import("#core/server/quickbooks/sync");
const { runSyncPass } = sync;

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
    hoa_units: [1, 2, 3].map((n) => ({ id: `u-m-${n}`, organization: ORG, unit_number: String(n), status: "active" })),
    hoa_members: [1, 2, 3].map((n) => ({ id: `m-${n}`, organization: ORG, status: "active", first_name: `M${n}`, last_name: "X" })),
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
  };
  log = [];
  adapterCalls = [];
  ledger.length = 0;
}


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
  crashOn = null;
  onCall = null;
  delete process.env.FUNDS_DEDUPE_KEYS;
  delete process.env.RECEIVABLES_FIELDS;
});
afterEach(() => {
  restoreAdapter?.();
  restoreAdapter = null;
});


const { default: matchRoute } = await import("#core/server/api/org/quickbooks/customers/match.post");
const confirm = (actions: any[]) => (matchRoute as any)({ body: { orgId: ORG, actions } });

describe("confirming a customer through the route", () => {
  it("mirrors its held invoices, credit memo and payments on the next pass, and the replay writes nothing", async () => {
    seed({ "cu-1": "m-1", "cu-2": null, "cu-3": "m-3" });
    await runSyncPass({ id: LINK }, opts());
    expect(db.payment_requests!.some((c) => c.qbo_id === "inv-2")).toBe(false);
    const row = db.quickbooks_customer_map!.find((c) => c.qbo_customer_id === "cu-2")!;
    expect(row).toMatchObject({ status: "unmatched", needs_backfill: false });

    expect(await confirm([{ customerId: row.id, action: "confirm", unitId: "u-m-2", memberId: "m-2" }])).toEqual({ confirmed: 1, ignored: 0, unchanged: 0 });
    expect(row).toMatchObject({ status: "confirmed", unit: "u-m-2", member: "m-2", needs_backfill: true, confirmed_by: "uA" });

    adapterCalls = [];
    const r = await runSyncPass({ id: LINK }, opts());
    expect(r.outcome).toBe("ok");
    expect(adapterCalls).toEqual(["cdc", "Invoice", "CreditMemo", "Payment"]);
    expect(db.payment_requests!.filter((c) => c.qbo_id === "inv-2").map((c) => c.member)).toEqual(["m-2", "m-2"]);
    expect(db.payment_transactions!.find((t) => t.qbo_id === "cm-1")).toMatchObject({ member: "m-2", status: "succeeded" });
    expect(row.needs_backfill).toBe(false);
    expectNets();

    // Confirming the same match again flags nothing; the next pass writes no mirror row.
    expect(await confirm([{ customerId: row.id, action: "confirm", unitId: "u-m-2", memberId: "m-2" }])).toMatchObject({ unchanged: 1 });
    const before = JSON.stringify(snapshot());
    log = [];
    await runSyncPass({ id: LINK }, opts());
    expect(JSON.stringify(snapshot())).toBe(before);
    expect(log.filter((l) => /^(create|update|updateMany|batch):payment_/.test(l))).toEqual([]);
  });

  it("an ignored customer stays held", async () => {
    seed({ "cu-1": "m-1", "cu-2": null, "cu-3": "m-3" });
    await runSyncPass({ id: LINK }, opts());
    const row = db.quickbooks_customer_map!.find((c) => c.qbo_customer_id === "cu-2")!;
    await confirm([{ customerId: row.id, action: "ignore" }]);
    await runSyncPass({ id: LINK }, opts());
    expect(db.payment_requests!.some((c) => c.qbo_id === "inv-2")).toBe(false);
    expect(row).toMatchObject({ status: "ignored", needs_backfill: false });
  });
});
