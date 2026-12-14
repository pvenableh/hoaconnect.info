/**
 * A payment plan as the screens say it (docs/spec-payment-plans.md §1 rule 7,
 * §8): the schedule's sentence, the card's line, its bills apart from regular
 * dues, and where "Ask for a payment plan" shows. Unit 12: $1,236.40 in six.
 */
import { describe, it, expect } from "vitest";
import { allBills, billsOf, billChargeOf, payerBooks, type MyChargeRow, type MyChargesResponse } from "#core/shared/billing/bills";
import { planInstallments } from "#core/shared/billing/payment-plan";
import type { PlanView } from "#core/shared/billing/payment-plan-run";
import { ownerPlans, planBillKeys, planCardHeading, planHeadline, planOffers, scheduleSentence } from "#core/shared/billing/payment-plan-view";

const TODAY = "2026-12-14";
const six = () => {
  const s = planInstallments({ totalCents: 123640, count: 6, firstDue: "2027-01-01" });
  if ("refused" in s) throw new Error(s.refused);
  return s.installments;
};

const plan = (over: Partial<PlanView> = {}): PlanView => ({
  id: "p1", status: "active", member: { id: "m1", name: "Bob" }, unit: "u12", totalCents: 123640, installments: six(), autopay: false, note: null,
  askedAt: "2026-12-14T10:00:00Z", approvedAt: "2026-12-15T10:00:00Z", endedAt: null, endReason: null, lateSince: null, covered: [], approvalId: "a1", notices: [], state: null, ...over,
});

describe("the schedule in a sentence", () => {
  it("six payments of Unit 12: five equal, the last with the extra cents", () => {
    expect(scheduleSentence(six())).toBe("6 payments: $206.06 on the 1st, Jan–May, $206.10 on Jun 1");
  });
  it("all equal, and a clamped month end", () => {
    const s = planInstallments({ totalCents: 30000, count: 3, firstDue: "2027-02-01" });
    expect(scheduleSentence((s as { installments: never[] }).installments)).toBe("3 payments of $100.00 on the 1st, Feb–Apr");
    const clamp = planInstallments({ totalCents: 30000, count: 3, firstDue: "2027-01-31" });
    expect(scheduleSentence((clamp as { installments: never[] }).installments)).toBe("3 payments of $100.00 monthly from Jan 31");
  });
});

describe("the card's line", () => {
  const state = (over: Partial<NonNullable<PlanView["state"]>> = {}): NonNullable<PlanView["state"]> => ({
    state: "on_track", of: 6, paidCount: 2, paidThrough: 2, next: { n: 3, due: "2027-03-01", cents: 20606 }, late: [],
    installments: [
      { n: 1, due: "2027-01-01", cents: 20606, leftCents: 0, state: "paid" },
      { n: 2, due: "2027-02-01", cents: 20606, leftCents: 0, state: "paid" },
    ],
    ...over,
  });
  it("says how far along and what is next", () => {
    expect(planHeadline(plan({ state: state() }), "2027-02-05")).toEqual({ detail: "2 of 6 paid · Next $206.06 on Mar 1", status: { label: "On track", tone: "good" }, ahead: null });
  });
  it("paid ahead when the last paid payment isn't due yet; late by its number", () => {
    expect(planHeadline(plan({ state: state() }), "2027-01-15").ahead).toBe("Paid ahead through payment 2");
    expect(planHeadline(plan({ state: state({ state: "late", late: [{ n: 3, due: "2027-03-01", cents: 20606 }] }) }), "2027-04-01").status.label).toBe("Payment 3 is late");
  });
  it("asked, rejected, paid off and ended", () => {
    expect(planHeadline(plan({ status: "asked" }), TODAY).status.label).toBe("Waiting on the board");
    expect(planHeadline(plan({ status: "rejected" }), TODAY).detail).toBe("$1,236.40 is due as before");
    expect(planHeadline(plan({ status: "paid_off" }), TODAY).status.label).toBe("Paid off");
    expect(planHeadline(plan({ status: "ended", endReason: "sold" }), TODAY).detail).toBe("The home was sold: the rest is due");
  });
  it("an owner sees a plan that is over for a month, and never a withdrawn one", () => {
    const list = [plan({ id: "a" }), plan({ id: "b", status: "paid_off", endedAt: "2026-12-01T00:00:00Z" }), plan({ id: "c", status: "rejected", endedAt: "2026-10-01T00:00:00Z" }), plan({ id: "d", status: "withdrawn" })];
    expect(ownerPlans(list, TODAY).map((p) => p.id)).toEqual(["a", "b"]);
  });
});

const row = (id: string, amount: string, due: string, over: Partial<MyChargeRow> = {}): MyChargeRow => ({
  id, title: "Monthly dues", status: "active", request_type: "monthly_dues", amount, amount_remaining: amount, due_date: due, fundName: "Operating",
  unit: { id: "u12", label: "Unit 12" }, payable: true, ...over,
});
const inst = (id: string, n: number, due: string, type: string, amount: string, fund: string, over: Partial<MyChargeRow> = {}) =>
  row(id, amount, due, { title: `Payment plan ${n} of 6`, request_type: type, source: "plan", source_id: "p1", plan_line: { n, of: 6 }, fundName: fund, ...over });

describe("plan bills", () => {
  const books = (rows: MyChargeRow[], order: "due_date_then_type" | "interest_first" = "due_date_then_type") =>
    allBills(billsOf(rows.map(billChargeOf), { today: TODAY, payerKey: "self", order, creditCents: 0 }));

  it("an installment is its own bill, titled by its number, beside the dues due the same day", () => {
    const bills = books([row("dues", "533.33", "2027-01-01"), inst("o", 1, "2027-01-01", "monthly_dues", "164.85", "Operating"), inst("r", 1, "2027-01-01", "monthly_dues", "41.21", "Reserve")]);
    expect(bills.map((b) => [b.title, b.owesCents, b.planId ?? null])).toEqual([
      ["January dues", 53333, null],
      ["Payment plan 1 of 6", 20606, "p1"],
    ]);
    expect(bills[1]!.lines.map((l) => l.label)).toEqual(["Operating", "Reserve"]);
  });

  it("a late fee on a payment stays with it and says which payment", () => {
    const bills = books([
      inst("o", 2, "2026-11-01", "monthly_dues", "206.06", "Operating", { status: "overdue" }),
      row("fee", "25.00", "2026-11-20", { title: "Late fee", request_type: "late_fee", source: "late_fee", source_id: "o" }),
    ]);
    expect(bills).toHaveLength(1);
    expect(bills[0]!.title).toBe("Payment plan 2 of 6");
    expect(bills[0]!.lines.map((l) => l.label)).toEqual(["Operating", "Late fee on payment 2"]);
  });
});

describe("where the ask shows", () => {
  const res = (over: Partial<MyChargesResponse> = {}, charges = [row("a", "533.33", "2026-10-01", { status: "overdue" }), row("b", "533.33", "2026-11-01", { status: "overdue" })]): MyChargesResponse => ({
    charges, plans: [], plan_rules: { ownersMayAsk: true, maxInstallments: 12, minInstallmentCents: 2500, minTotalCents: 10000 }, ...over,
  });
  const offers = (r: MyChargesResponse) => planOffers(r, payerBooks(r, TODAY), TODAY);

  it("on a home with a past-due bill", () => {
    expect(offers(res())).toEqual([{ payerKey: "self", memberId: null, unitId: "u12", unitLabel: "Unit 12" }]);
  });
  it("not below the smallest plan, not while owners may not ask or QuickBooks leads", () => {
    expect(offers(res({}, [row("a", "40.00", "2026-10-01", { status: "overdue" })]))).toEqual([]);
    expect(offers(res({ plan_rules: { ownersMayAsk: false, maxInstallments: 12, minInstallmentCents: 2500, minTotalCents: 10000 } }))).toEqual([]);
    expect(offers(res({ quickbooks_leads: true }))).toEqual([]);
  });
  it("not while a plan is asked or running on the home, or a charge is held by one", () => {
    expect(offers(res({ plans: [plan({ status: "asked" })] }))).toEqual([]);
    expect(offers(res({ plans: [plan({ status: "rejected" })] }))).toHaveLength(1);
    expect(offers(res({}, [row("a", "533.33", "2026-10-01", { status: "overdue", held_by_plan: true })]))).toEqual([]);
  });
  it("finds a plan's bills to pay it off", () => {
    const r = res({}, [inst("o1", 1, "2027-01-01", "monthly_dues", "206.06", "Operating"), inst("o2", 2, "2027-02-01", "monthly_dues", "206.06", "Operating")]);
    const found = planBillKeys(payerBooks(r, TODAY), "p1");
    expect(found?.payerKey).toBe("self");
    expect(found?.keys).toEqual(["self|u12|2027-01-01|plan", "self|u12|2027-02-01|plan"]);
    expect(planBillKeys(payerBooks(r, TODAY), "other")).toBeNull();
  });
});

describe("which home a plan card is for (7.3 walk)", () => {
  const units = [{ id: "u12", label: "Unit 12", home: true }, { id: "u13", label: "Unit 13", home: false }];
  const res = (over: Partial<MyChargesResponse> = {}): MyChargesResponse => ({ charges: [row("a", "533.33", "2026-10-01")], plans: [], ...over });
  const heading = (p: PlanView, r: MyChargesResponse) => planCardHeading(p, r, payerBooks(r, TODAY));

  it("names the home when the owner has two, so two plan cards say which is which", () => {
    const r = res({ units, charges: [row("a", "533.33", "2026-10-01"), row("b", "300.00", "2026-12-13", { unit: { id: "u13", label: "Unit 13" } })] });
    expect(heading(plan(), r)).toBe("Unit 12");
    expect(heading(plan({ id: "p2", unit: "u13", status: "asked" }), r)).toBe("Unit 13");
  });
  it("says nothing for one home", () => {
    expect(heading(plan(), res({ units: [units[0]!] }))).toBeNull();
  });
});
