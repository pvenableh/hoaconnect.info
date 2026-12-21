/** The all-communities list and the copy (docs/spec-payment-options.md §7, §9). */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { presetFor } from "#core/shared/payments/options";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
const routes: Record<string, (e: any) => Promise<any>> = {};
/** The communities the session user is admin of. */
let adminOf: string[] = [];

const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, { slug: "lenox", modules: null, payment_setup: "hoa_connect", payment_options: presetFor("hoa_connect", ["check"]) });
  Object.assign(base.hoa_organizations![1]!, { slug: "elsewhere", payment_setup: null, payment_options: null });
  return {
    ...base,
    hoa_members: [...base.hoa_members!, { id: "second", organization: OTHER, user: ID.userAdmin, status: "active" }],
    pay_to_accounts: [{ id: "acct", organization: ORG, name: "Operating", zelle_address: "dues@x.test", status: "active" }],
    finance_funds: [],
    bank_accounts: [],
    books_openings: [],
    bank_transactions: [],
    payment_notices: [{ id: "n", organization: OTHER, status: "open", sent_on: "2020-01-01" }],
    money_approvals: [],
    payment_methods: [],
    quickbooks_links: [],
  };
};

const call = (name: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) => routes[name]!(ev({ body, query }));
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read") && c.op !== "aggregate");

beforeAll(async () => {
  process.env.PAYMENT_OPTIONS = "1";
  fake = stubGlobals(state);
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatchRest);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("orgMembersSpec", (orgId: string) => ({ collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: ["id", "organization"], limit: -1 }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("orgHatsFrom", async (_e: unknown, members: any[]) => ({
    userId: state.who.userId,
    isAdmin: adminOf.includes(String(members[0]?.organization ?? ORG)),
    offices: [],
    managerGrants: null,
  }));
  vi.stubGlobal("ledgerActorFor", async () => ({ name: "Ada" }));
  vi.stubGlobal("writeAuditEntry", async () => undefined);
  routes.list = (await import("#core/server/api/user/communities-money.get")).default;
  routes.copy = (await import("#core/server/api/org/money/ways-to-pay/copy.post")).default;
});
afterAll(() => void delete process.env.PAYMENT_OPTIONS);

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  adminOf = [ORG, OTHER];
  fake.reset();
});

describe("communities-money", () => {
  it("lists only communities the caller manages, whatever is in the query", async () => {
    adminOf = [ORG];
    const res = await call("list", {}, { orgId: OTHER });
    expect(res.communities.map((c: any) => c.id)).toEqual([ORG]);
    expect(writes()).toEqual([]);
  });

  it("shows a dash where the module is off", async () => {
    Object.assign(state.db.hoa_organizations![1]!, { modules: { payments: false } });
    const res = await call("list");
    expect(res.communities.find((c: any) => c.id === OTHER)).toMatchObject({ notices: "—", transfers: "—" });
  });
});

describe("copy", () => {
  it("previews without writing, then copies no accounts", async () => {
    const preview = await call("copy", { fromOrgId: ORG, toOrgId: OTHER });
    expect(preview.applied).toBe(false);
    expect(writes()).toEqual([]);
    await call("copy", { fromOrgId: ORG, toOrgId: OTHER, apply: true });
    const other = state.db.hoa_organizations![1]!;
    expect(other.payment_setup).toBe("hoa_connect");
    expect(other.payment_options.methods.check).toBe(true);
    expect(state.db.pay_to_accounts).toHaveLength(1);
  });

  it("needs admin in both", async () => {
    adminOf = [ORG];
    await expect(call("copy", { fromOrgId: ORG, toOrgId: OTHER, apply: true })).rejects.toMatchObject({ statusCode: 403 });
  });
});
