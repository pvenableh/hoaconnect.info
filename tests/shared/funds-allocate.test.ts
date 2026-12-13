import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  APPLY_ORDERS,
  allocateExplicit,
  allocatePayment,
  applyCredit,
  asApplyOrder,
  chargeKindOf,
  chargeUpdates,
  creditChargeOf,
  creditCoverage,
  pinnedLeftUnpaid,
  heldCreditByTransaction,
  planPayment,
  planCreditApplications,
  reverseAllocations,
  type AllocCharge,
  type StoredAlloc,
} from "#core/shared/funds/allocate";

const OP = "op";
const ch = (id: string, remainingCents: number, dueDate: string | null, over: Partial<AllocCharge> = {}): AllocCharge => ({
  id,
  fundId: null,
  remainingCents,
  dueDate,
  requestType: "monthly_dues",
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});
const ids = (lines: Array<{ chargeId: string | null }>) => lines.map((l) => l.chargeId);
const sum = (lines: Array<{ amountCents: number }>) => lines.reduce((s, l) => s + l.amountCents, 0);

describe("allocatePayment", () => {
  it("pays exactly, oldest due first, null fund as operating", () => {
    const r = allocatePayment({
      amountCents: 30000,
      charges: [ch("feb", 10000, "2026-02-01"), ch("jan", 20000, "2026-01-01")],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(r.creditCents).toBe(0);
    expect(r.lines).toEqual([
      { kind: "payment", chargeId: "jan", fundId: OP, amountCents: 20000 },
      { kind: "payment", chargeId: "feb", fundId: OP, amountCents: 10000 },
    ]);
  });

  it("pays partially: the oldest charge first, the next takes the rest", () => {
    const r = allocatePayment({
      amountCents: 25000,
      charges: [ch("jan", 20000, "2026-01-01"), ch("feb", 20000, "2026-02-01")],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(r.lines.map((l) => [l.chargeId, l.amountCents])).toEqual([
      ["jan", 20000],
      ["feb", 5000],
    ]);
    expect(r.creditCents).toBe(0);
  });

  it("splits across funds by each charge's fund", () => {
    const r = allocatePayment({
      amountCents: 50000,
      charges: [ch("dues", 30000, "2026-01-01"), ch("assess", 20000, "2026-01-15", { fundId: "res", requestType: "assessment" })],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(r.lines.map((l) => [l.chargeId, l.fundId, l.amountCents])).toEqual([
      ["dues", OP, 30000],
      ["assess", "res", 20000],
    ]);
  });

  it("turns an overpayment into credit on the operating fund; lines sum to the payment", () => {
    const r = allocatePayment({ amountCents: 12345, charges: [ch("a", 10000, "2026-01-01", { fundId: "res" })], order: "due_date_then_type", operatingFundId: OP });
    expect(r.creditCents).toBe(2345);
    expect(r.lines.at(-1)).toEqual({ kind: "credit", chargeId: null, fundId: OP, amountCents: 2345 });
    expect(r.lines[0]!.amountCents).toBe(10000);
    expect(sum(r.lines)).toBe(12345);
  });

  it("with no charges at all, the whole payment is credit", () => {
    const r = allocatePayment({ amountCents: 5000, charges: [], order: "due_date_then_type", operatingFundId: OP });
    expect(r).toEqual({ lines: [{ kind: "credit", chargeId: null, fundId: OP, amountCents: 5000 }], creditCents: 5000 });
  });

  it("skips charges with nothing remaining and never pays a charge past what it owes", () => {
    const r = allocatePayment({ amountCents: 3000, charges: [ch("done", 0, "2026-01-01"), ch("b", 1000, "2026-02-01")], order: "due_date_then_type", operatingFundId: OP });
    expect(ids(r.lines)).toEqual(["b", null]);
    expect(r.creditCents).toBe(2000);
  });

  const mixed = () => [
    ch("fee-jan", 2500, "2026-01-01", { requestType: "late_fee", createdAt: "2026-01-01T00:00:00Z" }),
    ch("dues-jan", 10000, "2026-01-01", { createdAt: "2026-01-02T00:00:00Z" }),
    ch("dues-feb", 10000, "2026-02-01"),
    ch("fee-feb", 2500, "2026-02-01", { requestType: "late_fee" }),
  ];

  it("due_date_then_type: within a date, dues before late fees", () => {
    const r = allocatePayment({ amountCents: 100000, charges: mixed(), order: "due_date_then_type", operatingFundId: OP });
    expect(ids(r.lines)).toEqual(["dues-jan", "fee-jan", "dues-feb", "fee-feb", null]);
  });

  it("due_date_only: within a date, by when the charge was created", () => {
    const r = allocatePayment({ amountCents: 100000, charges: mixed(), order: "due_date_only", operatingFundId: OP });
    expect(ids(r.lines)).toEqual(["fee-jan", "dues-jan", "dues-feb", "fee-feb", null]);
  });

  it("fees_last: every late fee after every other charge", () => {
    const r = allocatePayment({ amountCents: 100000, charges: mixed(), order: "fees_last", operatingFundId: OP });
    expect(ids(r.lines)).toEqual(["dues-jan", "dues-feb", "fee-jan", "fee-feb", null]);
  });

  it("same due date and type: created first, then id", () => {
    const r = allocatePayment({
      amountCents: 300,
      charges: [ch("z", 100, "2026-01-01"), ch("a", 100, "2026-01-01"), ch("m", 100, "2026-01-01", { createdAt: "2025-12-31T00:00:00Z" })],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(ids(r.lines)).toEqual(["m", "a", "z"]);
  });

  it("a charge with no due date comes last", () => {
    const r = allocatePayment({ amountCents: 100, charges: [ch("nodate", 100, null), ch("dated", 100, "2030-01-01")], order: "due_date_then_type", operatingFundId: OP });
    expect(ids(r.lines)).toEqual(["dated"]);
  });

  it("rounds to the cent: a third of a dollar never leaves a fraction", () => {
    const third = Math.round(10000 / 3); // 3333
    const r = allocatePayment({
      amountCents: 10000,
      charges: [ch("a", third, "2026-01-01"), ch("b", third, "2026-01-02"), ch("c", third, "2026-01-03")],
      order: "due_date_then_type",
      operatingFundId: OP,
    });
    expect(r.lines.every((l) => Number.isInteger(l.amountCents))).toBe(true);
    expect(r.creditCents).toBe(1);
    expect(sum(r.lines)).toBe(10000);
    // Fractional cents in come out whole.
    expect(allocatePayment({ amountCents: 3333.4, charges: [], order: "due_date_then_type", operatingFundId: OP }).creditCents).toBe(3333);
  });
});

describe("applyCredit", () => {
  it("applies credit later: positive lines per charge, one negative credit-side line", () => {
    const lines = applyCredit(5000, [ch("a", 3000, "2026-03-01", { fundId: "res" }), ch("b", 4000, "2026-04-01")], "due_date_then_type", OP);
    expect(lines).toEqual([
      { kind: "credit_applied", chargeId: "a", fundId: "res", amountCents: 3000 },
      { kind: "credit_applied", chargeId: "b", fundId: OP, amountCents: 2000 },
      { kind: "credit_applied", chargeId: null, fundId: OP, amountCents: -5000 },
    ]);
    expect(sum(lines)).toBe(0);
  });

  it("credit the charges cannot use stays credit; none applies nothing", () => {
    const lines = applyCredit(5000, [ch("a", 1000, "2026-03-01")], "due_date_then_type", OP);
    expect(lines.at(-1)!.amountCents).toBe(-1000);
    expect(applyCredit(5000, [], "due_date_then_type", OP)).toEqual([]);
    expect(applyCredit(0, [ch("a", 1000, "2026-03-01")], "due_date_then_type", OP)).toEqual([]);
  });
});

describe("reverseAllocations", () => {
  const stored: StoredAlloc[] = [
    { kind: "payment", chargeId: "jan", fundId: OP, amountCents: 10000, dueDate: "2026-01-01" },
    { kind: "payment", chargeId: "feb", fundId: "res", amountCents: 10000, dueDate: "2026-02-01" },
    { kind: "credit", chargeId: null, fundId: OP, amountCents: 1500 },
  ];

  it("full refund gives back everything, credit first, then newest due first", () => {
    const r = reverseAllocations(21500, stored);
    expect(r).toEqual([
      { kind: "refund", chargeId: null, fundId: OP, amountCents: -1500 },
      { kind: "refund", chargeId: "feb", fundId: "res", amountCents: -10000 },
      { kind: "refund", chargeId: "jan", fundId: OP, amountCents: -10000 },
    ]);
  });

  it("partial refund takes credit first, then the newest charge, leaving the oldest settled", () => {
    expect(reverseAllocations(4000, stored).map((l) => [l.chargeId, l.amountCents])).toEqual([
      [null, -1500],
      ["feb", -2500],
    ]);
    expect(reverseAllocations(1000, stored).map((l) => [l.chargeId, l.amountCents])).toEqual([[null, -1000]]);
  });

  it("a second refund only takes what earlier refunds left; more than held returns what is held", () => {
    const after = [...stored, ...reverseAllocations(4000, stored).map((l) => ({ ...l, dueDate: l.chargeId === "feb" ? "2026-02-01" : null }))];
    expect(reverseAllocations(10000, after).map((l) => [l.chargeId, l.amountCents])).toEqual([
      ["feb", -7500],
      ["jan", -2500],
    ]);
    expect(sum(reverseAllocations(999999, after))).toBe(-17500);
  });

  it("credit already applied elsewhere is not refunded twice", () => {
    const withApplied: StoredAlloc[] = [...stored, { kind: "credit_applied", chargeId: null, fundId: OP, amountCents: -1500 }];
    expect(reverseAllocations(500, withApplied)).toEqual([{ kind: "refund", chargeId: "feb", fundId: "res", amountCents: -500 }]);
  });

  it("nothing to refund returns no lines", () => {
    expect(reverseAllocations(0, stored)).toEqual([]);
    expect(reverseAllocations(100, [])).toEqual([]);
  });
});

describe("chargeUpdates", () => {
  const now = "2026-06-01T00:00:00Z";
  it("pays a charge in full and part of another", () => {
    const { lines } = allocatePayment({ amountCents: 15000, charges: [ch("a", 10000, "2026-01-01"), ch("b", 10000, "2026-02-01")], order: "due_date_then_type", operatingFundId: OP });
    const up = chargeUpdates(lines, [
      { id: "a", amount: "100.00", amount_paid: 0, due_date: "2026-01-01" },
      { id: "b", amount: 100, amount_paid: null, due_date: "2026-02-01" },
      { id: "untouched", amount: 100 },
    ], now);
    expect(up).toEqual([
      { id: "a", amount_paid: 100, amount_remaining: 0, status: "paid" },
      { id: "b", amount_paid: 50, amount_remaining: 50, status: "partially_paid" },
    ]);
  });

  it("a refund that empties a past-due charge reopens it as overdue; paid never exceeds the amount", () => {
    expect(chargeUpdates([{ kind: "refund", chargeId: "a", fundId: OP, amountCents: -10000 }], [{ id: "a", amount: 100, amount_paid: 100, due_date: "2026-01-01" }], now)).toEqual([
      { id: "a", amount_paid: 0, amount_remaining: 0 + 100, status: "overdue" },
    ]);
    expect(chargeUpdates([{ kind: "payment", chargeId: "a", fundId: OP, amountCents: 99999 }], [{ id: "a", amount: 10, amount_paid: 0 }], now)[0]!.amount_paid).toBe(10);
  });
});

describe("held credit, applied by the billing worker", () => {
  it("is held per transaction and member, net of what was applied or refunded", () => {
    const held = heldCreditByTransaction([
      { transaction: "t1", member: "m1", payment_request: null, amount: "50.00", date: "2026-03-01" },
      { transaction: "t1", member: "m1", payment_request: null, amount: "-20.00", date: "2026-03-05" },
      { transaction: "t1", member: "m1", payment_request: "c1", amount: "20.00", date: "2026-03-05" },
      { transaction: { id: "t2" }, member: { id: "m1" }, payment_request: null, amount: "10.00", date: "2026-02-01" },
      { transaction: "t3", member: "m2", payment_request: null, amount: "5.00", date: "2026-02-01" },
      { transaction: "t3", member: "m2", payment_request: null, amount: "-5.00", date: "2026-02-02" },
    ]);
    expect(held).toEqual([
      { transactionId: "t1", memberId: "m1", cents: 3000, date: "2026-03-01" },
      { transactionId: "t2", memberId: "m1", cents: 1000, date: "2026-02-01" },
    ]);
  });

  it("a split under interest_first may not skip interest, late fees or costs (4.6)", () => {
    const open = [
      ch("int", 658, "2026-12-31", { requestType: "interest" }),
      ch("fee", 2500, "2026-12-16", { requestType: "late_fee" }),
      ch("dues", 42000, "2026-12-01", { requestType: "monthly_dues" }),
    ];
    // $420 all on the dues: the interest comes first.
    expect(pinnedLeftUnpaid(42000, [{ chargeId: "dues", cents: 42000 }], open, "interest_first")).toBe("int");
    // The fee and interest in full, the rest on dues: kept.
    expect(pinnedLeftUnpaid(42000, [{ chargeId: "int", cents: 658 }, { chargeId: "fee", cents: 2500 }, { chargeId: "dues", cents: 38842 }], open, "interest_first")).toBeNull();
    // Part of the interest only: kept; part of the fee before the interest: refused.
    expect(pinnedLeftUnpaid(300, [{ chargeId: "int", cents: 300 }], open, "interest_first")).toBeNull();
    expect(pinnedLeftUnpaid(300, [{ chargeId: "fee", cents: 300 }], open, "interest_first")).toBe("int");
    // Credit left over while a fee is open: refused. Other orders pin nothing.
    expect(pinnedLeftUnpaid(5000, [{ chargeId: "int", cents: 658 }], open, "interest_first")).toBe("fee");
    expect(pinnedLeftUnpaid(42000, [{ chargeId: "dues", cents: 42000 }], open, "due_date_then_type")).toBeNull();
  });

  it("the worker's held credit pays a brought-forward fees part as a late fee, before older dues (4.6)", () => {
    // The worker's own rows: dollars, Directus relations, metadata as text.
    const rows = [
      { id: "dues", member: { id: "m1" }, fund: "op", amount: "100.00", amount_paid: "0.00", due_date: "2026-01-01", request_type: "monthly_dues", metadata: null },
      { id: "bf-fees", member: "m1", fund: { id: "op" }, amount: "25.00", amount_paid: "0.00", due_date: "2026-02-01", request_type: "balance_forward", metadata: '{"part":"fees"}' },
      { id: "bf-dues", member: "m1", fund: "op", amount: "40.00", amount_paid: "10.00", due_date: "2026-02-01", request_type: "balance_forward", metadata: { part: "assessments" } },
    ];
    const charges = rows.map(creditChargeOf);
    expect(charges.map((c) => [c.id, c.memberId, c.fundId, c.remainingCents, c.part])).toEqual([
      ["dues", "m1", "op", 10000, null],
      ["bf-fees", "m1", "op", 2500, "fees"],
      ["bf-dues", "m1", "op", 3000, "assessments"],
    ]);
    const [plan] = planCreditApplications([{ transactionId: "t1", memberId: "m1", cents: 3000, date: "2026-03-01" }], charges, "interest_first", OP);
    expect(plan!.lines.filter((l) => l.chargeId).map((l) => [l.chargeId, l.amountCents])).toEqual([
      ["bf-fees", 2500],
      ["dues", 500],
    ]);
  });

  it("applies the oldest credit first to the member's own charges, each under its own transaction, never twice", () => {
    const plans = planCreditApplications(
      [
        { transactionId: "t1", memberId: "m1", cents: 3000, date: "2026-03-01" },
        { transactionId: "t2", memberId: "m1", cents: 1000, date: "2026-02-01" },
        { transactionId: "t9", memberId: "m2", cents: 9999, date: "2026-01-01" },
      ],
      [
        { ...ch("a", 2500, "2026-04-01", { fundId: "res" }), memberId: "m1" },
        { ...ch("b", 5000, "2026-05-01"), memberId: "m1" },
        { ...ch("x", 0, "2026-04-01"), memberId: "m2" },
      ],
      "due_date_then_type",
      OP,
    );
    expect(plans).toEqual([
      {
        transactionId: "t2",
        memberId: "m1",
        lines: [
          { kind: "credit_applied", chargeId: "a", fundId: "res", amountCents: 1000 },
          { kind: "credit_applied", chargeId: null, fundId: OP, amountCents: -1000 },
        ],
      },
      {
        transactionId: "t1",
        memberId: "m1",
        lines: [
          { kind: "credit_applied", chargeId: "a", fundId: "res", amountCents: 1500 },
          { kind: "credit_applied", chargeId: "b", fundId: OP, amountCents: 1500 },
          { kind: "credit_applied", chargeId: null, fundId: OP, amountCents: -3000 },
        ],
      },
    ]);
    for (const p of plans) expect(sum(p.lines)).toBe(0);
  });

  it("creditCoverage says what each charge will take, for the owner's Pay amount", () => {
    const cover = creditCoverage(3000, [ch("late", 5000, "2026-05-01"), ch("early", 2000, "2026-04-01")], "due_date_then_type");
    expect(Object.fromEntries(cover)).toEqual({ early: 2000, late: 1000 });
    expect(creditCoverage(0, [ch("a", 100, null)], "due_date_then_type").size).toBe(0);
  });
});

describe("allocateExplicit", () => {
  const charges = [ch("jan", 20000, "2026-01-01"), ch("feb", 20000, "2026-02-01"), ch("roof", 15000, "2026-01-15", { fundId: "res", requestType: "assessment" })];
  const run = (amountCents: number, picks: Array<{ chargeId: string; cents: number }>) =>
    allocateExplicit({ amountCents, picks, charges, operatingFundId: OP });

  it("pays exactly the picked lines, in the order picked", () => {
    const r = run(40000, [{ chargeId: "feb", cents: 20000 }, { chargeId: "jan", cents: 20000 }]);
    expect(r.errors).toEqual([]);
    expect(r.creditCents).toBe(0);
    expect(r.lines).toEqual([
      { kind: "payment", chargeId: "feb", fundId: OP, amountCents: 20000 },
      { kind: "payment", chargeId: "jan", fundId: OP, amountCents: 20000 },
    ]);
  });

  it("pays part of a charge when the recorder picks less than it owes", () => {
    const r = run(5000, [{ chargeId: "feb", cents: 5000 }]);
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual([{ kind: "payment", chargeId: "feb", fundId: OP, amountCents: 5000 }]);
  });

  it("turns what the picks leave of the amount into credit on the operating fund", () => {
    const r = run(30000, [{ chargeId: "jan", cents: 20000 }]);
    expect(r.creditCents).toBe(10000);
    expect(r.lines.at(-1)).toEqual({ kind: "credit", chargeId: null, fundId: OP, amountCents: 10000 });
    expect(sum(r.lines)).toBe(30000);
  });

  it("with no picks, the whole payment is credit", () => {
    expect(run(2500, [])).toEqual({ lines: [{ kind: "credit", chargeId: null, fundId: OP, amountCents: 2500 }], creditCents: 2500, errors: [] });
  });

  it("puts each line in its charge's fund, null as operating", () => {
    const r = run(25000, [{ chargeId: "roof", cents: 15000 }, { chargeId: "jan", cents: 10000 }]);
    expect(r.lines.map((l) => [l.chargeId, l.fundId, l.amountCents])).toEqual([
      ["roof", "res", 15000],
      ["jan", OP, 10000],
    ]);
  });

  it("splits a payment in thirds without losing a cent", () => {
    const thirds = [ch("a", 3333, "2026-01-01"), ch("b", 3333, "2026-01-01"), ch("c", 3334, "2026-01-01", { fundId: "res" })];
    const r = allocateExplicit({
      amountCents: 10000,
      picks: [{ chargeId: "a", cents: 3333 }, { chargeId: "b", cents: 3333 }, { chargeId: "c", cents: 3334 }],
      charges: thirds,
      operatingFundId: OP,
    });
    expect(r.errors).toEqual([]);
    expect(r.creditCents).toBe(0);
    expect(sum(r.lines)).toBe(10000);
  });

  it("refuses a pick over what its charge still owes", () => {
    const r = run(30000, [{ chargeId: "jan", cents: 20001 }]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/more than it still owes/);
    expect(r.lines).toEqual([]);
  });

  it("refuses a charge that is not in the open charges", () => {
    const r = run(1000, [{ chargeId: "someone-else", cents: 1000 }]);
    expect(r.errors[0]).toMatch(/not one of this member's open charges/);
    expect(r.lines).toEqual([]);
  });

  it("refuses the same charge picked twice", () => {
    const r = run(20000, [{ chargeId: "jan", cents: 5000 }, { chargeId: "jan", cents: 5000 }]);
    expect(r.errors[0]).toMatch(/more than once/);
  });

  it("refuses picks that add up to more than the payment", () => {
    const r = run(10000, [{ chargeId: "jan", cents: 8000 }, { chargeId: "feb", cents: 8000 }]);
    expect(r.errors).toEqual(["The lines add up to more than the payment."]);
    expect(r.creditCents).toBe(0);
  });

  it("refuses a zero, negative or fractional pick and a non-positive amount", () => {
    expect(run(1000, [{ chargeId: "jan", cents: 0 }]).errors[0]).toMatch(/more than zero/);
    expect(run(1000, [{ chargeId: "jan", cents: -5 }]).errors[0]).toMatch(/more than zero/);
    expect(run(1000, [{ chargeId: "jan", cents: 10.5 }]).errors[0]).toMatch(/more than zero/);
    expect(run(0, []).errors).toEqual(["The amount must be more than zero."]);
  });
});

describe("planPayment", () => {
  const charges = [ch("jan", 10000, "2026-01-01"), ch("feb", 10000, "2026-02-01"), ch("late", 2500, "2026-01-01", { requestType: "late_fee" })];

  it.each(APPLY_ORDERS)("is allocatePayment over the ticked charges netted by held credit (%s)", (order) => {
    const covers = creditCoverage(4000, charges, order);
    const netted = charges.map((c) => ({ ...c, remainingCents: c.remainingCents - (covers.get(c.id) ?? 0) }));
    const planned = planPayment({ charges, chargeIds: ["jan", "late"], amountCents: 7000, heldCreditCents: 4000, order, operatingFundId: OP });
    expect(planned.lines).toEqual(allocatePayment({ amountCents: 7000, charges: netted.filter((c) => c.id !== "feb"), order, operatingFundId: OP }).lines);
  });
});

describe("the one list of orders", () => {
  it("reads an unknown order as the default", () => {
    expect(asApplyOrder("fees_last")).toBe("fees_last");
    expect(asApplyOrder("nonsense")).toBe("due_date_then_type");
  });
  it("knows each kind of charge", () => {
    expect(["late_fee", "interest", "collection_cost", "assessment", null].map(chargeKindOf)).toEqual(["late_fee", "interest", "collection_cost", "charge", "charge"]);
  });
  it("is declared in no other file (D-66)", () => {
    const root = join(__dirname, "../..");
    const found = ["core/shared", "core/server", "scripts"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".ts"))
        .map((f) => join(dir, f))
        .filter((f) => /\[\s*"due_date_then_type",\s*"due_date_only"/.test(readFileSync(join(root, f), "utf8"))),
    );
    // The schema script creates the Directus field's choices; it is not a reader.
    expect(found.filter((f) => !/scripts\/add-/.test(f))).toEqual(["core/shared/funds/allocate.ts"]);
  });
});

describe("interest_first (Florida's order, desk spec §19.4)", () => {
  it("lands a $100 payment on $6.58 interest, a $25.00 late fee and $400.00 dues, in that order", () => {
    const charges = [
      ch("dues", 40000, "2026-12-01"),
      ch("fee", 2500, "2026-12-17", { requestType: "late_fee" }),
      ch("int", 658, "2027-01-01", { requestType: "interest" }),
    ];
    const { lines, creditCents } = allocatePayment({ amountCents: 10000, charges, order: "interest_first", operatingFundId: OP });
    expect(lines.map((l) => [l.chargeId, l.amountCents])).toEqual([
      ["int", 658],
      ["fee", 2500],
      ["dues", 6842],
    ]);
    expect(creditCents).toBe(0);
  });

  it("puts collection costs after late fees, dues and assessments after those, fines last, then oldest first", () => {
    const charges = [
      ch("fine", 5000, "2026-01-01", { requestType: "fine" }),
      ch("assess", 1000, "2026-03-01", { requestType: "assessment" }),
      ch("dues", 1000, "2026-02-01"),
      ch("cost", 1000, "2026-12-01", { requestType: "collection_cost" }),
      ch("bf-fees", 1000, "2026-12-01", { requestType: "balance_forward", part: "fees" }),
    ];
    const { lines } = allocatePayment({ amountCents: 9000, charges, order: "interest_first", operatingFundId: OP });
    expect(lines.map((l) => l.chargeId)).toEqual(["bf-fees", "cost", "dues", "assess", "fine"]);
  });

  it("is an order a community can pick, and it pins interest, late fees and collection costs", async () => {
    const { ORDER_RULES } = await import("#core/shared/funds/allocate");
    expect(APPLY_ORDERS).toContain("interest_first");
    expect(asApplyOrder("interest_first")).toBe("interest_first");
    expect(ORDER_RULES.interest_first.pinned).toEqual(["interest", "late_fee", "collection_cost"]);
  });

  it("leaves the three old orders as they were", () => {
    const charges = [ch("int", 658, "2027-01-01", { requestType: "interest" }), ch("fee", 2500, "2026-12-17", { requestType: "late_fee" }), ch("dues", 40000, "2026-12-01")];
    const order = (o: "due_date_then_type" | "due_date_only" | "fees_last") =>
      allocatePayment({ amountCents: 50000, charges, order: o, operatingFundId: OP }).lines.filter((l) => l.chargeId).map((l) => l.chargeId);
    expect(order("due_date_then_type")).toEqual(["dues", "fee", "int"]);
    expect(order("due_date_only")).toEqual(["dues", "fee", "int"]);
    expect(order("fees_last")).toEqual(["dues", "int", "fee"]);
  });
});
