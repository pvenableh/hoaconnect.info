/**
 * The bookkeeper's pack routes (package 4.10, docs/spec-payments-desk.md §20)
 * and the `bookkeeper` grant (D-51).
 *
 * Plan 4.10: a $403.00 card payment split $320.00 Operating and $80.00 Roof
 * assessment with a $3.00 owner fee, paid out in November: the November pack
 * holds two `income` rows and one `fee` row, and its payout's settlement row
 * ends at $0.00. A manager holding only the grant downloads the pack and posts
 * a financial report, and gets 403 from Record Payment, Ask to Waive, the bank
 * feed and the other money routes. One batched read; 409 while QuickBooks leads.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";

const ORG = "org-oak";
const ROLE = { admin: "role-admin", pm: "role-pm" };

const files: Record<string, string> = {};
// Routes that import the batch reader by path read through the test's stub too.
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  readItemsBatch: (specs: unknown) => (globalThis as any).readItemsBatch(specs),
}));
vi.mock("archiver", () => ({
  default: () => {
    const handlers: Record<string, (x?: any) => void> = {};
    return {
      on: (ev: string, fn: (x?: any) => void) => (handlers[ev] = fn),
      append: (content: string, o: { name: string }) => {
        files[o.name] = content;
        handlers.data?.(Buffer.from(o.name));
      },
      finalize: async () => handlers.end?.(),
    };
  },
}));

type Me = Record<string, unknown>;
let me: Me;
let session: { user: { id: string } } | null;
let lead: boolean;
let batches: Array<Record<string, any>>;
let headers: Record<string, string>;

const pm = (grants: Record<string, boolean>): Me => ({ role: ROLE.pm, manager_permissions: grants });

function rows(): Record<string, any[]> {
  return {
    members: [
      { id: "m-me", user: "u-me", first_name: "Robin", last_name: "Books", status: "active", board_member_terms: [], role: null, manager_permissions: null, ...me },
      { id: "m-1", user: "u-1", first_name: "Ann", last_name: "Lee", status: "active", role: null, board_member_terms: [] },
    ],
    org: [{ id: ORG, name: "Oak Park", slug: "oak-park" }],
    funds: [
      { id: "f-op", name: "Operating", kind: "operating", accounting_class: null },
      { id: "f-roof", name: "Roof", kind: "special_assessment", accounting_class: "Roof Project" },
    ],
    charges: [
      { id: "c-dues", title: "November dues", request_type: "monthly_dues", unit: "u-202" },
      { id: "c-roof", title: "Roof assessment, 1 of 4", request_type: "assessment", unit: "u-202" },
    ],
    units: [{ id: "u-202", unit_number: "202" }],
    transactions: [
      {
        id: "tx-1", status: "succeeded", method: null, member: "m-1", unit: "u-202", amount: "403.00", convenience_fee: "3.00", stripe_fee: "11.99", platform_fee: "1.00",
        stripe_payment_intent_id: "pi_1", stripe_charge_id: "ch_1", stripe_payment_method: "card", date_created: "2026-11-03T15:00:00Z", payout: "p-1",
      },
    ],
    allocations: [
      { id: "a-1", kind: "payment", amount: "320.00", date: "2026-11-03", transaction: "tx-1", payment_request: "c-dues", fund: "f-op" },
      { id: "a-2", kind: "payment", amount: "80.00", date: "2026-11-03", transaction: "tx-1", payment_request: "c-roof", fund: "f-roof" },
    ],
    payouts: [{ id: "p-1", stripe_payout_id: "po_1", amount: "390.01", status: "paid", arrival_date: "2026-11-05", destination_last4: "6789", bank_account: null, items: [] }],
    deposits: [],
    bankAccounts: [],
  };
}

function stubEnv() {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e?.__body ?? {});
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e?.__params?.[k]);
  vi.stubGlobal("setHeader", (_e: any, k: string, v: string) => (headers[k] = v));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  vi.stubGlobal("requireAdminAccess", async () => {
    if (me.role !== ROLE.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true };
  });
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("orgGateSpecs", () => ({}));
  vi.stubGlobal("rememberOrgGate", () => null);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === ROLE.admin);
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === ROLE.pm);
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: me.role === ROLE.admin }));
  vi.stubGlobal("getBoardSeatActor", async () => null);
  // Ask to Waive and Move ask it for a manager (Decided 13).
  vi.stubGlobal("getManagerGrants", async () => (me.role === ROLE.pm ? me.manager_permissions : null));
  vi.stubGlobal("resolveCapabilities", async () => {
    const actors: Actor[] = me.role === ROLE.pm ? ["property_manager" as Actor] : [];
    const caps = new Set(capabilitiesFor(actors));
    if ((me.manager_permissions as any)?.projects === true) caps.add("money:enter");
    return { actors, capabilities: [...caps] };
  });
  vi.stubGlobal("canEnterMoney", async () => me.role === ROLE.admin || (me.manager_permissions as any)?.projects === true);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    const data = rows();
    const out: Record<string, any[]> = {};
    for (const [k, s] of Object.entries(specs)) {
      if (s?.collection === "quickbooks_links") out[k] = lead ? [{ id: "qb-1" }] : [];
      else out[k] = data[k] ?? (s?.collection === "hoa_members" ? data.members! : []);
    }
    return out;
  });
}

beforeEach(async () => {
  vi.resetModules();
  for (const k of Object.keys(files)) delete files[k];
  me = pm({ bookkeeper: true });
  session = { user: { id: "u-me" } };
  lead = false;
  batches = [];
  headers = {};
  stubEnv();
  const access = await import("#core/server/utils/money-access");
  for (const [k, v] of Object.entries(access)) if (k !== "canEnterMoney") vi.stubGlobal(k, v);
  const approvals = await import("#core/server/utils/money-approvals");
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvals as any)[k]);
});

const download = async (query: Record<string, string>) =>
  ((await import("#core/server/api/org/money/bookkeeper-pack.get")).default as any)({ __query: query });
const summary = async (query: Record<string, string>) =>
  ((await import("#core/server/api/org/money/bookkeeper-pack/summary.get")).default as any)({ __query: query });
const codeOf = (p: Promise<unknown>) => p.then(() => 200, (e) => e?.statusCode ?? 500);

/** A CSV line's cells, quotes honoured. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
const csvRows = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split("\r\n").map(cells);

describe("GET /api/org/money/bookkeeper-pack", () => {
  it("401 without a session, 400 without orgId or a month", async () => {
    session = null;
    expect(await codeOf(download({ orgId: ORG, month: "2026-11" }))).toBe(401);
    session = { user: { id: "u-me" } };
    expect(await codeOf(download({ month: "2026-11" }))).toBe(400);
    expect(await codeOf(download({ orgId: ORG, month: "November" }))).toBe(400);
  });

  it("plan 4.10: two income rows and one fee row; the payout's settlement ends at $0.00", async () => {
    await download({ orgId: ORG, month: "2026-11" });
    expect(Object.keys(files).sort()).toEqual(["not-settled.csv", "postings.csv", "read-me.txt", "settlements.csv", "stripe-account.csv"]);
    const [head, ...body] = csvRows(files["postings.csv"]!);
    const col = (r: string[], name: string) => r[head!.indexOf(name)];
    expect(body.filter((r) => col(r, "kind") === "income").map((r) => [col(r, "fund"), col(r, "class"), col(r, "gross")])).toEqual([
      ["Operating", "Operating", "320.00"],
      ["Roof", "Roof Project", "80.00"],
    ]);
    const fees = body.filter((r) => col(r, "kind") === "fee");
    expect(fees.map((r) => [col(r, "gross"), col(r, "fee"), col(r, "net")])).toEqual([["3.00", "12.99", "-9.99"]]);
    const settle = csvRows(files["settlements.csv"]!);
    expect(settle[1]).toEqual(["po_1", "2026-11-05", "••6789", "390.01", "390.01", "0.00"]);
    expect(files["read-me.txt"]).toContain("Oak Park, 2026-11");
    expect(files["read-me.txt"]).toContain("by Robin Books");
    expect(headers["Content-Disposition"]).toBe('attachment; filename="hoa-oak-park-2026-11-bookkeeper.zip"');
  });

  it("reads once, every collection for this community only", async () => {
    await download({ orgId: ORG, month: "2026-11" });
    expect(batches).toHaveLength(1);
    for (const k of ["payouts", "deposits", "transactions", "allocations", "charges", "funds", "units", "bankAccounts"]) {
      expect(batches[0]![k].filter.organization, k).toEqual({ _eq: ORG });
    }
  });

  it("is off while QuickBooks leads (409, D-52)", async () => {
    lead = true;
    await expect(download({ orgId: ORG, month: "2026-11" })).rejects.toMatchObject({ statusCode: 409 });
    await expect(summary({ orgId: ORG, month: "2026-11" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("admins, board seats and the grant read it; a manager without the grant and an owner do not", async () => {
    me = { role: ROLE.admin };
    expect(await codeOf(download({ orgId: ORG, month: "2026-11" }))).toBe(200);
    me = { role: null, board_member_terms: [{ id: "t-1", title: "secretary", status: "published", term_start: "2026-01-01", term_end: null }] };
    expect(await codeOf(download({ orgId: ORG, month: "2026-11" }))).toBe(200);
    me = pm({ billing: true, documents: true, projects: true });
    expect(await codeOf(download({ orgId: ORG, month: "2026-11" }))).toBe(403);
    me = { role: null };
    expect(await codeOf(summary({ orgId: ORG, month: "2026-11" }))).toBe(403);
  });
});

describe("GET /api/org/money/bookkeeper-pack/summary", () => {
  it("answers the card's totals", async () => {
    const r = await summary({ orgId: ORG, month: "2026-11" });
    expect(r.viewer).toEqual({ bookkeeper: true, isAdmin: false });
    expect(r.totals).toMatchObject({ settled: 390.01, fees: 12.99, ownerFees: 3, notSettledCount: 0, unbalanced: 0 });
    expect(r.totals.byFund).toEqual([
      { fundId: "f-op", fund: "Operating", class: "Operating", amount: 320 },
      { fundId: "f-roof", fund: "Roof", class: "Roof Project", amount: 80 },
    ]);
    expect(r.settlements).toEqual([{ settlement: "po_1", kind: "payout", settledOn: "2026-11-05", bank: "••6789", amount: 390.01, difference: 0 }]);
  });
});

describe("the bookkeeper grant opens nothing else (D-51)", () => {
  it("reads and posts financial reports", async () => {
    const { reportViewerFrom } = await import("#core/server/utils/financial-reports");
    const v = await reportViewerFrom({} as any, rows().members!, ORG);
    expect(v).toMatchObject({ readsBooks: true, writes: true });
  });

  const body = { orgId: ORG, memberId: "m-1", amount: 10, method: "check", receivedOn: "2026-11-03", clientKey: "key-0001-xxxx", reason: "x" };
  const M1 = "11111111-1111-4111-8111-111111111111";
  const charge = { orgId: ORG, charge: { member: M1, request_type: "other", title: "Gate fob", amount: 10 } };
  const credit = { orgId: ORG, memberId: "m-1", amount: 10, reason: "Goodwill", clientKey: "key-0001-xxxx" };
  const refund = { orgId: ORG, transactionId: "tx-1", lines: [], reason: "Paid twice", clientKey: "key-0001-xxxx" };
  const ROUTES: Array<[string, string, Record<string, unknown>]> = [
    ["Record Payment", "#core/server/api/org/payments/record.post", { __body: body }],
    ["Record with no name", "#core/server/api/org/payments/record.post", { __body: { ...body, memberId: undefined, unidentified: true } }],
    ["Ask to Waive", "#core/server/api/org/money/charges/[id]/waive.post", { __body: body, __params: { id: "c-dues" } }],
    ["the bank feed", "#core/server/api/org/bank/transactions/index.get", { __query: { orgId: ORG } }],
    ["bank accounts", "#core/server/api/org/bank/accounts/index.get", { __query: { orgId: ORG } }],
    ["the collections desk", "#core/server/api/org/money/desk.get", { __query: { orgId: ORG } }],
    ["payout records", "#core/server/api/org/money/payouts/index.get", { __query: { orgId: ORG } }],
    ["one charge", "#core/server/api/org/money/charges/index.post", { __body: charge }],
    ["a credit", "#core/server/api/org/money/credits/index.post", { __body: credit }],
    ["a refund", "#core/server/api/org/money/refunds/index.post", { __body: refund }],
  ];

  it.each(ROUTES)("403 from %s", async (_name, path, event) => {
    const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<unknown>;
    await expect(handler({ __query: { orgId: ORG }, ...event })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("an admin may not ask for a refund in the demo (§1 rule 2; 4.6)", async () => {
    me = { role: ROLE.admin };
    vi.stubGlobal("isDemoOrg", async () => true);
    // No QuickBooks link: requireNoAccountingLead reads none.
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => [] }));
    const handler = (await import("#core/server/api/org/money/refunds/index.post")).default as (e: any) => Promise<unknown>;
    await expect(handler({ __body: refund })).rejects.toMatchObject({ statusCode: 403, message: "Refunds are disabled in the demo." });
  });

  it("a manager with Projects may not ask for a credit either (§6.3, §8; 4.6)", async () => {
    me = pm({ projects: true, billing: true });
    const handler = (await import("#core/server/api/org/money/credits/index.post")).default as (e: any) => Promise<unknown>;
    await expect(handler({ __body: credit })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("Setup › class names stays with admins", async () => {
    const funds = await import("#core/server/utils/funds");
    for (const [k, v] of Object.entries(funds)) vi.stubGlobal(k, v);
    const handler = (await import("#core/server/api/org/funds/[id].patch")).default as (e: any) => Promise<unknown>;
    await expect(handler({ __body: { orgId: ORG, fund: { accounting_class: "Reserve" } }, __params: { id: "f-op" } })).rejects.toMatchObject({ statusCode: 403 });
  });
});
