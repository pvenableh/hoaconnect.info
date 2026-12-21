import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SETUP_COMMUNITIES,
  SETUP_PEOPLE,
  seedSetupCommunities,
  setupOptions,
} from "../../core/shared/test-community/setup-seeds";
import { featureIsOn } from "../../core/shared/features/feature-state";
import { methodProblems, PAYMENT_SETUPS, sanitizePaymentOptions } from "../../core/shared/payments/options";

type Row = Record<string, any>;

/** An in-memory Directus: enough of items, users and roles for the seed. */
function makeDirectus() {
  const tables: Record<string, Row[]> = {
    roles: ["HOA Member", "HOA Admin", "Property Manager"].map((name) => ({ id: `role-${name}`, name })),
    users: [],
  };
  const calls: { method: string; path: string; body?: any }[] = [];
  let n = 0;
  const table = (name: string) => (tables[name] ??= []);
  const fetchFake = async (input: any, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname, body });
    const segments = url.pathname.split("/").filter(Boolean);
    const rows = table(segments[0] === "items" ? segments[1]! : segments[0]!);
    const respond = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
    if (method === "GET") {
      const filter = JSON.parse(url.searchParams.get("filter") ?? "{}") as Record<string, { _eq: unknown }>;
      return respond(rows.filter((r) => Object.entries(filter).every(([k, c]) => r[k] === c._eq)));
    }
    if (method === "POST") {
      const row = { id: `id-${++n}`, ...body };
      rows.push(row);
      return respond(row);
    }
    throw new Error(`the seed must only create: ${method} ${url.pathname}`);
  };
  return { tables, calls, fetchFake, table };
}

let fake: ReturnType<typeof makeDirectus>;
beforeEach(() => {
  fake = makeDirectus();
  vi.stubGlobal("fetch", fake.fetchFake);
});
afterEach(() => vi.unstubAllGlobals());

const run = (dry = false) =>
  seedSetupCommunities(
    { baseUrl: "http://directus.test", token: "t", dry, log: () => {} },
    { passwordFor: () => (dry ? null : "Test-pass1"), today: "2026-12-21" },
  );
const writes = () => fake.calls.filter((c) => c.method !== "GET");
const orgOf = (slug: string) => fake.table("hoa_organizations").find((o) => o.slug === slug)!;
const inOrg = (collection: string, slug: string) => fake.table(collection).filter((r) => r.organization === orgOf(slug).id);

describe("setup test communities", () => {
  it("makes one test community per setup, in payments test mode, with both Florida chapters", async () => {
    await run();
    const orgs = fake.table("hoa_organizations");
    expect(orgs.map((o) => o.payment_setup).sort()).toEqual([...PAYMENT_SETUPS].sort());
    expect(orgs.every((o) => o.payments_test_mode === true && !o.is_demo)).toBe(true);
    expect(new Set(orgs.map((o) => o.governing_law))).toEqual(new Set(["fl_718", "fl_720"]));
  });

  it("turns on every money module a walk needs", async () => {
    await run();
    for (const org of fake.table("hoa_organizations")) {
      for (const key of ["payments", "funds", "bank_feed", "quickbooks"]) expect(featureIsOn(org, key), `${org.slug} ${key}`).toBe(true);
    }
  });

  it("a second run writes nothing", async () => {
    const first = await run();
    expect(first.created).toBeGreaterThan(0);
    const before = writes().length;
    const second = await run();
    expect(second.created).toBe(0);
    expect(second.newUsers).toEqual([]);
    expect(writes()).toHaveLength(before);
  });

  it("a dry run writes nothing and counts what an apply creates", async () => {
    const planned = await run(true);
    expect(writes()).toHaveLength(0);
    expect(planned.created).toBe((await run()).created);
  });

  it("uses only reserved addresses and calls nothing that sends mail", async () => {
    await run();
    const addresses = JSON.stringify(fake.tables).match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.filter((a) => !a.endsWith(".example.com"))).toEqual([]);
    expect(JSON.stringify(fake.tables)).not.toMatch(/1033|lenox/i);
    expect(writes().every((c) => c.path.startsWith("/items/") || c.path === "/users")).toBe(true);
  });

  it("gives every community the six sign-ins, one user each", async () => {
    await run();
    expect(fake.table("users")).toHaveLength(SETUP_PEOPLE.length);
    for (const c of SETUP_COMMUNITIES) expect(inOrg("hoa_members", c.slug)).toHaveLength(SETUP_PEOPLE.length);
    const titles = fake.table("hoa_board_members").map((s) => s.title);
    expect(titles.filter((t) => t === "treasurer")).toHaveLength(4);
    expect(titles.filter((t) => t === "president")).toHaveLength(4);
  });

  it("charges only where HOA Connect bills, and only B's reserve has its own address", async () => {
    await run();
    for (const c of SETUP_COMMUNITIES) expect(inOrg("payment_requests", c.slug).length > 0).toBe(c.billsHere);
    const reserve = (slug: string) => inOrg("finance_funds", slug).find((f) => f.kind === "reserve")!;
    expect(reserve("payments-setup-b").pay_to).toBeTruthy();
    expect(reserve("payments-setup-a").pay_to).toBeUndefined();
    expect(inOrg("pay_to_accounts", "payments-setup-d")).toHaveLength(0);
  });

  it("leaves no offline method that is on without its details", async () => {
    await run();
    for (const c of SETUP_COMMUNITIES) {
      const options = setupOptions(c.setup);
      expect(sanitizePaymentOptions(options)).toMatchObject({ ok: true });
      const problems = methodProblems({
        options,
        payTo: inOrg("pay_to_accounts", c.slug) as any,
        funds: inOrg("finance_funds", c.slug) as any,
        onlineReady: false,
        quickbooksPayments: null,
      });
      expect(problems.zelle).toBeUndefined();
      expect(problems.check).toBeUndefined();
    }
  });

  it("refuses a community on one of its addresses that is not a test community, before writing", async () => {
    fake.table("hoa_organizations").push({ id: "real", slug: "payments-setup-c", payments_test_mode: false });
    await expect(run()).rejects.toThrow(/refusing/);
    expect(writes()).toHaveLength(0);
  });
});
