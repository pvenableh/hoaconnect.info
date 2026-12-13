/**
 * Interest on late assessments (docs/spec-payments-desk.md §19.3, §14 for
 * 4.9a): simple, Actual/365, rounded once per line; only on dues and
 * assessments; never within grace, while a bank payment clears, or on a
 * skipped month; to-the-day and monthly lines never overlap.
 */
import { describe, expect, it } from "vitest";
import { interestFor, interestPolicyOf, interestToPost, rateHistoryOf, type InterestAllocation, type InterestPolicy } from "#core/shared/billing/interest";
import type { ChargeLike } from "#core/shared/billing/engine";

const HISTORY = [{ from: "2026-01-01", rate: 18 }];
const policy = (over: Partial<InterestPolicy> = {}): InterestPolicy => ({ enabled: true, history: HISTORY, graceDays: 15, ...over });
const dues = (over: Partial<ChargeLike> = {}): ChargeLike => ({
  id: "c1",
  member: "m1",
  unit: "u1",
  request_type: "monthly_dues",
  status: "overdue",
  amount: 400,
  amount_remaining: 400,
  due_date: "2026-12-01",
  title: "Monthly dues — December 2026",
  ...over,
});
const base = (paid: Array<{ date: string; cents: number }> = []) => ({ chargeId: "c1", dueDate: "2026-12-01", amountCents: 40000, paid });

describe("interestFor", () => {
  it("is simple Actual/365 on one charge: $400 at 18% for Dec 2–31 is $5.92", () => {
    // 40000 × 18% × 30 / 365 = 591.78 cents.
    expect(interestFor(base(), "2026-12-01", "2026-12-31", HISTORY)).toBe(592);
  });

  it("drops the base on the day of a partial payment", () => {
    // 14 days on $400, then 16 days on $200: (14 × 40000 + 16 × 20000) × 18% / 365 = 433.97.
    expect(interestFor(base([{ date: "2026-12-16", cents: 20000 }]), "2026-12-01", "2026-12-31", HISTORY)).toBe(434);
  });

  it("takes a rate change mid-month in two segments, rounded once", () => {
    const history = [{ from: "2026-01-01", rate: 18 }, { from: "2026-12-16", rate: 10 }];
    // 40000 × (14 × 18% + 16 × 10%) / 365 = 451.51.
    expect(interestFor(base(), "2026-12-01", "2026-12-31", history)).toBe(452);
  });

  it("counts nothing before the first rate: turning interest on never reaches the past", () => {
    expect(interestFor(base(), "2026-12-01", "2026-12-31", [{ from: "2026-12-31", rate: 18 }])).toBe(Math.floor((40000 * 1800 + 1_825_000) / 3_650_000));
  });

  it("adds a refund back", () => {
    const paid = [{ date: "2026-12-05", cents: 40000 }, { date: "2026-12-10", cents: -40000 }];
    // Dec 2–4 and Dec 10–31 on $400: 25 days.
    expect(interestFor(base(paid), "2026-12-01", "2026-12-31", HISTORY)).toBe(Math.floor((25 * 40000 * 1800 + 1_825_000) / 3_650_000));
  });
});

describe("interestToPost", () => {
  it("posts last month's line on the first, keyed by the month, from the day after the due date", () => {
    const [d, ...rest] = interestToPost([dues()], [], policy(), "2027-01-01");
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ key: "interest:c1:2026-12", parent: "c1", member: "m1", unit: "u1", from: "2026-12-02", to: "2026-12-31", cents: 592, month: "2026-12" });
    expect(d!.title).toBe("Interest on Monthly dues — December 2026, Dec 2–31");
  });

  it("never posts again the days of a waived (canceled) line (4.6)", () => {
    // Dec 2–10 was posted to the day and then waived: the month line starts on the 11th.
    const waived = dues({ id: "i1", request_type: "interest", status: "canceled", source_id: "c1", period_start: "2026-12-02", period_end: "2026-12-10" } as any);
    const [d] = interestToPost([dues()], [], policy(), "2027-01-01", { waived: [waived] });
    expect(d).toMatchObject({ from: "2026-12-11", to: "2026-12-31" });
    // Passed among the charges, a canceled line alone still moves nothing (the readers pass it as waived).
    expect(interestToPost([dues(), waived], [], policy(), "2027-01-01")[0]).toMatchObject({ from: "2026-12-02" });
  });

  it("charges interest only on dues and assessments", () => {
    const types = ["interest", "late_fee", "collection_cost", "fine", "other"] as const;
    const charges = types.map((t, i) => dues({ id: `x${i}`, request_type: t }));
    expect(interestToPost(charges, [], policy(), "2027-01-01")).toEqual([]);
    expect(interestToPost([dues({ request_type: "assessment" })], [], policy(), "2027-01-01")).toHaveLength(1);
  });

  it("posts nothing for a charge paid in full within grace", () => {
    const paid: InterestAllocation[] = [{ charge: "c1", date: "2026-12-10", cents: 40000 }];
    expect(interestToPost([dues({ status: "paid", amount_remaining: 0 })], paid, policy(), "2027-01-01")).toEqual([]);
  });

  it("counts from the day after the due date once paid past grace, and stops the day it is paid", () => {
    const paid: InterestAllocation[] = [{ charge: "c1", date: "2026-12-20", cents: 40000 }];
    const [d] = interestToPost([dues({ status: "paid", amount_remaining: 0 })], paid, policy(), "2027-01-01");
    // Dec 2–19 on $400: 18 days.
    expect(d).toMatchObject({ from: "2026-12-02", to: "2026-12-20", cents: Math.floor((18 * 40000 * 1800 + 1_825_000) / 3_650_000) });
  });

  it("posts nothing while not yet late", () => {
    expect(interestToPost([dues({ due_date: "2026-12-20" })], [], policy(), "2027-01-01", { mode: "to_date" })).toEqual([]);
  });

  it("posts nothing while a bank payment clears", () => {
    expect(interestToPost([dues()], [], policy(), "2027-01-01", { onTheirWay: ["c1"] })).toEqual([]);
  });

  it("posts nothing with interest off, or a mirrored charge", () => {
    expect(interestToPost([dues()], [], policy({ enabled: false }), "2027-01-01")).toEqual([]);
    expect(interestToPost([dues({ source: "quickbooks" })], [], policy(), "2027-01-01")).toEqual([]);
  });

  it("brings a charge up to the day, then the month's line starts after it: never an overlap", () => {
    const [toDay] = interestToPost([dues()], [], policy(), "2026-12-20", { mode: "to_date" });
    expect(toDay).toMatchObject({ key: "interest:c1:to:2026-12-20", from: "2026-12-02", to: "2026-12-20" });
    const posted = dues({ id: "i1", request_type: "interest", source: "interest", source_id: "c1", status: "active", amount: toDay!.cents / 100, period_start: toDay!.from, period_end: toDay!.to });
    const [month, ...rest] = interestToPost([dues(), posted], [], policy(), "2027-01-01");
    expect(rest).toEqual([]);
    expect(month).toMatchObject({ key: "interest:c1:2026-12", from: "2026-12-21", to: "2026-12-31" });
    // The two together are the whole month, give or take one rounding.
    expect(Math.abs(toDay!.cents + month!.cents - 592)).toBeLessThanOrEqual(1);
    // A replay posts nothing more.
    const second = dues({ id: "i2", request_type: "interest", source: "interest", source_id: "c1", status: "active", period_start: month!.from, period_end: month!.to });
    expect(interestToPost([dues(), posted, second], [], policy(), "2027-01-01")).toEqual([]);
  });

  it("cuts lines at month ends, so the worker and a quote racing make the same keys", () => {
    const lines = interestToPost([dues()], [], policy(), "2027-02-10", { mode: "to_date" });
    expect(lines.map((l) => l.key)).toEqual(["interest:c1:2026-12", "interest:c1:2027-01", "interest:c1:to:2027-02-10"]);
    expect(interestToPost([dues()], [], policy(), "2027-02-10").map((l) => l.key)).toEqual(["interest:c1:2026-12", "interest:c1:2027-01"]);
  });

  it("skips a month the board skipped, for good", () => {
    const skipped = dues({ metadata: { fee_skips: [{ kind: "interest", period: "2026-12" }] } });
    expect(interestToPost([skipped], [], policy(), "2027-01-01")).toEqual([]);
    const [jan, ...rest] = interestToPost([skipped], [], policy(), "2027-02-01");
    expect(rest).toEqual([]);
    expect(jan).toMatchObject({ key: "interest:c1:2027-01", from: "2027-01-01", to: "2027-01-31" });
  });

  it("charges a brought-forward assessments part, never its fees part", () => {
    const parts = [
      dues({ id: "bf1", request_type: "balance_forward", metadata: { part: "assessments" } }),
      dues({ id: "bf2", request_type: "balance_forward", metadata: { part: "fees" } }),
    ];
    expect(interestToPost(parts, [], policy(), "2027-01-01").map((d) => d.parent)).toEqual(["bf1"]);
  });
});

describe("the community's rates", () => {
  it("reads the history oldest first, capped at 18%", () => {
    expect(rateHistoryOf(JSON.stringify([{ from: "2027-01-01", rate: 10 }, { from: "2026-12-01", rate: 25 }, { nope: 1 }]))).toEqual([
      { from: "2026-12-01", rate: 18 },
      { from: "2027-01-01", rate: 10 },
    ]);
  });

  it("uses the late-fee grace", () => {
    expect(interestPolicyOf({ interest_enabled: true, interest_rate_history: HISTORY, payment_grace_period_days: 10 })).toEqual({ enabled: true, history: HISTORY, graceDays: 10 });
  });
});
