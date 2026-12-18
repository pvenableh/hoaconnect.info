/**
 * "Reset test data" (docs/spec-payments-exact.md §8, package 1.11): the operator
 * route POST /api/ops/communities/:id/payments-reset and the seed's shared rules
 * (core/shared/test-community/seed.ts). The console's guard and audit wrapper are
 * covered by ops-console.test.ts; here they pass the body through so the route's
 * own refusals are what is tested, against a small fake Directus.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { SEEDED_SETTINGS, TEST_COMMUNITY, TEST_MAIL_DOMAIN, TEST_PEOPLE, addDays, seededCharges } from "#core/shared/test-community/seed";

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  org: null as Record<string, unknown> | null,
  tables: {} as Record<string, Row[]>,
  deletes: [] as { collection: string; ids: string[] }[],
  posts: [] as { collection: string; body: Row }[],
  patches: [] as { path: string; body: Row }[],
}));

vi.mock("#core/server/utils/ops-actions", () => ({
  beginOpsAction: async () => ({ actor: { userId: "u-ops" }, body: { reason: "Back to the seeded state", requestId: "req-12345678" } }),
  runOpsAction: async (o: { perform: (k: string) => Promise<any> }) => o.perform("key"),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("getRouterParam", () => "org-1");
vi.stubGlobal("useRuntimeConfig", () => ({ directus: { url: "http://directus.test", staticToken: "tok" } }));
vi.stubGlobal("createError", (e: { statusCode: number; message: string; data?: unknown }) => Object.assign(new Error(e.message), e));

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });

function fakeDirectus(url: string, init?: RequestInit): Response {
  const u = new URL(url);
  const method = init?.method ?? "GET";
  const m = /^\/items\/([a-z_]+)(?:\/([^/]+))?$/.exec(u.pathname);
  if (!m) return json(null, 404);
  const [, collection, id] = m;
  if (method === "GET" && collection === "hoa_organizations" && id) return h.org ? json(h.org) : json(null, 404);
  if (method === "GET") {
    const rows = h.tables[collection!] ?? [];
    if (collection === "payment_transactions" && u.searchParams.get("filter[livemode][_eq]") === "true") return json(rows.filter((r) => r.livemode === true));
    return json(rows);
  }
  if (method === "DELETE") {
    const ids = JSON.parse(String(init?.body)) as string[];
    h.deletes.push({ collection: collection!, ids });
    h.tables[collection!] = (h.tables[collection!] ?? []).filter((r) => !ids.includes(r.id));
    return new Response(null, { status: 204 });
  }
  if (method === "POST") h.posts.push({ collection: collection!, body: JSON.parse(String(init?.body)) });
  if (method === "PATCH") h.patches.push({ path: u.pathname, body: JSON.parse(String(init?.body)) });
  return json({ id: "new" });
}

const route = (await import("#core/server/api/ops/communities/[id]/payments-reset.post")).default as (e: H3Event) => Promise<any>;
const event = {} as H3Event;
const saved = process.env.PAYMENT_FEE_FIELDS;
const realFetch = globalThis.fetch;

// The reseed dates its charges from the community's today; the expected titles below
// are built from the same day, so the clock is pinned (Date only, timers stay real).
const TODAY = "2026-12-11";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T17:00:00Z`)); // noon in New York
  process.env.PAYMENT_FEE_FIELDS = "1";
  h.org = { id: "org-1", name: "Payments Test HOA", slug: TEST_COMMUNITY.slug, is_demo: false, payments_test_mode: true, timezone: "America/New_York" };
  h.tables = {
    payment_allocations: [{ id: "a1" }],
    payment_transactions: [{ id: "t1", livemode: false }, { id: "t2", livemode: false }],
    payment_deposits: [{ id: "d1" }],
    payment_methods: [{ id: "m1" }],
    payment_requests: [{ id: "c1" }, { id: "c2" }],
    hoa_members: TEST_PEOPLE.map((p) => ({ id: `m-${p.key}`, email: p.email })),
    hoa_units: [{ id: "u-201", unit_number: "201" }, { id: "u-202", unit_number: "202" }],
  };
  h.deletes = [];
  h.posts = [];
  h.patches = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => fakeDirectus(url, init));
});
afterEach(() => {
  if (saved === undefined) delete process.env.PAYMENT_FEE_FIELDS;
  else process.env.PAYMENT_FEE_FIELDS = saved;
  vi.stubGlobal("fetch", realFetch);
  vi.useRealTimers();
});

describe("Reset test data (route)", () => {
  it("clears payments, allocations, methods, deposits and charges, children first, then reseeds", async () => {
    const out = await route(event);
    expect(h.deletes.map((d) => d.collection)).toEqual(["payment_allocations", "payment_transactions", "payment_deposits", "payment_methods", "payment_requests"]);
    expect(out.result.cleared).toMatchObject({ payment_allocations: 1, payment_transactions: 2, payment_deposits: 1, payment_methods: 1, payment_requests: 2, payment_plans: 0, stripe_payouts: 0 });
    expect(out.result.reseeded).toBe(true);
    const titles = h.posts.filter((p) => p.collection === "payment_requests").map((p) => p.body.title);
    expect(titles.slice(0, seededCharges(TODAY).length)).toEqual(seededCharges(TODAY).map((c) => c.title));
    expect(titles).toContain("Pool resurfacing assessment");
    // The late-fee settings a walk saved are put back too.
    expect(h.patches.find((p) => p.path.endsWith("/hoa_organizations/org-1"))?.body).toMatchObject({ ...SEEDED_SETTINGS, stripe_books_from: expect.any(String) });
    expect(out.audit.summary).toMatch(/Reset Payments Test HOA's test data/);
  });

  it("refuses the public demo, and clears nothing", async () => {
    h.org = { ...h.org!, is_demo: true, payments_test_mode: false };
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "demo" } });
    h.org = { ...h.org!, is_demo: true, payments_test_mode: true };
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "demo" } });
    expect(h.deletes).toEqual([]);
  });

  it("refuses a community that is not in test mode", async () => {
    h.org = { ...h.org!, payments_test_mode: false };
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_test_mode" } });
    expect(h.deletes).toEqual([]);
  });

  it("refuses a community with a live payment on record, whatever its flag says", async () => {
    h.tables.payment_transactions = [{ id: "t9", livemode: true }];
    await expect(route(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "live_payment" } });
    expect(h.deletes).toEqual([]);
  });

  it("a test community that is not the seeded one is cleared and nothing is seeded into it", async () => {
    h.org = { ...h.org!, slug: "transition-test" };
    const out = await route(event);
    expect(out.result.reseeded).toBe(false);
    expect(h.posts).toEqual([]);
    // Its settings are kept; the only write is where rule 28 starts counting Stripe (spec-payout-clarity §3.5).
    expect(h.patches).toEqual([{ path: expect.stringMatching(/\/hoa_organizations\/org-1$/), body: { stripe_books_from: expect.any(String) } }]);
    expect(Number.isFinite(Date.parse(h.patches[0]!.body.stripe_books_from as string))).toBe(true);
    // What a real board setting itself up may have made is kept there.
    for (const kept of ["books_openings", "opening_adjustments", "payment_plans", "pay_links"]) expect(out.result.cleared).not.toHaveProperty(kept);
  });

  it("answers 404 for an unknown community", async () => {
    h.org = null;
    await expect(route(event)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("the seeded community", () => {
  it("every address is on example.com, which has no mail server", () => {
    expect(TEST_MAIL_DOMAIN.endsWith(".example.com")).toBe(true);
    for (const p of TEST_PEOPLE) expect(p.email.endsWith(`@${TEST_MAIL_DOMAIN}`)).toBe(true);
  });

  it("has an owner, a co-owner, a treasurer, a manager and an admin; the co-owner has no login", () => {
    expect(TEST_PEOPLE.map((p) => p.key)).toEqual(["owner", "coowner", "treasurer", "manager", "admin"]);
    expect(TEST_PEOPLE.find((p) => p.key === "coowner")?.login).toBe(false);
  });

  it("charges are open, dated ahead of today and carry the type autopay reads", () => {
    const today = "2026-12-11";
    const charges = seededCharges(today);
    expect(charges.length).toBeGreaterThanOrEqual(4);
    for (const c of charges) expect(c.due > today).toBe(true);
    expect(charges.filter((c) => c.type === "monthly_dues").length).toBeGreaterThan(0);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
