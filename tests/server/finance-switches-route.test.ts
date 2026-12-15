/**
 * GET and PATCH /api/org/money/finance-switches (docs/plan-finance-dashboard.md
 * §4): the only writer of "Owners can see Finances" (default on) and "Owners can
 * see vendors" (default off). Admin only; one Community Ledger line per change.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let patch: (e: any) => Promise<any>;
let get: (e: any) => Promise<any>;
const audit: any[] = [];
const call = (body: Record<string, unknown>) => patch(ev({ body: { orgId: ORG, ...body } }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => void audit.push(entry));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: state.who.userId, name: "Ada Min", email: "ada@example.test" }));
  patch = (await import("#core/server/api/org/money/finance-switches.patch")).default;
  get = (await import("#core/server/api/org/money/finance-switches.get")).default;
});

beforeEach(() => {
  state.db = seed();
  state.who = PERSONAS.admin;
  audit.length = 0;
  fake.reset();
});

describe("finance switches", () => {
  it("reads the defaults: Finances on, vendors off", async () => {
    await expect(get(ev({ query: { orgId: ORG } }))).resolves.toEqual({ owners_see_finances: true, owners_see_vendors: false });
  });

  it("is for admins: a board seat and a resident get 403, on read and write", async () => {
    for (const who of [PERSONAS.board, PERSONAS.owner]) {
      state.who = who;
      await expect(call({ owners_see_finances: false })).rejects.toMatchObject({ statusCode: 403 });
      await expect(get(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(writes()).toHaveLength(0);
  });

  it("writes only what changed, with one ledger line", async () => {
    await expect(call({ owners_see_finances: false, owners_see_vendors: false })).resolves.toEqual({ owners_see_finances: false, owners_see_vendors: false });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.data).toEqual({ owners_see_finances: false });
    expect(audit).toHaveLength(1);
    expect(audit[0].summary).toBe("Finances changed by Ada Min: owners can see Finances on → off.");
  });

  it("a change to nothing writes nothing; a stray field is refused", async () => {
    await call({ owners_see_finances: true });
    expect(writes()).toHaveLength(0);
    expect(audit).toHaveLength(0);
    await expect(call({ name: "x" })).rejects.toMatchObject({ statusCode: 400 });
  });
});
