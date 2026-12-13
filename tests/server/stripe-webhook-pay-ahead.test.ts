/**
 * Pay ahead through the Stripe webhook (docs/spec-payments-owner.md §2.9,
 * package 2.8), as replay fixtures: each event is delivered twice to a
 * stateful in-memory Directus.
 *
 * A 12-month bank payment of two dues schedules (Operating $250, Reserve
 * savings $50) with one $3.00 fee: nothing posts while it clears, 24 charges
 * post paid by fund when it succeeds, a failure while clearing leaves nothing,
 * a return after success leaves the charges unpaid, the next worker run makes
 * none of them again, autopay and late fees skip them, and the books check is
 * green over the rows.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { H3Event } from "h3";
import { stubStripeModeGlobals, testSecrets } from "./support/stripe-mode-globals";
import { MemoryDirectus } from "./support/memory-directus";
import { ID_MODES, LEDGER_UNIQUE, deliverChecked, stampEventId, type IdMode } from "./support/webhook-ids";
import { payAheadMetadata, planPayAhead, type AheadSchedule } from "#core/shared/billing/pay-ahead";
import { chargeIdsOf } from "#core/shared/billing/charge-detail";
import { chargesDueForPeriod, existingScheduleKeys, lateFeesToApply, planAutopay, scheduleLinks, type BillableLink } from "#core/shared/billing/engine";
import { chargesOnTheirWay } from "#core/shared/billing/pending-payments";
import { checkBooks } from "#core/shared/money/books-check";

const { constructEvent } = vi.hoisted(() => ({ constructEvent: vi.fn() }));

// Interest up to the day (4.9a) has its own tests; here interest is off.
vi.mock("#core/server/utils/interest-to-date", () => ({ interestToDate: async (_o: string, _m: string, chargeIds: string[]) => ({ chargeIds, posted: [] }) }));
vi.mock("stripe", () => {
  class StripeError extends Error {}
  function MockStripe(this: any) {
    this.webhooks = { constructEvent };
  }
  (MockStripe as any).errors = { StripeError };
  (MockStripe as any).webhooks = { constructEvent };
  return { default: MockStripe };
});
vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/stripe/webhook.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const NEIGHBOUR = "44444444-4444-4444-8444-444444444444";
const UNIT = "unit-12";
const OPS = "fund-operating";
const RES = "fund-reserve";
const PI = "pi_3QfixtureBank";

const schedules: AheadSchedule[] = [
  { id: "sch-ops", title: "Monthly dues", amount: 250, frequency: "monthly", cadence: "monthly", amount_source: "fixed", audience: { all: true }, generate_days_ahead: 14, start_date: "2026-01-01", end_date: null, last_generated_period: "2026-12", status: "active", fund: OPS },
  { id: "sch-res", title: "Reserve savings", amount: 50, frequency: "monthly", cadence: "monthly", amount_source: "fixed", audience: { all: true }, generate_days_ahead: 14, start_date: "2026-01-01", end_date: null, last_generated_period: "2026-12", status: "active", fund: RES },
];
const links: BillableLink[] = [
  { member: MEMBER, unit: UNIT, start_date: "2025-01-01", end_date: null, ownership_percentage: null, is_primary_unit: true, member_type: "owner" },
  { member: NEIGHBOUR, unit: "unit-14", start_date: "2025-01-01", end_date: null, ownership_percentage: null, is_primary_unit: true, member_type: "owner" },
];
const funds = [
  { id: OPS, organization: ORG, name: "Operating", kind: "operating", status: "active" },
  { id: RES, organization: ORG, name: "Reserve", kind: "reserve", status: "active" },
];
/** What the quote made on December 12: twelve months by fund. */
const months = planPayAhead({ orgId: ORG, memberId: MEMBER, today: "2026-12-12", months: 12, schedules, funds, links, charges: [] });
const SUBTOTAL = months.reduce((s, m) => s + m.cents, 0);
const FEE = 300;

const fixture = (name: string) => JSON.parse(readFileSync(resolve(__dirname, "fixtures/stripe", name), "utf8"));
/** A bank fixture for this payment: amount, and the intent's metadata as paymentintent.post.ts writes it. */
const event = (name: string) => {
  const ev = fixture(name);
  const obj = ev.data.object;
  obj.amount = SUBTOTAL + FEE;
  if ("amount_received" in obj) obj.amount_received = SUBTOTAL + FEE;
  if ("amount_captured" in obj) obj.amount_captured = SUBTOTAL + FEE;
  obj.description = "HOA dues: dues ahead for January–December 2027";
  obj.metadata = {
    organization_id: ORG,
    member_id: MEMBER,
    payment_request_id: "",
    charge_ids: "",
    subtotal_cents: String(SUBTOTAL),
    convenience_fee_cents: String(FEE),
    absorbed_fee_cents: "0",
    fee_payer: "owner",
    quote_version: "1",
    ...payAheadMetadata(12, months),
  };
  return JSON.stringify(ev);
};

let db: MemoryDirectus;
let rawBody: string;
/** How each delivery's event id is made (spec-pay-link §7.3); "new event id" unless a block says otherwise. */
let idMode: IdMode;
const deliver = async (name: string) => {
  rawBody = event(name);
  return deliverChecked(() => handler({} as H3Event), { ops: () => db.ops });
};
const deliverTwice = async (...names: string[]) => {
  for (const n of names) {
    expect(await deliver(n)).toEqual({ received: true });
    expect(await deliver(n)).toEqual(idMode === "same event id" ? { received: true, duplicate: true } : { received: true });
  }
};
/** Each replayed block runs with the same event id and with a new one. */
const eachIdMode = (title: string, body: () => void) =>
  describe.each(ID_MODES)(`${title} (%s)`, (mode) => {
    beforeEach(() => {
      idMode = mode;
    });
    body();
  });

const txns = () => db.all("payment_transactions");
const charges = () => db.all("payment_requests");
const ahead = () => charges().filter((c) => c.member === MEMBER && c.source === "schedule");
const allocs = () => db.all("payment_allocations");
const centsOf = (v: unknown) => Math.round(Number(v) * 100);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("PAYMENT_FEE_FIELDS", "1");
  db = new MemoryDirectus({
    payment_transactions: ["stripe_payment_intent_id"],
    payment_allocations: ["dedupe_key"],
    payment_requests: ["dedupe_key"],
    ...LEDGER_UNIQUE,
  });
  idMode = "new event id";
  db.seed("hoa_organizations", [{ id: ORG, name: "Oak Court", stripe_connect_account_id: "acct_1Qfixture", payments_test_mode: true, returned_payment_fee: 0 }]);
  db.seed("hoa_members", [{ id: MEMBER, organization: ORG, first_name: "Dana", last_name: "Reyes", email: "dana@example.com", user: "user-dana" }]);
  db.seed("finance_funds", funds);
  db.seed("payment_schedules", schedules.map((s) => ({ ...s, organization: ORG })));
  db.seed("payment_requests", []);

  constructEvent.mockImplementation((body: string) => JSON.parse(body));
  vi.stubGlobal("useRuntimeConfig", () => ({ stripeSecretKeyTest: "sk_test_x", stripeSecretKeyLive: "", public: {} }));
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("STRIPE_API_VERSION", "2024-11-20.acacia");
  vi.stubGlobal("getHeader", () => "t=1,v1=sig");
  vi.stubGlobal("readRawBody", async () => stampEventId(rawBody, idMode));
  vi.stubGlobal("getStripeWebhookSecrets", () => testSecrets("whsec_x"));
  stubStripeModeGlobals();
  vi.stubGlobal("getTypedDirectus", () => db);
  vi.stubGlobal("creditWallet", vi.fn());
  vi.stubGlobal("openAutoSupportRequest", vi.fn(async () => null));
  vi.stubGlobal("closeWaiversOfPaidCharge", vi.fn(async () => 0));
  vi.stubGlobal("notifyPaymentReceived", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentReturned", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentOnItsWay", vi.fn(async () => true));
  vi.stubGlobal("notifyPaymentDisputed", vi.fn(async () => true));
  vi.stubGlobal("writeAuditEntry", async (entry: any) => (await db.request({ op: "createItem", collection: "org_audit_log", data: entry })).id);
});
afterEach(() => vi.unstubAllEnvs());

describe("the quote's months", () => {
  it("are twelve months of two funds, $3,600.00", () => {
    expect(months).toHaveLength(24);
    expect(SUBTOTAL).toBe(360000);
  });
});

eachIdMode("a 12-month bank payment", () => {
  it("posts nothing while it clears; the months read on their way once the worker posts one", async () => {
    await deliverTwice("payment_intent.processing.bank.json");
    expect(txns()).toHaveLength(1);
    expect(txns()[0]).toMatchObject({ status: "pending", convenience_fee: 3 });
    expect(charges()).toEqual([]);
    expect(allocs()).toEqual([]);
    // The worker posts January while it clears: on its way, so no autopay and no late fee.
    const jan = { id: "jan-ops", member: MEMBER, unit: UNIT, source: "schedule", source_id: "sch-ops", period_start: "2027-01-01" };
    expect([...chargesOnTheirWay(txns(), [jan])]).toEqual(["jan-ops"]);
  });

  it("posts twelve months by fund, paid in full, at one $3.00 fee, on success (delivered twice)", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json");
    const tx = txns()[0]!;
    expect(txns()).toHaveLength(1);
    expect(tx).toMatchObject({ status: "succeeded", amount: 3603, convenience_fee: 3 });

    const made = ahead();
    expect(made).toHaveLength(24);
    expect(made.every((c) => c.status === "paid" && centsOf(c.amount_remaining) === 0 && c.request_type === "monthly_dues")).toBe(true);
    expect(made.every((c) => c.metadata?.paid_ahead === PI)).toBe(true);
    // The row names every month it paid, so the history, a charge's page and
    // receipts find this payment for each one (not a second, offline row).
    expect(chargeIdsOf(tx as never).sort()).toEqual(made.map((c) => String(c.id)).sort());
    expect(made.filter((c) => c.fund === OPS).map((c) => c.period_start).sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}-01`),
    );
    expect(made.filter((c) => c.fund === RES).reduce((s, c) => s + centsOf(c.amount), 0)).toBe(12 * 5000);
    expect(made.find((c) => c.period_start === "2027-01-01" && c.fund === OPS)).toMatchObject({
      title: "Monthly dues — January 2027",
      due_date: "2027-01-01",
      period_end: "2027-01-31",
      unit: UNIT,
      source_id: "sch-ops",
      dedupe_key: "dues:sch-ops:unit-12:2027-01",
    });

    // Every dollar of dues lands on a month; the fee is never allocated.
    const pay = allocs().filter((a) => a.kind === "payment");
    expect(pay).toHaveLength(24);
    expect(pay.reduce((s, a) => s + centsOf(a.amount), 0)).toBe(SUBTOTAL);
    expect(allocs().filter((a) => a.kind === "credit")).toEqual([]);
    expect(pay.filter((a) => a.fund === RES).reduce((s, a) => s + centsOf(a.amount), 0)).toBe(60000);
  });

  it("the next worker run makes none of them again", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json");
    const keys = existingScheduleKeys(charges(), () => false);
    for (const asOf of ["2026-12-20", "2027-06-20", "2027-12-20"]) {
      for (const s of schedules) {
        const drafts = chargesDueForPeriod({ ...s, amount: Number(s.amount) }, scheduleLinks(s, links), asOf, { existingKeys: keys });
        expect(drafts.filter((d) => d.member === MEMBER && d.period_start <= "2027-12-31" && d.period_start >= "2027-01-01")).toEqual([]);
      }
    }
  });

  it("autopay and late fees skip the paid months", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json");
    const rows = charges().map((c) => ({ ...c, amount: Number(c.amount), amount_remaining: Number(c.amount_remaining) }));
    const method = { id: "pm-row", member: MEMBER, is_autopay: true, status: "active" as const, type: "us_bank_account" as const, autopay_scope: "dues" as const, autopay_authorized_at: "2026-11-01T00:00:00Z" };
    for (const asOf of ["2027-01-01", "2027-06-01"]) expect(planAutopay(asOf, [method], rows).runs).toEqual([]);
    expect(lateFeesToApply(rows, { enabled: true, amount: 25, grace_days: 10 }, "2027-03-20")).toEqual([]);
  });

  it("the books check is green over the rows", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json");
    const result = checkBooks(
      {
        charges: charges() as any,
        transactions: txns() as any,
        allocations: allocs() as any,
        funds: db.all("finance_funds") as any,
        expenses: [],
        transfers: [],
      },
      { mode: "test", now: new Date("2026-12-20T12:00:00Z") },
    );
    expect(result.rules.filter((r) => !r.ok)).toEqual([]);
  });

  it("a month the worker posted while it cleared is paid, not made twice", async () => {
    await deliver("payment_intent.processing.bank.json");
    db.seed("payment_requests", [
      { id: "jan-ops", organization: ORG, member: MEMBER, unit: UNIT, request_type: "monthly_dues", status: "active", title: "Monthly dues — January 2027", amount: 250, amount_paid: 0, amount_remaining: 250, due_date: "2027-01-01", period_start: "2027-01-01", period_end: "2027-01-31", source: "schedule", source_id: "sch-ops", fund: OPS },
    ]);
    await deliverTwice("payment_intent.succeeded.bank.json");
    expect(ahead()).toHaveLength(24);
    expect(db.one("payment_requests", "jan-ops")).toMatchObject({ status: "paid", amount_paid: 250 });
    expect(chargeIdsOf(txns()[0] as never)).toContain("jan-ops");
    expect(allocs().filter((a) => a.kind === "credit")).toEqual([]);
  });
});

eachIdMode("a payment that does not go through leaves nothing", () => {
  it("abandoned (canceled intent): no charge, no allocation", async () => {
    const ev = JSON.parse(event("payment_intent.payment_failed.bank.json"));
    ev.type = "payment_intent.canceled";
    ev.data.object.status = "canceled";
    rawBody = JSON.stringify(ev);
    await handler({} as H3Event);
    expect(charges()).toEqual([]);
    expect(allocs()).toEqual([]);
  });

  it("failed while clearing: the pending row fails and no month was ever posted", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.payment_failed.bank.json");
    expect(txns()[0]).toMatchObject({ status: "failed" });
    expect(charges()).toEqual([]);
    expect(allocs()).toEqual([]);
  });

  it("returned by the bank after success: the months stay, unpaid, due on their days (D-96)", async () => {
    await deliverTwice("payment_intent.processing.bank.json", "payment_intent.succeeded.bank.json", "charge.failed.bank.json");
    expect(txns()[0]).toMatchObject({ status: "failed" });
    const made = ahead();
    expect(made).toHaveLength(24);
    expect(made.every((c) => centsOf(c.amount_paid) === 0 && centsOf(c.amount_remaining) === centsOf(c.amount) && c.status !== "paid")).toBe(true);
    const net = allocs().reduce((s, a) => s + centsOf(a.amount), 0);
    expect(net).toBe(0);
    // A success redelivered after the return posts nothing again.
    await deliver("payment_intent.succeeded.bank.json");
    expect(ahead()).toHaveLength(24);
  });
});
