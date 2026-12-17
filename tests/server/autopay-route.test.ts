// GET, POST and DELETE /api/org/money/autopay (docs/spec-payments-owner.md §4.2,
// §4.8): who may, turning it on with a saved method (the method fields, one
// record, the email), never with another member's, and off again.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";

const { notifyUsers, retrieve, search } = vi.hoisted(() => ({ notifyUsers: vi.fn(async () => undefined), retrieve: vi.fn(), search: vi.fn() }));

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query?: any) => ({ cmd: "readItems", collection, query }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "updateItem", collection, id, data }),
  createItem: (collection: string, data: any) => ({ cmd: "createItem", collection, data }),
}));
vi.mock("#core/server/utils/notify", () => ({ notifyUsers }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const get = (await import("#core/server/api/org/money/autopay/index.get")).default as (e: H3Event) => Promise<any>;
const post = (await import("#core/server/api/org/money/autopay/index.post")).default as (e: H3Event) => Promise<any>;
const del = (await import("#core/server/api/org/money/autopay/index.delete")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const MINE = "33333333-3333-4333-8333-333333333333";
const THEIRS = "44444444-4444-4444-8444-444444444444";
const event = {} as H3Event;
const today = new Date().toISOString().slice(0, 10);

type Row = Record<string, any>;
let methods: Row[];
let charges: Row[];
let orgRow: Row;
let lead: boolean;
let schedules: Row[];
let writes: Row[];
let body: Row;
let batches: number;

beforeEach(() => {
  vi.clearAllMocks();
  resetAccountingLeadCache();
  lead = false;
  schedules = [];
  batches = 0;
  writes = [];
  orgRow = { id: ORG, name: "Oak Court", is_demo: false, stripe_connect_account_id: "acct_org", connect_charges_enabled: true };
  methods = [
    { id: MINE, organization: ORG, member: ME, type: "us_bank_account", brand: "Chase", last4: "6789", status: "active", is_autopay: false, stripe_customer_id: "cus_me", stripe_payment_method_id: "pm_me" },
    { id: THEIRS, organization: ORG, member: "other", type: "card", status: "active", is_autopay: false, stripe_customer_id: "cus_o", stripe_payment_method_id: "pm_o" },
  ];
  charges = [{ id: "c1", organization: ORG, member: ME, status: "active", request_type: "monthly_dues", amount: 400, amount_remaining: 400, due_date: today }];
  body = { orgId: ORG, methodId: MINE, scope: "dues", ceilingCents: 50000 };
  retrieve.mockResolvedValue({ customer: "cus_me" });
  search.mockResolvedValue({ data: [] });
  vi.stubGlobal("getQuery", () => ({ orgId: ORG }));
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u1" }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: ME }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches++;
    const mine = (rows: Row[], f: any) => rows.filter((r) => r.member === (f.member?._eq ?? ME) && (!f.is_autopay || r.is_autopay));
    return {
      ...(specs.__quickbooks_lead ? { __quickbooks_lead: lead ? [{ id: "l" }] : [] } : {}),
      ...(specs.org ? { org: [orgRow] } : {}),
      ...(specs.who ? { who: [{ first_name: "Olive", last_name: "Owner", email: "olive@example.com" }] } : {}),
      ...(specs.methods ? { methods: mine(methods, specs.methods.filter) } : {}),
      ...(specs.charges ? { charges } : {}),
      ...(specs.pending ? { pending: [], schedules, operating: [{ id: "f-op", kind: "operating", status: "active" }] } : {}),
    };
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.cmd === "readItems") return [];
      writes.push(op);
      return { id: "new" };
    },
  }));
  vi.stubGlobal("getStripeFor", async () => ({
    stripe: { paymentMethods: { retrieve, list: vi.fn(async () => ({ data: [] })) }, paymentIntents: { search } },
    mode: "test",
  }));
});

describe("GET autopay", () => {
  it("is off and offered to a member billed this year, with their methods", async () => {
    const res = await get(event);
    expect(res).toMatchObject({ eligible: true, on: false, memberId: ME, methods: [{ id: MINE, label: "Chase ••6789", fee: "$3.00 fee, up to $5.00 on larger payments" }] });
    expect(batches).toBe(1);
  });
  it("is not offered with no charge in a year and no schedule, in the demo, or while QuickBooks leads", async () => {
    charges = [{ ...charges[0], due_date: "2020-01-01" }];
    expect(await get(event)).toEqual({ eligible: false, on: false });
    charges[0]!.due_date = today;
    orgRow.is_demo = true;
    expect(await get(event)).toEqual({ eligible: false, on: false });
    orgRow.is_demo = false;
    resetAccountingLeadCache();
    lead = true;
    expect(await get(event)).toEqual({ eligible: false, on: false });
  });
  it("on: what it charges next, with the fee", async () => {
    Object.assign(methods[0]!, { is_autopay: true, autopay_authorized_at: "2026-01-01T00:00:00Z", autopay_scope: "dues" });
    const res = await get(event);
    expect(res).toMatchObject({ on: true, scope: "dues", method: { label: "Chase ••6789" }, next: { totalCents: 40323, chargeIds: ["c1"] }, held: "waiting_notice", lastRun: null });
  });
  it("never names a run dated after today as the last payment (8.3)", async () => {
    Object.assign(methods[0]!, { is_autopay: true, autopay_authorized_at: "2026-01-01T00:00:00Z", autopay_scope: "dues" });
    const intent = (date: string, amount: number) => ({ status: "succeeded", amount, metadata: { member_id: ME, autopay_date: date, autopay_charge_ids: "c1" } });
    search.mockResolvedValue({ data: [intent("2026-01-02", 40300), intent("2999-01-25", 25000)] });
    const res = await get(event);
    expect(res.lastRun).toMatchObject({ date: "2026-01-02", totalCents: 40300 });
    search.mockResolvedValue({ data: [intent("2999-01-25", 25000)] });
    expect((await get(event)).lastRun).toBeNull();
  });
  it("leaves a dues line funds-off has paused out of the estimate (plan-payments-easy Decided 13)", async () => {
    Object.assign(methods[0]!, { is_autopay: true, autopay_authorized_at: "2026-01-01T00:00:00Z", autopay_scope: "dues" });
    charges = [];
    const line = (id: string, fund: string, amount: number) => ({ id, title: "Dues", amount, fund, status: "active", cadence: "monthly", start_date: "2099-01-01" });
    schedules = [line("s-op", "f-op", 100), line("s-res", "f-res", 50)];
    orgRow.modules = { finance_level: "collect" };
    expect(await get(event)).toMatchObject({ next: { subtotalCents: 10000, estimate: true } });
    orgRow.modules = { finance_level: "track" };
    expect(await get(event)).toMatchObject({ next: { subtotalCents: 15000, estimate: true } });
  });
});

describe("POST autopay", () => {
  it("writes the method, keeps one record and emails the copy, from one batched read", async () => {
    expect(await post(event)).toMatchObject({ on: true });
    expect(batches).toBe(1);
    const record = writes.find((w) => w.collection === "autopay_authorizations");
    expect(record).toMatchObject({ cmd: "createItem", data: { member: ME, member_name: "Olive Owner", payment_method: MINE, method_label: "Chase bank account ending 6789", ceiling: 500, text_version: "2", livemode: false } });
    expect(writes.filter((w) => w.collection === "autopay_authorizations")).toHaveLength(1);
    const method = writes.find((w) => w.collection === "payment_methods")!;
    expect(method.data).toMatchObject({ is_autopay: true, autopay_scope: "dues", autopay_ceiling: 500, autopay_authorization_text: record!.data.text });
    expect(notifyUsers).toHaveBeenCalledTimes(1);
    expect((notifyUsers.mock.calls[0] as any)[0]).toMatchObject({ essential: true, recipientUserIds: ["u1"] });
  });
  it("another member's method is 404 and nothing is written", async () => {
    body.methodId = THEIRS;
    await expect(post(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(writes).toEqual([]);
  });
  it("is refused in the demo and while QuickBooks leads", async () => {
    orgRow.is_demo = true;
    await expect(post(event)).rejects.toMatchObject({ statusCode: 403 });
    orgRow.is_demo = false;
    lead = true;
    await expect(post(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(writes).toEqual([]);
  });
});

describe("DELETE autopay", () => {
  it("turns the method off, ends the record and tells the owner", async () => {
    methods[0]!.is_autopay = true;
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (op: any) => (op.cmd === "readItems" ? [{ id: "auth-1" }] : (writes.push(op), {})),
    }));
    expect(await del(event)).toEqual({ on: false });
    expect(writes).toEqual([
      expect.objectContaining({ collection: "payment_methods", id: MINE, data: { is_autopay: false } }),
      // Ending touches nothing else: who agreed is never rewritten.
      expect.objectContaining({ collection: "autopay_authorizations", id: "auth-1", data: { ended_at: expect.any(String), ended_by: "owner" } }),
    ]);
    expect((notifyUsers.mock.calls[0] as any)[0].subject).toContain("Autopay is off");
  });
  it("already off: nothing written, no email", async () => {
    await del(event);
    expect(writes).toEqual([]);
    expect(notifyUsers).not.toHaveBeenCalled();
  });
});
