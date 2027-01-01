/**
 * GET /api/org/money/compare-years: who may open it is Finances' rule, and a
 * project's name goes only to who may open the project.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LENOX = "00000000-0000-4000-8000-0000000000bb";
let session: { user: { id: string } } | null;
let me: Record<string, unknown>;
let org: Record<string, unknown>;
let modules: Record<string, boolean>;
let batches: any[];
let sharedYears: Array<{ year: number; shared_at?: string | null; unshared_at?: string | null }>;
let months: any[];
let bankAccounts: any[];

beforeEach(async () => {
  session = { user: { id: "u-1" } };
  me = { member_type: "owner", units: [] };
  org = { id: LENOX, timezone: "America/New_York", fiscal_year_start_month: 1, owners_see_finances: true, owners_see_vendors: false, quickbooks_leads: false };
  modules = { expenses: true, bank_feed: true };
  batches = [];
  sharedYears = [];
  months = [];
  bankAccounts = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-20T15:00:00Z"));
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("isStripeLiveMode", () => true);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("requireModule", async (_e: any, _o: string, key: string) => {
    if (!modules[key]) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("orgGateOf", async () => ({ modules }));
  vi.stubGlobal("moduleOn", (m: Record<string, boolean>, k: string) => m?.[k] !== false);
  vi.stubGlobal("gateOn", (o: { modules?: Record<string, boolean> } | null, k: string) => !!o && o.modules?.[k] !== false);
  // The layout map rereads once a day has passed, which the New Year test does.
  vi.spyOn(await import("#core/server/utils/directus-graphql"), "liveFieldsOf").mockReturnValue([]);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  const approvalsMod = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("numericMoney", access.numericMoney);
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvalsMod as any)[k]);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    // The second read, only when a past year is shared: its bank rows and their labelled lines.
    if (specs.lines && specs.rows) {
      return {
        rows: [
          { id: "r-1", date: "2026-03-10", amount: "-500.00", account: "a-1" },
          { id: "r-2", date: "2026-04-01", amount: "800.00", account: "a-1" },
          { id: "r-3", date: "2026-05-01", amount: "-60.00", account: "a-1" },
        ],
        lines: [
          { row: "r-1", amount: "-500.00", kind: "expense", unit: null, fund: null, category: "insurance", for_months: null, confirmed_by: "u-9" },
          { row: "r-2", amount: "800.00", kind: "owner_payment", unit: "unit-4B", fund: "f-op", category: "dues", for_months: null, confirmed_by: "u-9" },
        ],
      };
    }
    return {
      pastYears: sharedYears,
      typedMonths: months,
      members: [
        { id: "m-1", user: "u-1", first_name: "Pat", last_name: "Owner", status: "active", role: null, manager_permissions: null, board_member_terms: [], ...me },
        { id: "m-2", user: "u-2", first_name: "Jane", last_name: "Doe", status: "active", role: null, member_type: "owner", board_member_terms: [] },
      ],
      org: [org],
      funds: [
        { id: "f-op", name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null },
        { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: false, opening_balance_date: null },
      ],
      allocations: [
        { kind: "payment", amount: "300.00", date: "2027-02-01", fund: null, payment_request: { id: "c-1", request_type: "monthly_dues" }, transaction: { method: "card" } },
        { kind: "payment", amount: "25.00", date: "2027-02-01", fund: null, payment_request: { id: "c-2", request_type: "late_fee" }, transaction: { method: "card" } },
        { kind: "payment", amount: "900.00", date: "2027-02-01", fund: "f-res", payment_request: { id: "c-3", request_type: "monthly_dues" }, transaction: { method: "card" } },
      ],
      expenses: [
        { id: "e-1", status: "paid", title: "Mowing", amount: "120.00", category: "landscaping", project: "p-1", fund: null, paid_date: "2027-02-01", expense_date: "2027-02-28", vendor: "Acme", vendor_ref: { id: "v-1", name: "Acme Lawns", hoa_member: null } },
        { id: "e-2", status: "paid", title: "Refund Jane Doe", amount: "40.00", category: "other", fund: null, paid_date: "2027-03-02", expense_date: null, vendor: "Jane Doe", vendor_ref: null },
      ],
      projects: [{ id: "p-1", title: "Secret Roof", member_visible: false }],
      budgets: [{ id: "b-1", fiscal_year: 2027, fund: null, state: "adopted" }],
      budgetLines: [{ budget: "b-1", kind: "expense", category: "landscaping", amount: "1200.00", months: null }],
      bank: [{ amount: "-50.00", date: "2027-03-05", match_kind: "none" }],
      bills: [
        { id: "e-3", status: "approved", amount: "200.00", fund: null },
        { id: "e-4", status: "submitted", amount: "50.00", fund: "f-res" },
      ],
      transfers: [],
      bankAccounts,
      openCharges: [
        { id: "c-9", status: "pending", source: null, amount: "100.00", amount_remaining: "100.00", fund: null },
        { id: "c-10", status: "overdue", source: null, amount: "40.00", amount_remaining: null, fund: "f-res" },
        { id: "c-11", status: "draft", source: null, amount: "999.00", amount_remaining: null, fund: null },
      ],
    };
  });
});

afterEach(() => vi.useRealTimers());

const call = async (query: Record<string, string>) =>
  ((await import("#core/server/api/org/money/compare-years.get")).default as any)({ __query: query });

describe("GET /api/org/money/compare-years", () => {
  const elevated = async (yes: boolean) => vi.spyOn(await import("#core/server/utils/project-access"), "getProjectAccess").mockResolvedValue({ elevated: yes } as never);

  it("400 without a community, 403 for a tenant and where owners don't see Finances", async () => {
    await expect(call({})).rejects.toMatchObject({ statusCode: 400 });
    org.owners_see_finances = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
    org.owners_see_finances = true;
    me = { member_type: "tenant", units: [] };
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("reads this community only, and names a project to who may open it", async () => {
    me = { role: "role-admin" };
    await elevated(true);
    const a = await call({ orgId: LENOX, soFar: "1" });
    for (const [k, s] of Object.entries(batches[0] as Record<string, any>)) if (!["org", "startOrg"].includes(k)) expect(JSON.stringify(s.filter), k).toContain(LENOX);
    expect(a.projects).toEqual([{ id: "p-1", title: "Secret Roof", spent: [120] }]);
    await elevated(false);
    expect((await call({ orgId: LENOX, soFar: "1" })).projects).toEqual([{ id: null, title: "Other projects", spent: [120] }]);
  });

  it("an owner gets no project, vendor or hidden fund", async () => {
    const a = await call({ orgId: LENOX, soFar: "1" });
    expect(a).toMatchObject({ viewer: "owner", projects: null, payees: null, funds: [{ id: "f-op" }] });
    expect(a.categories.find((c: any) => c.key === "landscaping").spent).toEqual([120]);
    expect(JSON.stringify(a)).not.toMatch(/Secret|Acme|Jane/);
  });
});
