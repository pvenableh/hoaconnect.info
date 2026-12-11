/**
 * GET /api/org/money/summary: admins and every board seat (money:read) and
 * the payments module; one batched read; the month is the community's.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LENOX = "org-lenox";
let session: { user: { id: string } } | null;
let isAdmin: boolean;
let seat: boolean;
let moduleOn: boolean;
let batches: any[];
let tz: string;

beforeEach(async () => {
  session = { user: { id: "u-1" } };
  isAdmin = false;
  seat = false;
  moduleOn = true;
  batches = [];
  tz = "America/New_York";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T03:30:00Z")); // still Nov 30 in New York
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("requireUserSession", async () => {
    if (!session) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return session;
  });
  vi.stubGlobal("requireModule", async () => {
    if (!moduleOn) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("paymentModeFieldsOn", () => true);
  vi.stubGlobal("isStripeLiveMode", () => true);
  const access = await import("#core/server/utils/money-access");
  vi.stubGlobal("requireMoneyRead", access.requireMoneyRead);
  vi.stubGlobal("requireMoneyReadFrom", access.requireMoneyReadFrom);
  vi.stubGlobal("numericMoney", access.numericMoney);
  vi.stubGlobal("getUserSession", async () => session ?? {});
  vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin }));
  vi.stubGlobal("getBoardSeatActor", async () => (seat ? "board_member" : null));
  const approvalsMod = await import("#core/server/utils/money-approvals");
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvalsMod as any)[k]);
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", () => false);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    return {
      members: session
        ? [{ id: "m-1", user: session.user.id, status: "active", role: isAdmin ? "role-admin" : null, manager_permissions: null, board_member_terms: seat ? [{ title: "director", status: "published", term_start: null, term_end: null }] : [] }]
        : [],
      org: [{ id: LENOX, timezone: tz, payments_test_mode: false }],
      funds: [{ id: "f-op", name: "Operating", kind: "operating" }],
      allocations: [
        { id: "a-1", kind: "payment", amount: "100.00", date: "2026-11-30", payment_request: "c-1", transaction: { status: "succeeded", livemode: true } },
        { id: "a-2", kind: "payment", amount: "50.00", date: "2026-11-30", payment_request: "c-1", transaction: { status: "succeeded", livemode: false } },
        { id: "a-3", kind: "payment", amount: "25.00", date: "2026-12-01", payment_request: "c-1", transaction: { status: "succeeded", livemode: true } },
      ],
      charges: [{ id: "c-1", status: "pending", due_date: "2026-11-15", amount: "175.00", amount_remaining: "75.00", fund: null }],
    };
  });
});

afterEach(() => vi.useRealTimers());

const call = async (query: Record<string, string>) =>
  ((await import("#core/server/api/org/money/summary.get")).default as any)({ __query: query });

describe("GET /api/org/money/summary", () => {
  it("401 without a session, 400 without orgId", async () => {
    session = null;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 401 });
    session = { user: { id: "u-1" } };
    await expect(call({})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("admits an admin and a board seat, and refuses a plain member", async () => {
    isAdmin = true;
    await expect(call({ orgId: LENOX })).resolves.toBeTruthy();
    isAdmin = false;
    seat = true;
    await expect(call({ orgId: LENOX })).resolves.toBeTruthy();
    seat = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses when the payments module is off", async () => {
    isAdmin = true;
    moduleOn = false;
    await expect(call({ orgId: LENOX })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("reads once, for this org only", async () => {
    isAdmin = true;
    await call({ orgId: LENOX });
    expect(batches).toHaveLength(1);
    for (const k of ["allocations", "charges", "funds"]) expect(batches[0][k].filter.organization).toEqual({ _eq: LENOX });
  });

  it("is the community's month, live-mode rows only, with the rows behind Collected", async () => {
    isAdmin = true;
    const res = await call({ orgId: LENOX });
    // 03:30 UTC on Dec 1 is Nov 30 in New York: November, and the test-mode row stays out.
    expect(res.month.key).toBe("2026-11");
    expect(res.collected.amount).toBe(100);
    expect(res.collected.ids).toEqual(["a-1"]);
    expect(res.lines).toEqual([{ id: "a-1", kind: "payment", amount: 100, date: "2026-11-30", charge: "c-1" }]);
    expect(res.outstanding.byFund[0]).toMatchObject({ name: "Operating", amount: 75, ids: ["c-1"] });
    tz = "Europe/Berlin";
    expect((await call({ orgId: LENOX })).month.key).toBe("2026-12");
  });
});
