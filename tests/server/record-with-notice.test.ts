/**
 * Recording a payment that answers an "I've sent it" notice
 * (docs/spec-payment-options.md §5, W.4): both record routes take `noticeId?`.
 *
 * One bank line records once; a split across two funds allocates to the cent;
 * another household's notice is a 400 before anything is booked; a notice
 * already settled leaves the payment standing (`noticeMatched: false`); with no
 * `noticeId` the one open notice that fits is matched.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const UNIT = uuid(901);
const DUES = uuid(801);
const RESERVE = uuid(802);
const OTHER = uuid(316);

function db(): Db {
  const base = seed();
  const tx = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, account: "chk", date: "2026-12-19", amount: "350.33", name: "Zelle payment from BOB OWNER BACoowfxtkvg", merchant: null,
    pending: false, removed_at: null, match_kind: "none", deposit: null, payout: null, unit: UNIT, ...extra,
  });
  const notice = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, member: ID.memberBob, unit: UNIT, pay_to: null, method: "zelle", amount: 350.33, sent_on: "2026-12-18", reference: null,
    status: "open", transaction: null, settled_by: null, settled_at: null, client_key: `notice:${id}`, ...extra,
  });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, allocation_order: "due_date_then_type", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: OTHER, organization: ORG, user: null, first_name: "Olga", last_name: "Other", status: "active", role: ROLE.owner ?? null },
    ],
    finance_funds: [
      { id: "f-op", organization: ORG, kind: "operating", name: "Operating" },
      { id: "f-res", organization: ORG, kind: "reserve", name: "Reserve" },
    ],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", receives_payments: true }],
    bank_transactions: [tx("line", {}), tx("line2", { amount: "100.00" })],
    payment_requests: [
      { id: DUES, organization: ORG, member: ID.memberBob, unit: UNIT, title: "December dues", request_type: "monthly_dues", status: "active", amount: 250.1, amount_paid: 0, amount_remaining: 250.1, due_date: "2026-12-01", fund: "f-op" },
      { id: RESERVE, organization: ORG, member: ID.memberBob, unit: UNIT, title: "Roof assessment", request_type: "special_assessment", status: "active", amount: 100.23, amount_paid: 0, amount_remaining: 100.23, due_date: "2026-12-05", fund: "f-res" },
    ],
    hoa_member_units: [{ id: uuid(921), member_id: ID.memberBob, unit_id: UNIT, start_date: "2026-01-01", end_date: null, member_type: "owner", status: "published" }],
    payment_notices: [notice("n-bob", {}), notice("n-olga", { member: OTHER, unit: null }), notice("n-done", { status: "dismissed" })],
    payment_deposits: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let bankRecord: (e: any) => Promise<any>;
let record: (e: any) => Promise<any>;

const notice = (id: string) => state.db.payment_notices!.find((n) => n.id === id)!;
const fromLine = (id: string, over: Record<string, unknown> = {}) =>
  bankRecord(ev({ params: { id }, body: { orgId: ORG, clientKey: crypto.randomUUID(), memberId: ID.memberBob, method: "zelle", ...over } }));
const refusal = (p: Promise<any>) => p.then(() => null, (e) => ({ status: e.statusCode ?? 500, reason: e.data?.reason ?? null }));

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  bankRecord = (await import("#core/server/api/org/bank/transactions/[id]/record-payment.post")).default;
  record = (await import("#core/server/api/org/payments/record.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubEnv("RECEIVABLES_FIELDS", "1");
  vi.stubEnv("PAYMENT_OPTIONS", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("a bank line and a notice", () => {
  it("make one payment, and the notice is matched to it", async () => {
    const res = await fromLine("line", { noticeId: "n-bob" });
    expect(res).toMatchObject({ noticeId: "n-bob", noticeMatched: true, matched: true });
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(notice("n-bob")).toMatchObject({ status: "matched", transaction: res.transactionId });
    expect(notice("n-bob").settled_at).toBeTruthy();
  });

  it("with no noticeId, the one open notice that fits is matched by the server", async () => {
    const res = await fromLine("line");
    expect(res).toMatchObject({ noticeId: "n-bob", noticeMatched: true });
    expect(notice("n-bob").status).toBe("matched");
  });

  it("with no noticeId and nothing that fits (another amount), no notice is touched", async () => {
    const res = await fromLine("line2");
    expect(res).toMatchObject({ noticeId: null, noticeMatched: false });
    expect(notice("n-bob").status).toBe("open");
  });

  it("refuses a second record of the same line, and the notice stays with the first", async () => {
    const first = await fromLine("line", { noticeId: "n-bob" });
    expect(await refusal(fromLine("line", { noticeId: "n-bob" }))).toMatchObject({ status: 409 });
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(notice("n-bob").transaction).toBe(first.transactionId);
  });

  it("allocates a split across two funds to the cent", async () => {
    const res = await fromLine("line", { noticeId: "n-bob" });
    const allocs = state.db.payment_allocations!.filter((a) => a.transaction === res.transactionId);
    const byFund = (f: string) => allocs.filter((a) => a.fund === f && a.kind === "payment").reduce((s, a) => s + Math.round(Number(a.amount) * 100), 0);
    expect(byFund("f-op")).toBe(25_010);
    expect(byFund("f-res")).toBe(10_023);
    // What is left is the household's credit: every cent of the line is somewhere.
    const all = allocs.filter((a) => a.kind === "payment" || a.kind === "credit").reduce((s, a) => s + Math.round(Number(a.amount) * 100), 0);
    expect(all).toBe(35_033);
  });

  it("refuses another household's notice with a 400 before anything is booked", async () => {
    expect(await refusal(fromLine("line", { noticeId: "n-olga" }))).toEqual({ status: 400, reason: "notice_other_member" });
    expect(state.db.payment_transactions).toHaveLength(0);
    expect(state.db.payment_deposits).toHaveLength(0);
    expect(notice("n-olga").status).toBe("open");
  });

  it("a notice already settled does not undo the payment", async () => {
    const res = await fromLine("line", { noticeId: "n-done" });
    expect(res).toMatchObject({ recordedPayment: true, noticeId: "n-done", noticeMatched: false, matched: true });
    expect(state.db.payment_transactions).toHaveLength(1);
    expect(notice("n-done").status).toBe("dismissed");
  });

  it("names no notice field with the flag off", async () => {
    vi.stubEnv("PAYMENT_OPTIONS", "0");
    const res = await fromLine("line", { noticeId: "n-bob" });
    expect(res).toMatchObject({ noticeMatched: false });
    expect(notice("n-bob").status).toBe("open");
  });
});

describe("payments/record with a notice", () => {
  const body = (over: Record<string, unknown> = {}) => ({
    orgId: ORG, clientKey: crypto.randomUUID(), memberId: ID.memberBob, amount: 350.33, method: "zelle", receivedOn: "2026-12-19", ...over,
  });

  it("matches the picked notice after booking", async () => {
    const res = await record(ev({ body: body({ noticeId: "n-bob" }) }));
    expect(res).toMatchObject({ noticeId: "n-bob", noticeMatched: true });
    expect(notice("n-bob")).toMatchObject({ status: "matched", transaction: res.transactionId });
  });

  it("refuses another household's notice with a 400 and books nothing", async () => {
    expect(await refusal(record(ev({ body: body({ noticeId: "n-olga" }) })))).toEqual({ status: 400, reason: "notice_other_member" });
    expect(state.db.payment_transactions).toHaveLength(0);
  });

  it("a replay of the key books nothing more and keeps the notice matched", async () => {
    const key = crypto.randomUUID();
    const first = await record(ev({ body: body({ clientKey: key, noticeId: "n-bob" }) }));
    const again = await record(ev({ body: body({ clientKey: key, noticeId: "n-bob" }) }));
    expect(again).toMatchObject({ replayed: true, transactionId: first.transactionId, noticeMatched: true });
    expect(state.db.payment_transactions).toHaveLength(1);
  });
});
