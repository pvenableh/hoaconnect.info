/**
 * The blocking findings of the review of claude/funds-ar-b51a1f
 * (docs/review-funds-ar-b51a1f.md on main), each reproduced against a
 * stateful in-memory Directus with the live unique keys:
 *
 * 1. A refund of a payment with no allocation rows reopens its charges.
 * 3. A refund resent after a partial failure moves a charge once, even when
 *    part of it was paid outside allocations.
 * 4. Two payments racing on one charge leave it allocated to its amount; the
 *    excess is the member's credit.
 * 5. Two reversals planned from the same rows: the second is refused.
 * Backfill: rows for payments booked before allocations, once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDirectus } from "./support/memory-directus";
import { cents } from "#core/shared/money/charge-corrections";
import { ALLOCATED_STAMP, excessShare, settleCharge } from "#core/shared/funds/settle";
import { chargeIdsOf, planBackfill, refundedCentsOf } from "#core/shared/funds/backfill";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const { allocateTransaction, backfillTransaction, completeBooking, reverseTransaction, ReversalConflictError } = await import(
  "#core/server/utils/allocations"
);

const ORG = "org-1";
const OP = "fund-op";
const M = "member-1";

let db: MemoryDirectus;
const charge = (id: string) => db.one("payment_requests", id)!;
const rowsOn = (id: string) => db.all("payment_allocations", { payment_request: { _eq: id } });
const sumOn = (id: string) => rowsOn(id).reduce((s, r) => s + cents(r.amount), 0);
const sumOf = (tx: string) => db.all("payment_allocations", { transaction: { _eq: tx } }).reduce((s, r) => s + cents(r.amount), 0);

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = new MemoryDirectus({ payment_allocations: ["dedupe_key"], payment_transactions: ["stripe_payment_intent_id"] });
  db.seed("hoa_organizations", [{ id: ORG, allocation_order: "due_date_then_type" }]);
  db.seed("finance_funds", [{ id: OP, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const seedCharge = (id: string, amount: number, paid = 0, due = "2026-10-01") =>
  db.seed("payment_requests", [
    { id, organization: ORG, member: M, status: paid >= amount ? "paid" : "active", amount, amount_paid: paid, amount_remaining: amount - paid, due_date: due, paid_at: paid >= amount ? "2026-10-02T00:00:00Z" : null, request_type: "monthly_dues" },
  ]);

/** A payment booked before allocations: the charge already shows it paid, no rows. */
const seedLegacyTx = (id: string, amount: number, over: Record<string, unknown> = {}) =>
  db.seed("payment_transactions", [
    { id, organization: ORG, member: M, amount, status: "succeeded", stripe_payment_intent_id: `pi_${id}`, stripe_charge_id: `ch_${id}`, date_created: "2026-10-05T10:00:00Z", ...over },
  ]);

describe("finding 1: a refund of a payment with no allocation rows", () => {
  it("backfills the payment's rows, then reopens the charge it paid", async () => {
    seedCharge("c1", 300, 300);
    seedLegacyTx("tx-old", 300, { payment_request: "c1" });

    const out = await reverseTransaction(db, { orgId: ORG, transactionId: "tx-old", memberId: M, date: "2026-12-05", refundCents: 30000, refundRef: "ch_tx-old:30000", refundedToDateCents: 30000 });

    expect(out.lines).toEqual([{ kind: "refund", chargeId: "c1", fundId: OP, amountCents: -30000 }]);
    expect(charge("c1")).toMatchObject({ amount_paid: 0, amount_remaining: 300, paid_at: null });
    expect(charge("c1").status).not.toBe("paid");
    expect(sumOf("tx-old")).toBe(0);
  });

  it("a partial refund reopens only its part, and the charge keeps the rest", async () => {
    seedCharge("c1", 300, 300);
    seedLegacyTx("tx-old", 300, { payment_request: "c1" });
    await reverseTransaction(db, { orgId: ORG, transactionId: "tx-old", memberId: M, date: "2026-12-05", refundCents: 10000, refundRef: "ch_tx-old:10000", refundedToDateCents: 10000 });
    expect(charge("c1")).toMatchObject({ amount_paid: 200, amount_remaining: 100 });
  });
});

describe("finding 3: a refund resent after its rows were written", () => {
  it("moves a charge paid partly outside allocations once", async () => {
    // $200 charge: $100 paid by a payment with no rows, $100 online with rows.
    seedCharge("c1", 200, 100);
    db.seed("payment_transactions", [{ id: "tx-new", organization: ORG, member: M, amount: 100, status: "succeeded", stripe_payment_intent_id: "pi_new" }]);
    await allocateTransaction(db, { orgId: ORG, transactionId: "tx-new", memberId: M, date: "2026-11-01", amountCents: 10000, chargeIds: ["c1"] });
    expect(charge("c1")).toMatchObject({ amount_paid: 200, status: "paid" });

    // Stripe refunds the online $100. The first delivery writes the refund
    // rows, then fails before the charge moves; Stripe resends.
    const refund = { orgId: ORG, transactionId: "tx-new", memberId: M, date: "2026-12-05", refundCents: 10000, refundRef: "ch_new:10000", refundedToDateCents: 10000 };
    const real = db.request.bind(db);
    let failed = false;
    db.request = async (op: any) => {
      if (!failed && op.op === "updateItem" && op.collection === "payment_requests") {
        failed = true;
        throw new Error("Directus hiccup");
      }
      return real(op);
    };
    await expect(reverseTransaction(db, refund)).rejects.toThrow("Directus hiccup");
    expect(charge("c1")).toMatchObject({ amount_paid: 200 });

    await reverseTransaction(db, refund);
    await reverseTransaction(db, refund);
    expect(charge("c1")).toMatchObject({ amount_paid: 100, amount_remaining: 100 });
    expect(db.all("payment_allocations", { kind: { _eq: "refund" } })).toHaveLength(1);
  });

  it("a charge that already moved before the failure is not moved again", async () => {
    seedCharge("c1", 200, 100);
    db.seed("payment_transactions", [{ id: "tx-new", organization: ORG, member: M, amount: 100, status: "succeeded", stripe_payment_intent_id: "pi_new" }]);
    await allocateTransaction(db, { orgId: ORG, transactionId: "tx-new", memberId: M, date: "2026-11-01", amountCents: 10000, chargeIds: ["c1"] });
    const refund = { orgId: ORG, transactionId: "tx-new", memberId: M, date: "2026-12-05", refundCents: 10000, refundRef: "ch_new:10000", refundedToDateCents: 10000 };
    await reverseTransaction(db, refund);
    expect(charge("c1")).toMatchObject({ amount_paid: 100 });
    // The caller failed after this (writing the net); Stripe resends.
    await reverseTransaction(db, refund);
    expect(charge("c1")).toMatchObject({ amount_paid: 100, amount_remaining: 100 });
  });
});

describe("finding 4: two payments racing on one charge", () => {
  it("both read the charge open; the charge ends allocated to its amount and the excess is credit", async () => {
    seedCharge("c1", 100);
    db.seed("payment_transactions", [
      { id: "tx-a", organization: ORG, member: M, amount: 100, status: "succeeded", stripe_payment_intent_id: "pi_a" },
      { id: "tx-b", organization: ORG, member: M, amount: 100, status: "succeeded", stripe_payment_intent_id: "offline_b" },
    ]);
    // Hold both bookings after their first read of the charge, so each splits
    // against amount_paid 0.
    const real = db.request.bind(db);
    let gate!: () => void;
    const both = new Promise<void>((r) => (gate = r));
    let readers = 0;
    db.request = async (op: any) => {
      const out = await real(op);
      if (op.op === "readItems" && op.collection === "payment_requests" && ++readers <= 2) {
        if (readers === 2) gate();
        await both;
      }
      return out;
    };
    const input = (id: string) => ({ orgId: ORG, transactionId: id, memberId: M, date: "2026-12-05", amountCents: 10000, chargeIds: ["c1"] });
    const [a, b] = await Promise.all([allocateTransaction(db, input("tx-a")), allocateTransaction(db, input("tx-b"))]);

    expect(sumOn("c1")).toBe(10000);
    expect(charge("c1")).toMatchObject({ amount_paid: 100, amount_remaining: 0, status: "paid" });
    expect(charge("c1").metadata).toMatchObject({ [ALLOCATED_STAMP]: 10000 });
    // Each payment's rows still sum to the payment; one of them now holds credit.
    expect(sumOf("tx-a")).toBe(10000);
    expect(sumOf("tx-b")).toBe(10000);
    expect(a.creditCents + b.creditCents).toBe(10000);
    const credit = db.all("payment_allocations", { kind: { _eq: "credit" } });
    expect(credit).toEqual([expect.objectContaining({ fund: OP, amount: 100, payment_request: null })]);
  });

  it("settles from the absolute sum: a stale amount_paid does not add a second time", () => {
    const c = { status: "active", amount: 100, amount_paid: 100, amount_remaining: 0, due_date: "2026-10-01", metadata: { [ALLOCATED_STAMP]: 10000 } };
    // Another writer already settled to 100 from the same 100 of allocations.
    expect(settleCharge(c, 10000, 10000, "2026-12-05T00:00:00Z")).toMatchObject({ paidCents: 10000, excessCents: 0 });
    // An unstamped charge keeps money no allocation carries.
    expect(settleCharge({ ...c, amount: 300, amount_paid: 100, metadata: null }, 10000, 10000, "2026-12-05T00:00:00Z")).toMatchObject({ gapCents: 10000, paidCents: 20000 });
  });

  it("only the money that arrived last gives the excess up", () => {
    const rows = [
      { id: "r1", amount: 100, date_created: "2026-12-05T10:00:00Z" },
      { id: "r2", amount: 100, date_created: "2026-12-05T10:00:01Z" },
    ];
    expect(excessShare(rows, 10000, (r) => r.id === "r2")).toBe(10000);
    expect(excessShare(rows, 10000, (r) => r.id === "r1")).toBe(0);
  });
});

describe("finding 5: two reversals of one payment planned from the same rows", () => {
  it("the second is refused by the unique key; the payment is taken back once", async () => {
    seedCharge("c1", 500);
    db.seed("payment_transactions", [{ id: "tx-1", organization: ORG, member: M, amount: 500, status: "succeeded", stripe_payment_intent_id: "offline_1" }]);
    await allocateTransaction(db, { orgId: ORG, transactionId: "tx-1", memberId: M, date: "2026-11-01", amountCents: 50000, chargeIds: ["c1"] });
    const rows = db.all("payment_allocations").map((r) => ({ ...r }));
    // Two admins, two tabs: different client keys, the same rows read.
    const rev = (key: string) =>
      reverseTransaction(db, { orgId: ORG, transactionId: "tx-1", memberId: M, date: "2026-12-05", refundCents: 50000, refundRef: `offline:tx-1:${key}`, dedupeRef: "offline:tx-1:n0", rows });
    const results = await Promise.allSettled([rev("aaa"), rev("bbb")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(ReversalConflictError);
    expect(sumOf("tx-1")).toBe(0);
    expect(charge("c1")).toMatchObject({ amount_paid: 0, amount_remaining: 500 });
  });
});

describe("backfill: allocations for payments booked before them", () => {
  it("reads the charges a transaction names from payment_request and metadata.charge_ids", () => {
    expect(chargeIdsOf({ payment_request: "a", metadata: { charge_ids: "a,b, c" } })).toEqual(["a", "b", "c"]);
    expect(chargeIdsOf({ payment_request: null, metadata: JSON.stringify({ charge_ids: ["x"] }) })).toEqual(["x"]);
    expect(refundedCentsOf({ amount: 300, net_amount: 250, status: "succeeded" })).toBe(5000);
    expect(refundedCentsOf({ amount: 300, net_amount: null, status: "refunded" })).toBe(30000);
  });

  it("splits in apply order up to what each charge shows paid; the rest is credit", () => {
    const plan = planBackfill({
      tx: { id: "t", amount: 450, status: "succeeded" },
      charges: [
        { id: "late", fundId: null, remainingCents: 30000, dueDate: "2026-11-01" },
        { id: "early", fundId: "res", remainingCents: 10000, dueDate: "2026-10-01" },
      ],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(plan.lines).toEqual([
      { kind: "payment", chargeId: "early", fundId: "res", amountCents: 10000 },
      { kind: "payment", chargeId: "late", fundId: OP, amountCents: 30000 },
      { kind: "credit", chargeId: null, fundId: OP, amountCents: 5000 },
    ]);
    expect(plan.refundLines).toEqual([]);
  });

  it("writes rows once, never moves a charge, and a re-run writes nothing", async () => {
    seedCharge("c1", 300, 300);
    seedCharge("c2", 300, 100, "2026-11-01");
    seedLegacyTx("tx-old", 400, { payment_request: "c1", metadata: { charge_ids: "c1,c2" } });
    const before = JSON.stringify(db.all("payment_requests"));

    const first = await backfillTransaction(db, db.one("payment_transactions", "tx-old") as any);
    expect(first.written).toBe("written");
    expect(db.all("payment_allocations").map((r) => [r.kind, r.payment_request, r.amount, r.dedupe_key])).toEqual([
      ["payment", "c1", 300, "pay:tx-old:c1"],
      ["payment", "c2", 100, "pay:tx-old:c2"],
    ]);
    expect(JSON.stringify(db.all("payment_requests"))).toBe(before);

    const again = await backfillTransaction(db, db.one("payment_transactions", "tx-old") as any);
    expect(again.written).toBe("already");
    expect(db.all("payment_allocations")).toHaveLength(2);
  });

  it("a refunded payment gets its reversal too, keyed as the webhook keys it", async () => {
    // $300 paid, $100 refunded by the old unwind (the charge was reopened by $100).
    seedCharge("c1", 300, 200);
    seedLegacyTx("tx-old", 300, { payment_request: "c1", net_amount: 200 });
    await backfillTransaction(db, db.one("payment_transactions", "tx-old") as any);
    expect(db.all("payment_allocations").map((r) => [r.kind, r.payment_request, r.amount, r.refund_ref ?? null])).toEqual([
      ["payment", "c1", 200, null],
      ["credit", null, 100, null],
      ["refund", null, -100, "ch_tx-old:10000"],
    ]);
    expect(sumOf("tx-old")).toBe(20000);

    // A later full refund in Stripe ($300 to date) takes back only the $200 left.
    await reverseTransaction(db, { orgId: ORG, transactionId: "tx-old", memberId: M, date: "2026-12-05", refundCents: 20000, refundRef: "ch_tx-old:30000", refundedToDateCents: 30000 });
    expect(sumOf("tx-old")).toBe(0);
    expect(charge("c1")).toMatchObject({ amount_paid: 0, amount_remaining: 300 });
  });

  it("does not claim the same paid money twice across transactions of one run", async () => {
    seedCharge("c1", 300, 300);
    seedLegacyTx("tx-1", 200, { payment_request: "c1" });
    seedLegacyTx("tx-2", 200, { payment_request: "c1", stripe_payment_intent_id: "pi_2", stripe_charge_id: "ch_2" });
    // A dry run writes nothing, so it carries what earlier transactions claimed.
    const claimed = new Map<string, number>();
    const dry1 = await backfillTransaction(db, db.one("payment_transactions", "tx-1") as any, { claimed, dryRun: true });
    const dry2 = await backfillTransaction(db, db.one("payment_transactions", "tx-2") as any, { claimed, dryRun: true });
    expect([...dry1.lines, ...dry2.lines].filter((l) => l.chargeId).reduce((s, l) => s + l.amountCents, 0)).toBe(30000);
    expect(db.all("payment_allocations")).toHaveLength(0);

    await backfillTransaction(db, db.one("payment_transactions", "tx-1") as any);
    await backfillTransaction(db, db.one("payment_transactions", "tx-2") as any);
    expect(sumOn("c1")).toBe(30000);
    expect(db.all("payment_allocations", { transaction: { _eq: "tx-2" } }).map((r) => [r.kind, r.amount])).toEqual([
      ["payment", 100],
      ["credit", 100],
    ]);
  });
});

describe("completeBooking", () => {
  it("finishes a marked booking whose rows were never written: the charges move", async () => {
    seedCharge("c1", 300);
    db.seed("payment_transactions", [
      { id: "tx-1", organization: ORG, member: M, amount: 300, status: "succeeded", payment_request: "c1", metadata: { books_allocations: "1" }, stripe_payment_intent_id: "offline_x" },
    ]);
    const out = await completeBooking(db, { orgId: ORG, transactionId: "tx-1" });
    expect(out.mode).toBe("booked");
    expect(charge("c1")).toMatchObject({ amount_paid: 300, status: "paid" });
    expect((await completeBooking(db, { orgId: ORG, transactionId: "tx-1" })).mode).toBe("already");
  });

  it("backfills an unmarked one without moving its charges", async () => {
    seedCharge("c1", 300, 300);
    seedLegacyTx("tx-old", 300, { payment_request: "c1" });
    expect((await completeBooking(db, { orgId: ORG, transactionId: "tx-old" })).mode).toBe("backfilled");
    expect(charge("c1")).toMatchObject({ amount_paid: 300 });
    expect(sumOf("tx-old")).toBe(30000);
  });
});
