/**
 * Possible duplicates and holds (core/shared/quickbooks/holds.ts;
 * docs/spec-quickbooks-push.md §3.6).
 */
import { describe, expect, it } from "vitest";
import {
  classifyAll,
  classifyIncoming,
  DECISIONS_FOR,
  incomingOf,
  incomingVerdict,
  markerOf,
  settleHold,
  type ClassifyCtx,
  type Incoming,
} from "#core/shared/quickbooks/holds";
import type { HoldLite, OutboxLite } from "#core/shared/quickbooks/push";

const ctx = (over: Partial<ClassifyCtx> = {}): ClassifyCtx => ({
  realm: "9130",
  mode: "app_leads",
  offlineRecorder: "app",
  intuitPayOn: false,
  written: [],
  ours: [{ transactionId: "t1", customerId: "58", cents: 35000, day: "2027-02-10" }],
  holds: [],
  ...over,
});
const pay = (over: Partial<Incoming> = {}): Incoming => ({
  entity: "Payment",
  id: "250",
  customerId: "58",
  cents: 35000,
  day: "2027-02-10",
  note: null,
  voided: false,
  deleted: false,
  intuitPayment: false,
  ...over,
});

describe("possible duplicates", () => {
  it("3 days either way are held, 4 are not", () => {
    for (const day of ["2027-02-07", "2027-02-13", "2027-02-10"]) {
      expect(incomingVerdict(pay({ day }), ctx())).toMatchObject({ verdict: "possible_duplicate", transactionId: "t1", holdKey: "9130:Payment:250" });
    }
    for (const day of ["2027-02-06", "2027-02-14"]) expect(classifyIncoming(pay({ day }), ctx())).toBe("recorded_in_quickbooks");
  });

  it("across a month end", () => {
    const c = ctx({ ours: [{ transactionId: "t1", customerId: "58", cents: 100, day: "2027-03-01" }] });
    expect(classifyIncoming(pay({ cents: 100, day: "2027-02-26" }), c)).toBe("possible_duplicate");
    expect(classifyIncoming(pay({ cents: 100, day: "2027-02-25" }), c)).toBe("recorded_in_quickbooks");
  });

  it("another customer or other cents are not", () => {
    expect(classifyIncoming(pay({ customerId: "59" }), ctx())).toBe("recorded_in_quickbooks");
    expect(classifyIncoming(pay({ cents: 35001 }), ctx())).toBe("recorded_in_quickbooks");
  });

  it("two candidates, one claim", () => {
    const c = ctx();
    const [a, b] = classifyAll([pay({ id: "250" }), pay({ id: "251", day: "2027-02-11" })], c);
    expect(a).toMatchObject({ verdict: "possible_duplicate", transactionId: "t1" });
    expect(b!.verdict).toBe("recorded_in_quickbooks");
    // A hold already open on ours claims it too.
    const held: HoldLite = { reason: "possible_duplicate", status: "open", qboEntity: "Payment", qboId: "250", transactionId: "t1" };
    expect(classifyIncoming(pay({ id: "252" }), ctx({ holds: [held] }))).toBe("recorded_in_quickbooks");
    // Of two payments of ours, the nearer day is named.
    const two = ctx({ ours: [{ transactionId: "t1", customerId: "58", cents: 35000, day: "2027-02-08" }, { transactionId: "t2", customerId: "58", cents: 35000, day: "2027-02-11" }] });
    expect(incomingVerdict(pay(), two).transactionId).toBe("t2");
  });

  it("an open hold keeps its reason on the next read", () => {
    const held: HoldLite = { reason: "possible_duplicate", status: "open", qboEntity: "Payment", qboId: "250", transactionId: "t1" };
    expect(incomingVerdict(pay(), ctx({ holds: [held] }))).toMatchObject({ verdict: "possible_duplicate", transactionId: "t1" });
  });
});

describe("ours", () => {
  const written = [{ qboEntity: "Payment", qboId: "250", sourceId: "t1", customerId: "58", cents: 35000, day: "2027-02-10" }];

  it("its id is one we wrote: ours, skipped by the mirror", () => {
    expect(incomingVerdict(pay(), ctx({ written }))).toMatchObject({ verdict: "ours", sourceId: "t1" });
  });

  it("the marker adopts it (the answer was lost)", () => {
    expect(markerOf("HOA Connect hc:t1. Unapplied, for X")).toBe("t1");
    expect(markerOf("paid by check")).toBeNull();
    expect(incomingVerdict(pay({ id: "999", note: "HOA Connect hc:t7" }), ctx())).toMatchObject({ verdict: "ours", sourceId: "t7" });
  });

  it("amount, customer or day changed in QuickBooks: changed_in_quickbooks; voided or deleted: deleted_in_quickbooks", () => {
    const c = ctx({ written });
    expect(classifyIncoming(pay({ cents: 30000 }), c)).toBe("changed_in_quickbooks");
    expect(classifyIncoming(pay({ customerId: "59" }), c)).toBe("changed_in_quickbooks");
    expect(classifyIncoming(pay({ day: "2027-02-11" }), c)).toBe("changed_in_quickbooks");
    expect(classifyIncoming(pay({ cents: 0, voided: true }), c)).toBe("deleted_in_quickbooks");
    expect(classifyIncoming(pay({ deleted: true }), c)).toBe("deleted_in_quickbooks");
  });

  it("an invoice of ours, by id or marker", () => {
    const w = [{ qboEntity: "Invoice", qboId: "171", sourceId: "c1", cents: 35000, day: "2027-02-01" }];
    const inv = pay({ entity: "Invoice", id: "171", day: "2027-02-01" });
    expect(classifyIncoming(inv, ctx({ written: w }))).toBe("ours");
    expect(classifyIncoming({ ...inv, cents: 1 }, ctx({ written: w }))).toBe("changed_in_quickbooks");
  });
});

describe("theirs", () => {
  it("paid through a QuickBooks invoice link in C with that method on: copied", () => {
    const c = ctx({ mode: "quickbooks_leads", intuitPayOn: true, ours: [] });
    expect(classifyIncoming(pay({ intuitPayment: true }), c)).toBe("copy");
    expect(classifyIncoming(pay({ intuitPayment: true }), { ...c, intuitPayOn: false })).toBe("recorded_in_quickbooks");
    expect(classifyIncoming(pay({ intuitPayment: true }), { ...c, mode: "app_leads" })).toBe("recorded_in_quickbooks");
  });

  it("the bookkeeper records: copied; HOA Connect records: held", () => {
    expect(classifyIncoming(pay(), ctx({ ours: [], offlineRecorder: "bookkeeper" }))).toBe("copy");
    expect(classifyIncoming(pay(), ctx({ ours: [] }))).toBe("recorded_in_quickbooks");
  });

  it("invoices and credit memos: copied in C, held in B", () => {
    for (const entity of ["Invoice", "CreditMemo"] as const) {
      expect(classifyIncoming(pay({ entity }), ctx({ mode: "quickbooks_leads" }))).toBe("copy");
      expect(classifyIncoming(pay({ entity }), ctx())).toBe("billed_in_quickbooks");
    }
  });

  it("normalizes Intuit's objects", () => {
    expect(incomingOf("Payment", { Id: "250", CustomerRef: { value: "58" }, TotalAmt: 350, TxnDate: "2027-02-10", TxnSource: "IntuitPayment", PrivateNote: "x" })).toEqual(
      pay({ note: "x", intuitPayment: true }),
    );
    expect(incomingOf("Invoice", { Id: "9", status: "Deleted" } as never).deleted).toBe(true);
  });
});

describe("each decision", () => {
  const dup: HoldLite = { id: "h1", reason: "possible_duplicate", status: "open", qboEntity: "Payment", qboId: "250", transactionId: "t1" };
  const row = (status: OutboxLite["status"]): OutboxLite => ({ kind: "payment", sourceCollection: "payment_transactions", sourceId: "t1", dedupeKey: "pay:t1", status, payloadHash: "h" });

  it("what is offered for what", () => {
    expect(DECISIONS_FOR).toEqual({
      possible_duplicate: ["same", "separate"],
      recorded_in_quickbooks: ["separate", "ignore"],
      billed_in_quickbooks: ["ignore"],
      changed_in_quickbooks: ["restore"],
      deleted_in_quickbooks: ["restore"],
    });
    expect(settleHold(dup, "ignore", { outbox: [] })).toEqual({ ok: false, error: "not_offered" });
    expect(settleHold({ ...dup, status: "settled" }, "same", { outbox: [] })).toEqual({ ok: false, error: "already_settled" });
  });

  it("same, ours unwritten: it takes that QuickBooks id, its outbox row becomes not_needed", () => {
    for (const outbox of [[], [row("waiting")], [row("needs_person")]]) {
      expect(settleHold(dup, "same", { outbox })).toEqual({
        ok: true,
        hold: { status: "settled", decision: "same" },
        outbox: { dedupeKey: "pay:t1", status: "not_needed", qboId: "250" },
        copy: false,
        restore: false,
      });
    }
  });

  it("same, ours already written: nothing changes; the person deletes theirs, and the hold closes when the copy sees it gone", () => {
    const r = settleHold(dup, "same", { outbox: [row("sent")] });
    expect(r).toEqual({ ok: true, hold: { status: "open", decision: "same" }, copy: false, restore: false, deleteInQuickbooks: "250" });
    const open: HoldLite = { ...dup, decision: "same" };
    expect(incomingVerdict(pay({ deleted: true }), ctx({ holds: [open] }))).toMatchObject({ close: true });
    expect(incomingVerdict(pay(), ctx({ holds: [open] })).verdict).toBe("possible_duplicate");
  });

  it("separate: copied like any other, on every later read", () => {
    expect(settleHold(dup, "separate", { outbox: [] })).toMatchObject({ ok: true, copy: true, hold: { status: "settled" } });
    const settled: HoldLite = { ...dup, status: "settled", decision: "separate" };
    expect(classifyIncoming(pay(), ctx({ holds: [settled] }))).toBe("copy");
  });

  it("ignore: never copied, never asked again", () => {
    const rec: HoldLite = { reason: "recorded_in_quickbooks", status: "open", qboEntity: "Payment", qboId: "260" };
    expect(settleHold(rec, "ignore", { outbox: [] })).toMatchObject({ ok: true, copy: false, hold: { status: "settled", decision: "ignore" } });
    expect(classifyIncoming(pay({ id: "260" }), ctx({ holds: [{ ...rec, status: "settled", decision: "ignore" }] }))).toBe("ignored");
  });

  it("restore: ours is written again; a changed payment is not restored", () => {
    const del: HoldLite = { reason: "deleted_in_quickbooks", status: "open", qboEntity: "Payment", qboId: "250", transactionId: "t1" };
    expect(settleHold(del, "restore", { outbox: [] })).toMatchObject({ ok: true, restore: true });
    expect(settleHold({ ...del, reason: "changed_in_quickbooks" }, "restore", { outbox: [] })).toEqual({ ok: false, error: "not_offered" });
    expect(settleHold({ ...del, reason: "changed_in_quickbooks", qboEntity: "Invoice", transactionId: null, chargeId: "c1" }, "restore", { outbox: [] })).toMatchObject({ ok: true, restore: true });
    // Restored after deletion: the old object stays gone, and is not raised again.
    expect(classifyIncoming(pay({ deleted: true }), ctx({ holds: [{ ...del, status: "settled", decision: "restore" }] }))).toBe("ours");
  });
});
