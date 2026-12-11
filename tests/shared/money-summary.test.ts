import { describe, it, expect } from "vitest";
import { activityOf, summariseMoney, monthBounds } from "#core/shared/money/summary";
import { localIsoDate } from "#core/shared/org-timezone";

const ok = { status: "succeeded", livemode: false };
let n = 0;
const alloc = (kind: string, amount: number | string, date: string, charge: string | null, tx: any = ok) => ({
  id: `a${++n}`, kind, amount, date, payment_request: charge, transaction: tx,
});
const charge = (id: string, due: string, amount: number, remaining = amount, extra: any = {}) => ({
  id, due_date: due, amount, amount_remaining: remaining, status: remaining === 0 ? "paid" : "pending", ...extra,
});
const base = { today: "2026-12-11", mode: "test" as const };

describe("summariseMoney", () => {
  it("counts partial payments as they were made, and rates against what was billed", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-12-01", 200, 125), charge("c2", "2026-12-01", 200, 200)],
      allocations: [alloc("payment", 50, "2026-12-03", "c1"), alloc("payment", 25, "2026-12-09", "c1")],
    });
    expect(r.collected.amount).toBe(75);
    expect(r.collected.ids).toHaveLength(2);
    expect(r.billed.amount).toBe(400);
    expect(r.rate.percent).toBe(19);
    expect(r.outstanding.amount).toBe(325);
    expect(r.outstanding.ids).toEqual(["c1", "c2"]);
  });

  it("counts credit applied to a charge, not the credit side or a credit line", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-12-01", 100, 40)],
      allocations: [
        alloc("credit_applied", 60, "2026-12-05", "c1"),
        alloc("credit_applied", -60, "2026-12-05", null),
        alloc("credit", 30, "2026-12-05", null),
      ],
    });
    expect(r.collected.amount).toBe(60);
    expect(r.collected.ids).toHaveLength(1);
  });

  it("takes a refund back out in the month it was made", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-11-01", 100, 30)],
      allocations: [alloc("payment", 100, "2026-12-02", "c1"), alloc("refund", -70, "2026-12-10", "c1", { status: "refunded", livemode: false })],
    });
    expect(r.collected.amount).toBe(30);
    // c1 is not due this month, so it is not in the rate.
    expect(r.rate.percent).toBeNull();
  });

  it("never counts a convenience fee: it is on the transaction, not an allocation", () => {
    // $100 dues + $3.20 fee paid; allocations hold the $100 only. A credit row equal to the fee is the old bug and stays out.
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-12-01", 100, 0)],
      allocations: [alloc("payment", 100, "2026-12-04", "c1"), alloc("credit", 3.2, "2026-12-04", null)],
    });
    expect(r.collected.amount).toBe(100);
    expect(r.rate.percent).toBe(100);
  });

  it("does not count a pending or failed payment as collected", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-12-01", 100)],
      allocations: [
        alloc("payment", 100, "2026-12-04", "c1", { status: "pending", livemode: false }),
        alloc("payment", 100, "2026-12-04", "c1", { status: "failed", livemode: false }),
      ],
    });
    expect(r.collected.amount).toBe(0);
    expect(r.rate.percent).toBe(0);
  });

  it("ignores a test-mode row in a live community, and a live row in a test one", () => {
    const rows = [alloc("payment", 80, "2026-12-04", "c1", { status: "succeeded", livemode: false }), alloc("payment", 20, "2026-12-04", "c1", { status: "succeeded", livemode: true })];
    const charges = [charge("c1", "2026-12-01", 100)];
    expect(summariseMoney({ ...base, mode: "live", charges, allocations: rows }).collected.amount).toBe(20);
    expect(summariseMoney({ ...base, mode: "test", charges, allocations: rows }).collected.amount).toBe(80);
    expect(summariseMoney({ ...base, mode: null, charges, allocations: rows }).collected.amount).toBe(100);
  });

  it("a row with no livemode (a cheque recorded by hand) counts in either mode", () => {
    const rows = [alloc("payment", 40, "2026-12-04", "c1", { status: "succeeded", livemode: null })];
    const charges = [charge("c1", "2026-12-01", 100)];
    expect(summariseMoney({ ...base, mode: "live", charges, allocations: rows }).collected.amount).toBe(40);
    expect(summariseMoney({ ...base, mode: "test", charges, allocations: rows }).collected.amount).toBe(40);
    expect(activityOf([{ id: "t", status: "succeeded", amount: "40.00", date_created: "2026-12-04T10:00:00Z", livemode: null }] as any, "live")).toHaveLength(1);
  });

  it("keeps month edges: the 1st and the last day are in, the days either side are out", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("a", "2026-11-30", 10), charge("b", "2026-12-01", 10), charge("c", "2026-12-31", 10), charge("d", "2027-01-01", 10), charge("x", "2026-12-15", 10, 10, { status: "canceled" })],
      allocations: [alloc("payment", 1, "2026-11-30", "a"), alloc("payment", 2, "2026-12-01", "b"), alloc("payment", 4, "2026-12-31", "c"), alloc("payment", 8, "2027-01-01", "d")],
    });
    expect(r.collected.amount).toBe(6);
    expect(r.billed.ids).toEqual(["b", "c"]);
    expect(r.billed.amount).toBe(20);
  });

  it("reads 'this month' on the community's clock, not UTC", () => {
    // 03:30 UTC on Jan 1 is still Dec 31 in New York and Los Angeles, already Jan 1 in Berlin.
    const now = new Date("2027-01-01T03:30:00Z");
    expect(monthBounds(localIsoDate("America/New_York", now)).key).toBe("2026-12");
    expect(monthBounds(localIsoDate("America/Los_Angeles", now)).key).toBe("2026-12");
    expect(monthBounds(localIsoDate("Europe/Berlin", now)).key).toBe("2027-01");
    expect(monthBounds("2028-02-10").end).toBe("2028-02-29");
  });

  it("groups outstanding by fund, a null fund reading as Operating, and skips paid and canceled", () => {
    const r = summariseMoney({
      ...base,
      funds: [{ id: "f-op", name: "Operating", kind: "operating" }, { id: "f-sa", name: "Roof", kind: "special_assessment" }],
      charges: [
        charge("c1", "2026-10-01", 100, 100),
        charge("c2", "2026-12-01", 50, 50, { fund: "f-sa" }),
        charge("c3", "2026-12-01", 70, 20, { fund: "f-op" }),
        charge("c4", "2026-12-01", 70, 0),
        charge("c5", "2026-12-01", 70, 70, { status: "canceled" }),
      ],
      allocations: [],
    });
    expect(r.outstanding.byFund).toEqual([
      { fundId: "f-op", name: "Operating", amount: 120, ids: ["c1", "c3"] },
      { fundId: "f-sa", name: "Roof", amount: 50, ids: ["c2"] },
    ]);
    expect(r.outstanding.amount).toBe(170);
  });

  it("adds in cents, so thirds do not drift", () => {
    const r = summariseMoney({
      ...base,
      charges: [charge("c1", "2026-12-01", 1, 0)],
      allocations: [alloc("payment", 0.1, "2026-12-02", "c1"), alloc("payment", 0.2, "2026-12-02", "c1")],
    });
    expect(r.collected.amount).toBe(0.3);
  });
});

describe("activityOf", () => {
  const tx = (id: string, status: string, date: string, extra: any = {}) => ({ id, status, amount: "10.00", date_created: date, livemode: false, ...extra });
  it("shows succeeded, pending and failed payments, newest first, and drops canceled and other-mode rows", () => {
    const rows = activityOf(
      [
        tx("t1", "succeeded", "2026-12-01T10:00:00Z", { member: { first_name: "Ann", last_name: "Lee" }, payment_request: { title: "December dues" } }),
        tx("t2", "pending", "2026-12-03T10:00:00Z"),
        tx("t3", "failed", "2026-12-02T10:00:00Z"),
        tx("t4", "canceled", "2026-12-04T10:00:00Z"),
        tx("t5", "succeeded", "2026-12-05T10:00:00Z", { livemode: true }),
        tx("t6", "refunded", "2026-11-30T10:00:00Z"),
      ],
      "test",
    );
    expect(rows.map((r) => [r.id, r.status])).toEqual([["t2", "pending"], ["t3", "failed"], ["t1", "succeeded"], ["t6", "succeeded"]]);
    expect(rows[2]).toMatchObject({ who: "Ann Lee", what: "December dues", amount: 10 });
  });
});
