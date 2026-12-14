import { describe, it, expect } from "vitest";
import {
  coveredCharges,
  defaultFirstDue,
  installmentsOf,
  parsePlanChargeKey,
  planChargeKey,
  planInstallments,
  planLineOf,
  planLines,
  planRulesOf,
  planState,
  settleInstallments,
  PLAN_RULE_DEFAULTS,
  type PlanChargeLike,
  type PlanInstallment,
  type PlanLine,
} from "#core/shared/billing/payment-plan";
import { lateFeesToApply, type ChargeLike, type LateFeePolicy } from "#core/shared/billing/engine";
import { planAutopay } from "#core/shared/billing/autopay";
import { amountRefusal, dueDateLock, dueDateRefusal, moveRefusal, waiveRefusal, withdrawRefusal } from "#core/shared/money/charge-corrections";

// Unit 12 at 1033 Lenox (spec §0): October and November dues, $533.33 each
// (Operating $426.66, Reserve $106.67), a $25.00 late fee on each, $119.74 of interest.
const M = "m12";
const U = "u12";
const TODAY = "2026-12-14";
type C = PlanChargeLike & { title?: string };
const ch = (id: string, over: Partial<C>): C => ({
  id,
  member: M,
  unit: U,
  request_type: "monthly_dues",
  status: "overdue",
  source: "schedule",
  fund: "op",
  ...over,
  amount_remaining: over.amount_remaining ?? over.amount,
});

function unit12(): C[] {
  return [
    ch("oct_op", { title: "October dues", amount: 426.66, due_date: "2026-10-01", date_created: "2026-09-15T00:00:01Z" }),
    ch("oct_res", { title: "October dues (Reserve)", fund: "res", amount: 106.67, due_date: "2026-10-01", date_created: "2026-09-15T00:00:02Z" }),
    ch("oct_fee", { title: "Late fee", request_type: "late_fee", source: "late_fee", source_id: "oct_op", amount: 25, due_date: "2026-10-17", date_created: "2026-10-17T00:00:00Z" }),
    ch("nov_op", { title: "November dues", amount: 426.66, due_date: "2026-11-01", date_created: "2026-10-15T00:00:01Z" }),
    ch("nov_res", { title: "November dues (Reserve)", fund: "res", amount: 106.67, due_date: "2026-11-01", date_created: "2026-10-15T00:00:02Z" }),
    ch("nov_fee", { title: "Late fee", request_type: "late_fee", source: "late_fee", source_id: "nov_op", amount: 25, due_date: "2026-11-17", date_created: "2026-11-17T00:00:00Z" }),
    ch("i1", { title: "Interest", request_type: "interest", source: "interest", source_id: "oct_op", amount: 30, due_date: "2026-11-01", date_created: "2026-11-01T01:00:00Z" }),
    ch("i2", { title: "Interest", request_type: "interest", source: "interest", source_id: "oct_res", amount: 7.5, due_date: "2026-11-01", date_created: "2026-11-01T01:00:01Z" }),
    ch("i3", { title: "Interest", request_type: "interest", source: "interest", source_id: "oct_op", amount: 30, due_date: "2026-12-01", date_created: "2026-12-01T01:00:00Z" }),
    ch("i4", { title: "Interest", request_type: "interest", source: "interest", source_id: "oct_res", amount: 7.5, due_date: "2026-12-01", date_created: "2026-12-01T01:00:01Z" }),
    ch("i5", { title: "Interest", request_type: "interest", source: "interest", source_id: "nov_op", amount: 35.99, due_date: "2026-12-01", date_created: "2026-12-01T01:00:02Z" }),
    ch("i6", { title: "Interest", request_type: "interest", source: "interest", source_id: "nov_res", amount: 8.75, due_date: "2026-12-01", date_created: "2026-12-01T01:00:03Z" }),
  ];
}

const six = (): PlanInstallment[] => {
  const r = planInstallments({ totalCents: 123640, count: 6, firstDue: "2027-01-01" });
  if ("refused" in r) throw new Error(r.refused);
  return r.installments;
};
const sumOf = (xs: Array<{ cents: number }>) => xs.reduce((s, x) => s + x.cents, 0);

/** The plan's charges as §3.5 bills them, from its lines. */
function billed(planId: string, lines: PlanLine[], inst: PlanInstallment[]): ChargeLike[] {
  return lines.map((l) => ({
    id: `${planId}-${l.n}-${l.k}`,
    member: M,
    unit: U,
    request_type: l.requestType,
    status: "active",
    amount: l.cents / 100,
    amount_remaining: l.cents / 100,
    due_date: inst.find((i) => i.n === l.n)!.due,
    source: "plan",
    source_id: planId,
    metadata: { plan: planId, plan_line: { n: l.n, of: inst.length, k: l.k, from: l.from, cents: l.cents } },
  }));
}
const pay = (cs: ChargeLike[], n: number, cents?: number) => {
  let left = cents ?? Infinity;
  for (const c of cs.filter((x) => planLineOf(x.metadata)?.n === n)) {
    const owed = Math.round(Number(c.amount_remaining) * 100);
    const take = Math.min(owed, left);
    c.amount_remaining = (owed - take) / 100;
    c.status = owed - take === 0 ? "paid" : "partially_paid";
    left -= take;
  }
};

describe("planRulesOf (§3.2)", () => {
  it("reads null as the defaults Peter decided (N-7, N-12)", () => {
    expect(planRulesOf(null)).toEqual({ ownersMayAsk: true, maxInstallments: 12, minInstallmentCents: 2500, minTotalCents: 10000 });
  });
  it("reads a community's own settings, and nonsense as the default", () => {
    expect(planRulesOf('{"owners_may_ask":false,"max_installments":6,"min_installment_cents":5000}')).toEqual({ ownersMayAsk: false, maxInstallments: 6, minInstallmentCents: 5000, minTotalCents: 10000 });
    expect(planRulesOf({ max_installments: 1, min_total_cents: -5 })).toMatchObject({ maxInstallments: 12, minTotalCents: 10000 });
  });
});

describe("planInstallments (§3.1)", () => {
  it("Unit 12: $1,236.40 in 6 is $206.06 × 5 and $206.10 on Jun 1", () => {
    const inst = six();
    expect(inst.map((i) => i.cents)).toEqual([20606, 20606, 20606, 20606, 20606, 20610]);
    expect(inst.map((i) => i.due)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01", "2027-06-01"]);
    expect(sumOf(inst)).toBe(123640);
  });

  it("puts the extra cents on the last one", () => {
    const r = planInstallments({ totalCents: 10002, count: 3, firstDue: "2027-01-01" });
    expect("installments" in r && r.installments.map((i) => i.cents)).toEqual([3334, 3334, 3334]);
    const r2 = planInstallments({ totalCents: 10001, count: 3, firstDue: "2027-01-01" });
    expect("installments" in r2 && r2.installments.map((i) => i.cents)).toEqual([3333, 3333, 3335]);
  });

  it("keeps the day of the month, clamped to the month's last day", () => {
    const r = planInstallments({ totalCents: 40000, count: 4, firstDue: "2027-01-31" });
    expect("installments" in r && r.installments.map((i) => i.due)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("refuses outside the limits: 2 to 12 payments, $25.00 each, $100.00 in all", () => {
    expect(planInstallments({ totalCents: 123640, count: 1, firstDue: "2027-01-01" })).toEqual({ refused: "Choose from 2 to 12 payments." });
    expect(planInstallments({ totalCents: 123640, count: 13, firstDue: "2027-01-01" })).toEqual({ refused: "Choose from 2 to 12 payments." });
    expect(planInstallments({ totalCents: 15000, count: 12, firstDue: "2027-01-01" })).toEqual({ refused: "At most 6 payments for this amount." });
    expect(planInstallments({ totalCents: 9999, count: 2, firstDue: "2027-01-01" })).toEqual({ refused: "$99.99 is less than $100.00: pay it now instead of in a plan." });
    expect(planInstallments({ totalCents: 123640, count: 6, firstDue: "2027-01-01", rules: { maxInstallments: 4 } })).toEqual({ refused: "Choose from 2 to 4 payments." });
  });

  it("wants the first payment 10 to 45 days after the ask", () => {
    expect("refused" in planInstallments({ totalCents: 123640, count: 6, firstDue: "2026-12-20", today: TODAY })).toBe(true);
    expect("refused" in planInstallments({ totalCents: 123640, count: 6, firstDue: "2027-02-01", today: TODAY })).toBe(true);
    expect("installments" in planInstallments({ totalCents: 123640, count: 6, firstDue: "2026-12-24", today: TODAY })).toBe(true);
    expect("installments" in planInstallments({ totalCents: 123640, count: 6, firstDue: "2027-01-28", today: TODAY })).toBe(true);
  });

  it("defaults the first date to the 1st of the first month at least 10 days away", () => {
    expect(defaultFirstDue("2026-12-14")).toBe("2027-01-01");
    expect(defaultFirstDue("2026-12-22")).toBe("2027-01-01");
    expect(defaultFirstDue("2026-12-23")).toBe("2027-02-01");
  });
});

describe("coveredCharges (§2.1)", () => {
  it("Unit 12: everything past due, $1,236.40; December's dues not yet due stay out (N-8)", () => {
    const charges = [...unit12(), ch("dec_op", { amount: 426.66, due_date: "2026-12-15", status: "active" })];
    const r = coveredCharges({ charges, member: M, unit: U, today: TODAY });
    expect("covered" in r && r.totalCents).toBe(123640);
    expect("covered" in r && r.covered.map((c) => c.id)).not.toContain("dec_op");
  });

  it("a fee or interest line on a covered charge rides with it, even posted today", () => {
    const charges = [...unit12(), ch("fee_today", { request_type: "late_fee", source: "late_fee", source_id: "nov_op", amount: 25, due_date: TODAY })];
    const r = coveredCharges({ charges, member: M, unit: U, today: TODAY });
    expect("covered" in r && r.covered.map((c) => c.id)).toContain("fee_today");
  });

  it("an owner with two homes: one plan per home, each home's charges only", () => {
    const charges = [...unit12(), ch("other_home", { unit: "u14", amount: 300, due_date: "2026-11-01" })];
    const r = coveredCharges({ charges, member: M, unit: U, today: TODAY });
    expect("covered" in r && r.covered.map((c) => c.id)).not.toContain("other_home");
    const r2 = coveredCharges({ charges, member: M, unit: "u14", today: TODAY });
    expect("covered" in r2 && r2.covered.map((c) => c.id)).toEqual(["other_home"]);
  });

  it("never covers a QuickBooks charge, another plan's charge, or one a bank payment is clearing (and its fee then waits too)", () => {
    const charges = [
      ...unit12(),
      ch("qbo", { source: "quickbooks", amount: 50, due_date: "2026-11-01" }),
      ch("planned", { source: "plan", source_id: "old", amount: 50, due_date: "2026-11-01" }),
    ];
    const r = coveredCharges({ charges, member: M, unit: U, today: TODAY, onTheirWay: ["oct_op"] });
    const ids = "covered" in r ? r.covered.map((c) => c.id) : [];
    expect(ids).not.toContain("qbo");
    expect(ids).not.toContain("planned");
    expect(ids).not.toContain("oct_op");
    // Its own fee and interest are past due themselves: covered on their own dates.
    expect(ids).toContain("oct_fee");
  });

  it("refuses while a covered charge has an open waive or move", () => {
    expect(coveredCharges({ charges: unit12(), member: M, unit: U, today: TODAY, openAsks: [{ charge: "oct_op", kind: "waive" }] })).toEqual({
      refused: "The board is deciding a waiver on October dues. Ask again when it has answered.",
    });
  });

  it("refuses when nothing is past due", () => {
    expect(coveredCharges({ charges: [ch("dec", { amount: 100, due_date: "2026-12-15", status: "active" })], member: M, unit: U, today: TODAY })).toEqual({ refused: "Nothing on this home is past due." });
  });
});

describe("planLines (§3.3)", () => {
  it("Unit 12 under due_date_then_type: payments 1 and 2 are October's Operating line, payment 3 finishes it", () => {
    const lines = planLines({ covered: unit12(), installments: six(), order: "due_date_then_type" });
    const of = (n: number) => lines.filter((l) => l.n === n);
    expect(of(1)).toEqual([{ n: 1, k: 1, from: ["oct_op"], fund: "op", requestType: "monthly_dues", part: null, cents: 20606 }]);
    expect(of(2)).toEqual([{ n: 2, k: 1, from: ["oct_op"], fund: "op", requestType: "monthly_dues", part: null, cents: 20606 }]);
    // $14.54 of October Operating + $59.85 of November Operating (one line), October Reserve, October's fee.
    expect(of(3).map((l) => [l.fund, l.requestType, l.cents, l.from])).toEqual([
      ["op", "monthly_dues", 1454 + 5985, ["oct_op", "nov_op"]],
      ["res", "monthly_dues", 10667, ["oct_res"]],
      ["op", "late_fee", 2500, ["oct_fee"]],
    ]);
    for (const i of six()) expect(sumOf(lines.filter((l) => l.n === i.n))).toBe(i.cents);
    expect(sumOf(lines)).toBe(123640);
  });

  it("Unit 12 under Florida's interest_first: interest and fees fill payment 1 first", () => {
    const lines = planLines({ covered: unit12(), installments: six(), order: "interest_first" });
    expect(lines.filter((l) => l.n === 1).map((l) => [l.requestType, l.cents])).toEqual([
      ["interest", 11974],
      ["late_fee", 5000],
      ["monthly_dues", 3632],
    ]);
  });

  it("a bill in two funds: each line has one fund, so routing and fund balances need nothing new", () => {
    const lines = planLines({ covered: unit12(), installments: six() });
    expect(lines.every((l) => l.fund === "op" || l.fund === "res")).toBe(true);
    const byFund = (f: string) => sumOf(lines.filter((l) => l.fund === f));
    expect(byFund("res")).toBe(10667 * 2);
    expect(byFund("op")).toBe(123640 - 10667 * 2);
  });

  it("refuses a schedule that does not add up to what the charges owe", () => {
    expect(() => planLines({ covered: unit12(), installments: [{ n: 1, due: "2027-01-01", cents: 100 }] })).toThrow(/owe \$1236\.40/);
  });

  it("keys a line's charge plan:<plan>:<n>:<k>", () => {
    expect(planChargeKey("p1", 3, 2)).toBe("plan:p1:3:2");
    expect(parsePlanChargeKey("plan:p1:3:2")).toEqual({ plan: "p1", n: 3, k: 2 });
    expect(parsePlanChargeKey("late_fee:x:once")).toBeNull();
  });
});

describe("settleInstallments (§3.4)", () => {
  it("a payment or credit before approval comes off the last installment (§14 step 4: $100 check)", () => {
    const r = settleInstallments(six(), 123640 - 10000);
    expect("installments" in r && r.installments.map((i) => i.cents)).toEqual([20606, 20606, 20606, 20606, 20606, 10610]);
  });

  it("drops an installment that reaches $0.00, and takes the rest off the one before", () => {
    const r = settleInstallments(six(), 123640 - 25000);
    expect("installments" in r && r.installments.map((i) => [i.n, i.cents])).toEqual([[1, 20606], [2, 20606], [3, 20606], [4, 20606], [5, 16216]]);
  });

  it("a refund before approval supersedes the ask; so does everything paid", () => {
    expect(settleInstallments(six(), 123641)).toMatchObject({ superseded: "reopened" });
    expect(settleInstallments(six(), 0)).toEqual({ superseded: "paid", message: "It was paid while the board was deciding." });
  });

  it("unchanged when nothing arrived", () => {
    expect(settleInstallments(six(), 123640)).toEqual({ installments: six() });
  });
});

describe("planState (§4.1–§4.5)", () => {
  const setup = () => {
    const inst = six();
    const charges = billed("plan1", planLines({ covered: unit12(), installments: inst }), inst);
    return { inst, charges };
  };

  it("kept: on track before the first payment is due, next $206.06 on Jan 1", () => {
    const { charges } = setup();
    expect(planState({ id: "plan1" }, charges, "2026-12-20", 15)).toMatchObject({ state: "on_track", of: 6, paidCount: 0, next: { n: 1, due: "2027-01-01", cents: 20606 }, late: [] });
  });

  it("kept: within grace is not late; two paid reads 2 of 6", () => {
    const { charges } = setup();
    expect(planState({ id: "plan1" }, charges, "2027-01-16", 15).state).toBe("on_track");
    pay(charges, 1);
    pay(charges, 2);
    expect(planState({ id: "plan1" }, charges, "2027-02-20", 15)).toMatchObject({ state: "on_track", paidCount: 2, paidThrough: 2, next: { n: 3, cents: 20606 } });
  });

  it("missed: payment 3 is late after grace; paying it puts the plan back on track", () => {
    const { charges } = setup();
    pay(charges, 1);
    pay(charges, 2);
    const s = planState({ id: "plan1" }, charges, "2027-03-17", 15);
    expect(s).toMatchObject({ state: "late", late: [{ n: 3, due: "2027-03-01", cents: 20606 }] });
    pay(charges, 3);
    expect(planState({ id: "plan1" }, charges, "2027-03-17", 15)).toMatchObject({ state: "on_track", late: [] });
  });

  it("partial payment: late until fully paid, or on its way", () => {
    const { charges } = setup();
    pay(charges, 1, 10000);
    expect(planState({ id: "plan1" }, charges, "2027-01-20", 15)).toMatchObject({ state: "late", late: [{ n: 1, cents: 10606 }] });
    const open = charges.filter((c) => planLineOf(c.metadata)?.n === 1 && c.status !== "paid").map((c) => c.id);
    expect(planState({ id: "plan1" }, charges, "2027-01-20", 15, open).state).toBe("on_track");
  });

  it("paid ahead: a larger payment pays the next installments early", () => {
    const { charges } = setup();
    for (const n of [1, 2, 3, 4]) pay(charges, n);
    expect(planState({ id: "plan1" }, charges, "2027-02-10", 15)).toMatchObject({ state: "on_track", paidCount: 4, paidThrough: 4, next: { n: 5, due: "2027-05-01" } });
  });

  it("paid off when every installment is paid; a line waived in full counts as settled", () => {
    const { charges } = setup();
    for (const n of [1, 2, 3, 4, 5]) pay(charges, n);
    const last = charges.filter((c) => planLineOf(c.metadata)?.n === 6);
    expect(last.length).toBeGreaterThan(1);
    last[0]!.status = "canceled";
    for (const c of last.slice(1)) Object.assign(c, { amount_remaining: 0, status: "paid" });
    expect(planState({ id: "plan1" }, charges, "2027-06-30", 15)).toMatchObject({ state: "paid_off", paidCount: 6, of: 6, next: null });
  });

  it("groups by the line's n, so a board end that moves every due date keeps the installments apart", () => {
    const { charges } = setup();
    for (const c of charges) c.due_date = "2027-02-10";
    expect(installmentsOf("plan1", charges).map((i) => i.n)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("lateFeesToApply: one late fee per missed installment (§4.2, D-184)", () => {
  // Payment 3 of Unit 12's plan: three lines (Operating dues, Reserve dues, a late fee moved in).
  const third = () => {
    const inst = six();
    return billed("plan1", planLines({ covered: unit12(), installments: inst }), inst).filter((c) => planLineOf(c.metadata)?.n === 3);
  };
  const policy = (over: Partial<LateFeePolicy> = {}): LateFeePolicy => ({ enabled: true, amount: 25, kind: "flat", repeat: "once", cap: null, grace_days: 15, ...over });

  it("flat: one $25.00 fee on the installment, on its first line that may carry one", () => {
    const fees = lateFeesToApply(third(), policy(), "2027-03-17");
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ charge: "plan1-3-1", amount: 25, key: "late_fee:plan1-3-1:once", title: "Late fee — payment plan 3 of 6, due Mar 1, 2027", source: "late_fee", source_id: "plan1-3-1" });
  });

  it("percent: of what is left of the whole installment", () => {
    const cs = third();
    cs[0]!.amount_remaining = 0;
    cs[0]!.status = "paid";
    // Left: $106.67 + $25.00 = $131.67; 10% = $13.17. Still posted on line 1, which carries the installment's fees.
    const fees = lateFeesToApply(cs, policy({ kind: "percent", amount: 10 }), "2027-03-17");
    expect(fees.map((f) => [f.charge, f.amount])).toEqual([["plan1-3-1", 13.17]]);
  });

  it("greater_of: the flat amount or the percent of the installment's whole amount (§ 718.116(3))", () => {
    expect(lateFeesToApply(third(), policy({ kind: "greater_of", amount: 5, percent: 5 }), "2027-03-17").map((f) => f.amount)).toEqual([10.3]);
    expect(lateFeesToApply(third(), policy({ kind: "greater_of", amount: 25, percent: 5 }), "2027-03-17").map((f) => f.amount)).toEqual([25]);
  });

  it("no fee while kept: not before due date plus grace, not when paid, not while on its way", () => {
    expect(lateFeesToApply(third(), policy(), "2027-03-16")).toEqual([]);
    const paid = third();
    for (const c of paid) Object.assign(c, { amount_remaining: 0, status: "paid" });
    expect(lateFeesToApply(paid, policy(), "2027-03-17")).toEqual([]);
    const cs = third();
    expect(lateFeesToApply(cs, policy(), "2027-03-17", cs.map((c) => c.id))).toEqual([]);
  });

  it("posts once; monthly repeats once a month per installment, within the cap per installment", () => {
    const cs = third();
    const [fee] = lateFeesToApply(cs, policy(), "2027-03-17");
    const posted: ChargeLike = { id: "f1", member: M, unit: U, request_type: "late_fee", status: "active", amount: fee!.amount, amount_remaining: fee!.amount, source: "late_fee", source_id: fee!.charge, due_date: "2027-03-17", period_start: "2027-03-17" };
    expect(lateFeesToApply([...cs, posted], policy(), "2027-04-20")).toEqual([]);
    const monthly = policy({ repeat: "monthly", cap: 40 });
    expect(lateFeesToApply([...cs, posted], monthly, "2027-03-20")).toEqual([]);
    expect(lateFeesToApply([...cs, posted], monthly, "2027-04-20").map((f) => f.amount)).toEqual([15]);
  });

  it("a line waived in full keeps the fee already on its installment: no second one (7.3)", () => {
    const cs = third();
    const [fee] = lateFeesToApply(cs, policy(), "2027-03-17");
    const posted: ChargeLike = { id: "f1", member: M, unit: U, request_type: "late_fee", status: "paid", amount: fee!.amount, amount_remaining: 0, source: "late_fee", source_id: fee!.charge, due_date: "2027-03-17" };
    // The board waives the line that carried it: canceled, and so out of the run's charges.
    const carrier = cs.find((c) => c.id === fee!.charge)!;
    const left = cs.filter((c) => c !== carrier);
    const closed = [{ ...carrier, status: "canceled" }];
    expect(lateFeesToApply([...left, posted], policy(), "2027-04-02", [], closed)).toEqual([]);
    const monthly = policy({ repeat: "monthly", cap: 40 });
    expect(lateFeesToApply([...left, posted], monthly, "2027-04-20", [], closed).map((f) => f.amount)).toEqual([15]);
  });

  it("an installment of a brought-forward balance draws its fee; its fees part does not carry one (7.3)", () => {
    const line = (id: string, k: number, part: string | null, amount: number): ChargeLike => ({
      id, member: M, unit: U, request_type: "balance_forward", status: "active", amount, amount_remaining: amount, source: "plan", source_id: "planB",
      due_date: "2027-01-01", metadata: { plan_line: { n: 1, of: 3, k, from: ["bf"], cents: amount * 100 }, ...(part ? { part } : {}) },
    });
    expect(lateFeesToApply([line("b1", 1, "fees", 40), line("b2", 2, "assessments", 260)], policy(), "2027-02-01").map((f) => f.charge)).toEqual(["b2"]);
    expect(lateFeesToApply([line("b1", 1, "fees", 40)], policy(), "2027-02-01")).toEqual([]);
  });

  it("two installments an ending moved onto one day still draw a fee each (7.3)", () => {
    const inst = six();
    const cs = billed("plan1", planLines({ covered: unit12(), installments: inst }), inst).filter((c) => [4, 5].includes(planLineOf(c.metadata)!.n));
    for (const c of cs) c.due_date = "2027-03-01";
    expect(new Set(lateFeesToApply(cs, policy(), "2027-03-17").map((f) => planLineOf(cs.find((c) => c.id === f.charge)!.metadata)!.n))).toEqual(new Set([4, 5]));
  });

  it("an installment of only fees and interest gets none", () => {
    const inst = six();
    const flor = billed("plan1", planLines({ covered: unit12(), installments: inst, order: "interest_first" }), inst);
    const onlyFees = flor.filter((c) => planLineOf(c.metadata)?.n === 1 && c.request_type !== "monthly_dues");
    expect(onlyFees.length).toBe(2);
    expect(lateFeesToApply(onlyFees, policy(), "2027-01-17")).toEqual([]);
    // With its dues line, the fee goes on that line, after the interest and fee lines in apply order.
    const whole = flor.filter((c) => planLineOf(c.metadata)?.n === 1);
    expect(lateFeesToApply(whole, policy(), "2027-01-17").map((f) => f.charge)).toEqual(["plan1-1-3"]);
  });

  it("ordinary charges keep one fee each, as before", () => {
    const fees = lateFeesToApply(unit12().filter((c) => c.request_type === "monthly_dues"), policy(), TODAY);
    expect(fees.map((f) => f.charge).sort()).toEqual(["nov_op", "nov_res", "oct_op", "oct_res"]);
  });
});

describe("autopay carries the plan (§6, D-187)", () => {
  const method = (scope: "dues" | "all") => ({ id: "pm", member: M, is_autopay: true, status: "active" as const, autopay_scope: scope, autopay_authorized_at: "2026-11-01T00:00:00Z" });
  const planCharges = (): ChargeLike[] => {
    const inst = six();
    return billed("plan1", planLines({ covered: unit12(), installments: inst }), inst).filter((c) => planLineOf(c.metadata)?.n === 1);
  };
  const history = { notices: [{ member: M, kind: "ten_day" as const, runOn: "2027-01-01", amountCents: 20606, charges: ["plan1-1-1"], sentOn: "2026-12-20" }] };

  it("scope dues takes a plan charge only when the plan is on autopay", () => {
    expect(planAutopay("2027-01-01", [method("dues")], planCharges(), history, { plansOnAutopay: ["plan1"] }).runs.map((r) => r.charges)).toEqual([["plan1-1-1"]]);
    expect(planAutopay("2027-01-01", [method("dues")], planCharges(), history).runs).toEqual([]);
  });

  it("scope all takes it with autopay, and leaves it to be paid by hand without", () => {
    expect(planAutopay("2027-01-01", [method("all")], planCharges(), history, { plansOnAutopay: ["plan1"] }).runs).toHaveLength(1);
    expect(planAutopay("2027-01-01", [method("all")], planCharges(), history).runs).toEqual([]);
  });

  it("a late fee on a plan charge follows the plan", () => {
    const cs = planCharges();
    cs.push({ id: "fee", member: M, unit: U, request_type: "late_fee", status: "active", amount: 25, amount_remaining: 25, source: "late_fee", source_id: "plan1-1-1", due_date: "2027-01-01" });
    const withPlan = planAutopay("2027-01-01", [method("dues")], cs, {}, { plansOnAutopay: ["plan1"] });
    expect(withPlan.runs.length + withPlan.notices.length).toBeGreaterThan(0);
    const run = planAutopay("2027-01-01", [method("dues")], cs, { notices: [{ ...history.notices[0]!, amountCents: 23106, charges: ["plan1-1-1", "fee"] }] }, { plansOnAutopay: ["plan1"] }).runs;
    expect(run.map((r) => r.charges.sort())).toEqual([["fee", "plan1-1-1"]]);
    expect(planAutopay("2027-01-01", [method("all")], cs, {}).runs).toEqual([]);
  });
});

describe("corrections on plan charges (§5.6)", () => {
  const plan = { status: "active", source: "plan", request_type: "monthly_dues", amount: "206.06", amount_paid: "0", amount_remaining: "206.06", due_date: "2027-03-01", date_created: "2026-12-20T00:00:00Z" };

  it("refuses move, withdraw, due date and amount: it is part of a payment plan", () => {
    const words = "It is part of a payment plan.";
    expect(moveRefusal(plan)).toBe(words);
    expect(withdrawRefusal(plan, new Date("2026-12-20T01:00:00Z"))).toBe(words);
    expect(dueDateLock(plan, "2026-12-21")).toBe(words);
    expect(dueDateRefusal(plan, "2027-03-15", "2026-12-21")).toBe(words);
    expect(amountRefusal(plan, 300)).toBe(words);
  });

  it("still lets the board waive part of it", () => {
    expect(waiveRefusal(plan, 50)).toBeNull();
    expect(waiveRefusal(plan)).toBeNull();
  });

  it("an ordinary charge is unchanged", () => {
    expect(dueDateLock({ ...plan, source: "schedule" }, "2026-12-21")).toBeNull();
  });
});

describe("defaults stay frozen", () => {
  it("cannot be changed by a caller", () => {
    expect(Object.isFrozen(PLAN_RULE_DEFAULTS)).toBe(true);
  });
});
