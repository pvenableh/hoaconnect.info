/**
 * Replay keys for the funds money paths (core/shared/funds/dedupe.ts): every
 * legitimate row gets a distinct key, every replay of the same work the same
 * key, and a write refused as RECORD_NOT_UNIQUE reads as "already booked".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryDirectus } from "./support/memory-directus";
import {
  allocationDedupeKey,
  assessmentDedupeKey,
  creditAppliedDedupeKey,
  fundsDedupeKeysOn,
  isRecordNotUnique,
  paymentDedupeKey,
  refundDedupeKey,
} from "#core/shared/funds/dedupe";
import { allocatePayment, applyCredit, reverseAllocations, type AllocLine } from "#core/shared/funds/allocate";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const { allocateTransaction, allocationRows, reverseTransaction } = await import("#core/server/utils/allocations");

const ORG = "org-1";
const TX = "tx-1";
const OP = "fund-op";
const notUnique = () => Object.assign(new Error("unique"), { errors: [{ message: "unique", extensions: { code: "RECORD_NOT_UNIQUE" } }] });

afterEach(() => vi.unstubAllEnvs());

describe("key shapes", () => {
  const charge = (chargeId: string | null, fundId = OP): AllocLine => ({ kind: "payment", chargeId, fundId, amountCents: 100 });

  it("payment, refund, credit_applied and assessment keys", () => {
    expect(paymentDedupeKey(TX, charge("c1"))).toBe("pay:tx-1:c1");
    expect(paymentDedupeKey(TX, charge(null))).toBe("pay:tx-1:credit");
    expect(refundDedupeKey("ch_1:5000", charge("c1"))).toBe("refund:ch_1:5000:c1");
    expect(refundDedupeKey("ch_1:5000", charge(null))).toBe("refund:ch_1:5000:credit:fund-op");
    expect(creditAppliedDedupeKey(TX, 2500, charge("c2"))).toBe("credit_applied:tx-1:2500:c2");
    expect(creditAppliedDedupeKey(TX, 2500, charge(null))).toBe("credit_applied:tx-1:2500:credit");
    expect(assessmentDedupeKey("k", "m1", "u1", 2)).toBe("assessment:k:m1:u1:2");
    expect(assessmentDedupeKey("k", "m1", null, 1)).toBe("assessment:k:m1:none:1");
  });

  it("allocationDedupeKey picks the shape by the line's kind", () => {
    expect(allocationDedupeKey({ kind: "credit", chargeId: null, fundId: OP, amountCents: 5 }, { transactionId: TX })).toBe("pay:tx-1:credit");
    expect(allocationDedupeKey({ kind: "refund", chargeId: "c1", fundId: OP, amountCents: -5 }, { transactionId: TX, refundRef: "ch_1:500" })).toBe("refund:ch_1:500:c1");
    expect(allocationDedupeKey({ kind: "credit_applied", chargeId: "c1", fundId: OP, amountCents: 5 }, { transactionId: TX, heldCentsBefore: 900 })).toBe("credit_applied:tx-1:900:c1");
  });

  it("a payment's lines, a refund's lines and one credit application's lines each have distinct keys", () => {
    const charges = ["a", "b", "c"].map((id, i) => ({ id, fundId: i === 1 ? "fund-res" : null, remainingCents: 1000, dueDate: `2026-0${i + 1}-01` }));
    const pay = allocatePayment({ amountCents: 3500, charges, operatingFundId: OP }).lines;
    const payKeys = pay.map((l) => allocationDedupeKey(l, { transactionId: TX }));
    expect(new Set(payKeys).size).toBe(pay.length);

    const back = reverseAllocations(3500, pay);
    const backKeys = back.map((l) => allocationDedupeKey(l, { transactionId: TX, refundRef: "ch_1:3500" }));
    expect(new Set(backKeys).size).toBe(back.length);

    const applied = applyCredit(1500, charges, "due_date_then_type", OP);
    const appliedKeys = applied.map((l) => allocationDedupeKey(l, { transactionId: TX, heldCentsBefore: 1500 }));
    expect(new Set(appliedKeys).size).toBe(applied.length);
  });

  it("two refunds of one charge, and two applications of one transaction's credit, never share a key", () => {
    const line: AllocLine = { kind: "refund", chargeId: "c1", fundId: OP, amountCents: -100 };
    expect(refundDedupeKey("ch_1:1000", line)).not.toBe(refundDedupeKey("ch_1:2000", line));
    // Held credit only goes down, so the second application starts from less.
    const applied: AllocLine = { kind: "credit_applied", chargeId: "c1", fundId: OP, amountCents: 300 };
    expect(creditAppliedDedupeKey(TX, 1000, applied)).not.toBe(creditAppliedDedupeKey(TX, 700, applied));
  });
});

describe("flag and error", () => {
  it("is on unless FUNDS_DEDUPE_KEYS=0 (the schema is live, review finding 7)", () => {
    expect(fundsDedupeKeysOn({})).toBe(true);
    expect(fundsDedupeKeysOn({ FUNDS_DEDUPE_KEYS: "" })).toBe(true);
    expect(fundsDedupeKeysOn({ FUNDS_DEDUPE_KEYS: "1" })).toBe(true);
    expect(fundsDedupeKeysOn({ FUNDS_DEDUPE_KEYS: "0" })).toBe(false);
    expect(fundsDedupeKeysOn({ FUNDS_DEDUPE_KEYS: "off" })).toBe(false);
  });

  it("recognises Directus's RECORD_NOT_UNIQUE in either shape", () => {
    expect(isRecordNotUnique(notUnique())).toBe(true);
    expect(isRecordNotUnique({ code: "RECORD_NOT_UNIQUE" })).toBe(true);
    expect(isRecordNotUnique(new Error("directus down"))).toBe(false);
    expect(isRecordNotUnique(null)).toBe(false);
  });

  it("rows carry dedupe_key only when the flag is on", () => {
    const lines: AllocLine[] = [{ kind: "payment", chargeId: "c1", fundId: OP, amountCents: 100 }];
    const ctx = { orgId: ORG, transactionId: TX, memberId: "m1", date: "2026-12-01" };
    expect(allocationRows(lines, ctx)[0]).toMatchObject({ dedupe_key: "pay:tx-1:c1" });
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "0");
    expect(allocationRows(lines, ctx)[0]).not.toHaveProperty("dedupe_key");
  });
});

describe("RECORD_NOT_UNIQUE reads as a replay", () => {
  function store() {
    const db = new MemoryDirectus({ payment_allocations: ["dedupe_key"] });
    db.seed("finance_funds", [{ id: OP, organization: ORG, name: "Operating", kind: "operating", status: "active" }]);
    db.seed("payment_requests", [
      { id: "c1", organization: ORG, status: "active", amount: 100, amount_paid: 0, amount_remaining: 100, due_date: "2026-11-01", paid_at: null },
    ]);
    return db;
  }
  const input = { orgId: ORG, transactionId: TX, memberId: "m1", date: "2026-12-01", amountCents: 15000, chargeIds: ["c1"] };

  it("a second booking of one transaction writes no rows and moves no charge", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    const db = store();
    const first = await allocateTransaction(db, input);
    expect(first).toMatchObject({ replayed: false, creditCents: 5000, paidChargeIds: ["c1"] });
    // A delivery that read the charge before the first one moved it.
    db.one("payment_requests", "c1")!.amount_paid = 0;
    const again = await allocateTransaction(db, input);
    expect(again).toMatchObject({ replayed: true, creditCents: 5000, paidChargeIds: [] });
    expect(again.lines.map((l) => [l.kind, l.chargeId, l.amountCents])).toEqual(
      expect.arrayContaining([["payment", "c1", 10000], ["credit", null, 5000]]),
    );
    expect(db.all("payment_allocations")).toHaveLength(2);
    expect(db.ops.filter((o) => o.op === "updateItem" && o.collection === "payment_requests")).toHaveLength(1);
  });

  it("any other write error still throws", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    const db = store();
    const request = db.request.bind(db);
    db.request = async (op: any) => {
      if (op.op === "createItems" && op.collection === "payment_allocations") throw new Error("directus down");
      return request(op);
    };
    await expect(allocateTransaction(db, input)).rejects.toThrow("directus down");
  });

  it("a refund whose rows another delivery just wrote is reported as concurrent and reverses each charge once", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "1");
    const db = store();
    await allocateTransaction(db, { ...input, amountCents: 10000 });
    expect(db.one("payment_requests", "c1")).toMatchObject({ amount_paid: 100, status: "paid" });
    const refund = { orgId: ORG, transactionId: TX, memberId: "m1", date: "2026-12-02", refundCents: 4000, refundRef: "ch_1:4000", refundedToDateCents: 4000 };

    // Both deliveries read the allocations before either wrote: the second
    // finds no rows under its refund_ref, plans the same lines, and is refused.
    const reads = db.request.bind(db);
    let gate!: () => void;
    const bothRead = new Promise<void>((r) => (gate = r));
    let readers = 0;
    db.request = async (op: any) => {
      const out = await reads(op);
      if (op.op === "readItems" && op.collection === "payment_allocations" && op.query?.filter?.transaction && ++readers <= 2) {
        if (readers === 2) gate();
        await bothRead;
      }
      return out;
    };
    const [a, b] = await Promise.all([reverseTransaction(db, refund), reverseTransaction(db, refund)]);
    expect([a.concurrent, b.concurrent].sort()).toEqual([false, true]);
    expect(db.all("payment_allocations", { kind: { _eq: "refund" } })).toEqual([
      expect.objectContaining({ payment_request: "c1", amount: -40, refund_ref: "ch_1:4000", dedupe_key: "refund:ch_1:4000:c1" }),
    ]);
    expect(db.one("payment_requests", "c1")).toMatchObject({ amount_paid: 60, amount_remaining: 40 });
  });
});
