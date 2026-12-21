/**
 * GET /api/org/money/desk (docs/spec-payments-desk.md §5.2): admins, board
 * seats and a manager with billing; one batched read, this community only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "org-lenox";
let role: "admin" | "seat" | "billing" | "manager" | "member";
let moduleOn: boolean;
let lead: boolean;
let batches: any[];
/** The manager's grants and the community's switch (plan-payments-easy 4.15). */
let grants: Record<string, boolean> | null;
let modules: Record<string, unknown>;
let waiting: any[];
let setup: string | null;

beforeEach(async () => {
  role = "admin";
  moduleOn = true;
  lead = false;
  batches = [];
  grants = null;
  modules = {};
  waiting = [];
  setup = null;
  vi.unstubAllEnvs();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T18:00:00Z"));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-1" } }));
  vi.stubGlobal("requireModule", async () => {
    if (!moduleOn) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("isStripeLiveMode", () => true);
  vi.stubGlobal("paymentModeFieldsOn", () => true);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  vi.stubGlobal("numericMoney", access.numericMoney);
  const approvals = await import("#core/server/utils/money-approvals");
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvals as any)[k]);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-manager");
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    // The manager's asks: a second read of the listed charges (desk-asks.ts).
    if (specs.open) {
      return {
        charges: [
          { id: "c-1", status: "overdue", amount: "175.00", amount_paid: "0.00", transactions: [] },
          { id: "c-2", status: "active", amount: "100.00", amount_paid: "20.00", transactions: [{ status: "succeeded" }] },
        ],
        open: waiting,
        fees: [],
      };
    }
    const roles: Record<string, string | null> = { admin: "role-admin", seat: null, billing: "role-manager", manager: "role-manager", member: null };
    return {
      members: [
        {
          id: "m-1", user: "u-1", status: "active", role: roles[role],
          manager_permissions: grants ?? (role === "billing" ? { billing: true } : null),
          board_member_terms: role === "seat" ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [],
        },
      ],
      __quickbooks_lead: lead ? [{ id: "q" }] : [],
      ...(specs.__quickbooks_setup ? { __quickbooks_setup: [{ id: ORG, payment_setup: setup }] } : {}),
      org: [{ id: ORG, timezone: "America/New_York", payments_test_mode: false, payment_grace_period_days: 10, books_start_date: null, modules }],
      funds: [{ id: "f-op", name: "Operating", kind: "operating" }],
      allocations: [],
      charges: [
        { id: "c-1", status: "overdue", title: "Dues", due_date: "2026-11-01", amount: "175.00", amount_remaining: "175.00", member: { id: "h-1", first_name: "Ann", last_name: "A" }, unit: { id: "u1", unit_number: "4B" } },
        { id: "c-2", status: "active", title: "Dues", due_date: "2026-11-01", amount: "100.00", amount_remaining: "100.00", member: { id: "h-2", first_name: "Bo", last_name: "B" }, unit: { id: "u2", unit_number: "5" } },
      ],
      pending: [{ status: "pending", payment_request: "c-2", metadata: {} }],
      people: [{ id: "h-1", email: "ann@example.com", user: null }],
      autopay: [{ id: "pm", member: "h-2" }],
      waiting: [],
    };
  });
});

const call = async (query: Record<string, string> = { orgId: ORG }) =>
  ((await import("#core/server/api/org/money/desk.get")).default as any)({ __query: query });

describe("GET /api/org/money/desk", () => {
  it("reads for an admin, a board seat and a billing manager; 403 otherwise", async () => {
    for (const r of ["admin", "seat", "billing"] as const) {
      role = r;
      await expect(call()).resolves.toBeTruthy();
    }
    for (const r of ["manager", "member"] as const) {
      role = r;
      await expect(call()).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("needs orgId, a real month, and the payments module", async () => {
    await expect(call({})).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ orgId: ORG, month: "2026-13" })).rejects.toMatchObject({ statusCode: 400 });
    moduleOn = false;
    await expect(call()).rejects.toMatchObject({ statusCode: 404 });
  });

  it("one batch, this community only, with the desk's rows", async () => {
    const res = await call();
    expect(batches).toHaveLength(1);
    for (const k of ["allocations", "charges", "funds", "pending", "people", "autopay", "waiting"]) {
      expect(batches[0][k].filter.organization).toEqual({ _eq: ORG });
    }
    expect(res.households.map((h: any) => [h.name, h.stage, h.email, h.autopay])).toEqual([
      ["Ann A", "past_grace", true, false],
      ["Bo B", "current", false, true],
    ]);
    expect(res.figures.outstandingCents).toBe(27500);
    expect(res.access).toEqual({ canRecord: true, canRemind: true, canStatements: true, canBill: true, canCredit: true });
  });

  it("a board member records but does not bill; while QuickBooks leads nothing is recorded or reminded", async () => {
    role = "seat";
    expect((await call()).access).toMatchObject({ canRecord: true, canBill: false });
    lead = true;
    expect((await call()).access).toEqual({ canRecord: false, canRemind: false, canStatements: true, canBill: false, canCredit: false });
  });

  it("says who sends the bills, and offers nothing another system keeps", async () => {
    vi.stubEnv("PAYMENT_OPTIONS", "1");
    vi.stubEnv("QUICKBOOKS_PUSH", "1");
    for (const [s, billedBy, canBill, canRecord] of [
      ["hoa_connect", "app", true, true],
      ["quickbooks_app_bills", "app", true, true],
      ["quickbooks_bookkeeper_bills", "quickbooks", false, true],
      ["other_system", "other_system", false, false],
    ] as const) {
      setup = s;
      const res = await call();
      expect([res.billedBy, res.access.canBill, res.access.canRecord, res.access.canRemind], s).toEqual([billedBy, canBill, canRecord, canRecord]);
    }
  });
});

describe("a manager's asks (plan-payments-easy 4.15)", () => {
  const ON = { managers_may_ask_charges: true };
  const BOTH = { billing: true, projects: true };

  beforeEach(() => {
    role = "billing";
    grants = BOTH;
    modules = ON;
  });

  it("with both grants and the setting on, each listed charge says what may be asked, read for this community only", async () => {
    waiting = [{ charge: "c-1" }];
    const res = await call();
    expect(res.asks).toEqual({ "c-1": { movable: false, pending: true }, "c-2": { movable: false, pending: false } });
    waiting = [];
    expect((await call()).asks["c-1"]).toEqual({ movable: true, pending: false });
    const second = batches[1];
    for (const k of ["charges", "open", "fees"]) expect(second[k].filter.organization).toEqual({ _eq: ORG });
    expect(second.charges.filter.id._in).toEqual(["c-1", "c-2"]);
  });

  it.each([
    ["the setting off", () => (modules = {})],
    ["no projects grant", () => (grants = { billing: true })],
    ["QuickBooks leading", () => (lead = true)],
    ["an admin", () => (role = "admin")],
    ["a board seat", () => (role = "seat")],
  ])("%s: null, and no second read", async (_name, arrange) => {
    arrange();
    expect((await call()).asks).toBeNull();
    expect(batches).toHaveLength(1);
  });

  it("projects without billing does not reach the desk at all", async () => {
    grants = { projects: true };
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
  });
});
