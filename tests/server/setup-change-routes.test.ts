/** Applying a change of setup, and bringing a file in (docs/spec-payment-options.md §6.5, §6.6, §9). */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { boardTitleToActor } from "#core/shared/permissions";
import { presetFor } from "#core/shared/payments/options";
import { ID, ORG, PERSONAS, UNIQUE_FIELDS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
const routes: Record<string, (e: any) => Promise<any>> = {};

const db = (): Db => {
  const base = seed();
  Object.assign(base.hoa_organizations![0]!, { slug: "lenox", state: "FL", payment_setup: "hoa_connect", payment_options: presetFor("hoa_connect", []), payment_setup_history: null });
  return {
    ...base,
    pay_to_accounts: [],
    finance_funds: [{ id: "fund-op", organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    bank_accounts: [],
    hoa_units: [{ id: "u1", organization: ORG, unit_number: "4B" }],
    hoa_member_units: [{ id: "l1", member_id: ID.memberAnn, unit_id: "u1", member_type: "owner", is_primary_unit: true, status: "published" }],
    payment_requests: [{ id: "c1", organization: ORG, member: ID.memberAnn, unit: "u1", status: "active", amount: "350.00", amount_paid: "0", due_date: "2020-01-01" }],
    payment_allocations: [],
    payment_methods: [],
    payment_schedules: [{ id: "s1", organization: ORG, status: "active", cadence: "monthly", start_date: "2020-01-01", last_generated_period: "2020-02" }],
    external_ledger: [],
    quickbooks_links: [],
    money_approvals: [],
    money_approval_decisions: [],
  };
};

const today = () => new Date().toISOString().slice(0, 10);
const org = () => state.db.hoa_organizations![0]!;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const change = (to: string, changeId: number, over: Record<string, unknown> = {}) => routes.change!(ev({ body: { orgId: ORG, to, start: today(), changeId: uuid(changeId), ...over } }));
const charges = () => state.db.payment_requests!;

beforeAll(async () => {
  process.env.PAYMENT_OPTIONS = "1";
  fake = stubGlobals(state);
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatchRest);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("orgMembersSpec", () => ({ collection: "hoa_members", filter: {}, fields: ["id"], limit: -1 }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("orgHatsFrom", async () => ({
    userId: state.who.userId,
    isAdmin: !!state.who.admin,
    offices: state.who.office ? [boardTitleToActor(state.who.office)!] : [],
    managerGrants: state.who.grants ?? null,
  }));
  vi.stubGlobal("ledgerActorFor", async () => ({ name: "Ada" }));
  vi.stubGlobal("writeAuditEntry", async () => undefined);
  // A recorded payment's receipt: never sent from a test.
  vi.stubGlobal("safeRequestOrigin", async () => null);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("closeWaiversOfPaidCharge", async () => undefined);
  routes.change = (await import("#core/server/api/org/money/setup/change.post")).default;
  routes.preview = (await import("#core/server/api/org/money/import/preview.post")).default;
  routes.import = (await import("#core/server/api/org/money/import/index.post")).default;
});
afterAll(() => void delete process.env.PAYMENT_OPTIONS);

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
});

describe("change of setup", () => {
  it("goes to another system and back with balances unchanged", async () => {
    await change("other_system", 1);
    expect(org().payment_setup).toBe("other_system");
    await change("hoa_connect", 2);
    expect(org().payment_setup).toBe("hoa_connect");
    expect(charges()).toHaveLength(1);
    expect(org().payment_setup_history).toHaveLength(2);
    // The months in between are never billed.
    expect(state.db.payment_schedules![0]!.last_generated_period > "2020-02").toBe(true);
  });

  it("writes only the difference, once", async () => {
    await change("other_system", 1, { confirmed: { u1: 400 } });
    expect(charges()[1]).toMatchObject({ request_type: "balance_forward", amount: 50, unit: "u1", fund: "fund-op", due_date: today() });
    expect(await change("other_system", 1, { confirmed: { u1: 400 } })).toMatchObject({ replayed: true });
    expect(charges()).toHaveLength(2);
  });

  it("two applies of one change at once write the difference once", async () => {
    // payment_requests.dedupe_key is unique on the instance (scripts/create-funds-dedupe-keys.ts).
    (UNIQUE_FIELDS as Record<string, readonly string[]>).payment_requests = ["dedupe_key"];
    try {
      const both = await Promise.all([change("other_system", 3, { confirmed: { u1: 400 } }), change("other_system", 3, { confirmed: { u1: 400 } })]);
      expect(both.map((r) => r.setup)).toEqual(["other_system", "other_system"]);
      expect(charges().filter((c) => c.request_type === "balance_forward")).toHaveLength(1);
      expect(charges()[1]).toMatchObject({ amount: 50, dedupe_key: `setup:${uuid(3)}:u1` });
    } finally {
      delete (UNIQUE_FIELDS as Record<string, readonly string[]>).payment_requests;
    }
  });

  it("is refused before its day, with autopay on, and to anyone but an admin", async () => {
    await expect(change("other_system", 1, { start: "2999-01-01" })).rejects.toMatchObject({ statusCode: 422 });
    state.db.payment_methods = [{ id: "pm", organization: ORG, is_autopay: true, status: "active" }];
    await expect(change("other_system", 1)).rejects.toMatchObject({ statusCode: 409, data: { reason: "autopay_active" } });
    state.who = PERSONAS.owner;
    await expect(change("other_system", 1)).rejects.toMatchObject({ statusCode: 403 });
    expect(org().payment_setup).toBe("hoa_connect");
  });
});

describe("import", () => {
  const text = "unit,balance,date\n4B,125.00,1/31/2026";
  const run = async (name: "preview" | "import", over: Record<string, unknown> = {}) => routes[name]!(ev({ body: { orgId: ORG, kind: "balance", text, ...over } }));

  it("keeps another system's balances aside, never as charges", async () => {
    org().payment_setup = "other_system";
    const preview = await run("preview");
    expect(preview.rows).toEqual([{ line: 2, unit: "4B", day: "2026-01-31", amount: 125, household: "Ann Lee" }]);
    expect(await run("import", { hash: preview.hash })).toMatchObject({ added: 1 });
    expect(await run("import", { hash: preview.hash })).toMatchObject({ added: 0, updated: 1 });
    expect(state.db.external_ledger).toHaveLength(1);
    expect(state.db.external_ledger![0]).toMatchObject({ unit: "u1", amount: 125, dedupe_key: `ext:${ORG}:balance:u1:2026-01-31` });
    expect(charges()).toHaveLength(1);
  });

  it("records a payment file in our own books once, and says so the second time", async () => {
    const pay = "unit,amount,date,reference\n4B,350.00,1/31/2026,1042";
    const preview = await run("preview", { kind: "payment", text: pay });
    expect(await run("import", { kind: "payment", text: pay, hash: preview.hash })).toMatchObject({ added: 1, problems: [] });
    expect(await run("import", { kind: "payment", text: pay, hash: preview.hash })).toMatchObject({ added: 0, skipped: 1 });
    expect(state.db.payment_transactions!.filter((t) => t.amount === 350 || t.amount === "350.00")).toHaveLength(1);
  });

  it("refuses a file that changed, and balances in our own books", async () => {
    await expect(run("preview")).rejects.toMatchObject({ statusCode: 409, data: { reason: "payments_only" } });
    org().payment_setup = "other_system";
    await expect(run("import", { hash: "x" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "file_changed" } });
  });
});
