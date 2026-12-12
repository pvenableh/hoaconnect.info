import { describe, expect, it } from "vitest";
import { buildStatement, type AllocRow, type StatementCharge } from "#core/shared/receivables/statement";

const OP = "op";
const RES = "res";

const charges: StatementCharge[] = [
  { id: "d1", title: "November dues", amount: "100.00", fundId: null, dueDate: "2026-11-01" },
  { id: "d2", title: "December dues", amount: "100.00", fundId: null, dueDate: "2026-12-01" },
  { id: "r1", title: "Roof assessment", amount: "200.00", fundId: RES, dueDate: "2026-12-15" },
  { id: "x", title: "Withdrawn fee", amount: "50.00", fundId: null, dueDate: "2026-12-03", status: "canceled" },
];
const allocations: AllocRow[] = [
  { kind: "payment", chargeId: "d1", fundId: OP, amount: "50.00", date: "2026-11-10" },
  { kind: "payment", chargeId: "d1", fundId: OP, amount: "50.00", date: "2026-12-02", method: "check", reference: "1042" },
  { kind: "payment", chargeId: "d2", fundId: OP, amount: "100.00", date: "2026-12-02", method: "check", reference: "1042" },
  { kind: "credit", chargeId: null, fundId: OP, amount: "25.00", date: "2026-12-02", method: "check", reference: "1042" },
  { kind: "credit_applied", chargeId: "r1", fundId: RES, amount: "25.00", date: "2026-12-16" },
  { kind: "credit_applied", chargeId: null, fundId: OP, amount: "-25.00", date: "2026-12-16" },
  { kind: "refund", chargeId: "d2", fundId: OP, amount: "-100.00", date: "2026-12-20", method: "check", reference: "1042" },
  { kind: "payment", chargeId: "r1", fundId: RES, amount: "175.00", date: "2027-01-05" },
];
const build = (over: Partial<Parameters<typeof buildStatement>[0]> = {}) =>
  buildStatement({ charges, allocations, from: "2026-12-01", to: "2026-12-31", operatingFundId: OP, ...over });

describe("buildStatement", () => {
  it("opens with what was owed before `from`", () => {
    expect(build().opening).toBe(5000);
  });

  it("runs the balance line by line, charges before payments on the same day", () => {
    const s = build();
    expect(s.lines.map((l) => [l.date, l.kind, l.amountCents, l.balanceCents])).toEqual([
      ["2026-12-01", "charge", 10000, 15000],
      ["2026-12-02", "payment", -5000, 10000],
      ["2026-12-02", "payment", -10000, 0],
      ["2026-12-02", "credit", -2500, -2500],
      ["2026-12-15", "charge", 20000, 17500],
      ["2026-12-16", "credit_applied", -2500, 15000],
      ["2026-12-16", "credit_applied", 2500, 17500],
      ["2026-12-20", "refund", 10000, 27500],
    ]);
    expect(s.closing).toBe(27500);
  });

  it("shows credit as its own line and both sides of credit applied", () => {
    const labels = build().lines.map((l) => l.label);
    expect(labels).toContain("Check 1042: held as credit");
    expect(labels).toContain("Credit applied to Roof assessment");
    expect(labels).toContain("Credit used");
    expect(labels).toContain("Check 1042 toward November dues");
  });

  it("shows a reversal as a line that raises the balance", () => {
    const refund = build().lines.find((l) => l.kind === "refund")!;
    expect(refund).toMatchObject({ amountCents: 10000, chargeId: "d2", fundId: OP, label: "Reversed: Check 1042 toward December dues" });
  });

  it("subtotals by fund, null fund as Operating, Operating first", () => {
    const s = build();
    expect(s.byFund).toEqual([
      { fundId: OP, openingCents: 5000, chargedCents: 10000, paidCents: 5000, owedCents: 10000 },
      { fundId: RES, openingCents: 0, chargedCents: 20000, paidCents: 2500, owedCents: 17500 },
    ]);
    expect(s.creditCents).toBe(0);
    expect(s.byFund.reduce((t, f) => t + f.owedCents, 0) - s.creditCents).toBe(s.closing);
  });

  it("leaves out canceled charges and anything after `to`", () => {
    const s = build();
    expect(s.lines.some((l) => l.chargeId === "x")).toBe(false);
    expect(s.lines.some((l) => l.date > "2026-12-31")).toBe(false);
  });

  it("holds credit at the end inside the closing balance, never silently", () => {
    const s = build({ to: "2026-12-10" });
    expect(s.creditCents).toBe(2500);
    expect(s.closing).toBe(-2500);
    expect(s.byFund.reduce((t, f) => t + f.owedCents, 0) - s.creditCents).toBe(s.closing);
  });

  it("closes on the opening balance when nothing happened in the period", () => {
    const s = build({ from: "2026-11-20", to: "2026-11-25" });
    expect(s.lines).toEqual([]);
    expect(s.opening).toBe(5000);
    expect(s.closing).toBe(5000);
  });

  it("names the member on each charge when a unit is billed to two", () => {
    const s = buildStatement({
      charges: [
        { id: "a", title: "December dues", amount: 100, memberId: "m1", memberName: "Ana Ruiz", unitId: "u1", dueDate: "2026-12-01" },
        { id: "b", title: "December dues", amount: 100, memberId: "m2", memberName: "Ben Ruiz", unitId: "u1", dueDate: "2026-12-01" },
      ],
      allocations: [{ kind: "payment", chargeId: "b", fundId: OP, amount: 100, date: "2026-12-03" }],
      from: "2026-12-01",
      to: "2026-12-31",
      operatingFundId: OP,
    });
    expect(s.lines.map((l) => l.label)).toEqual([
      "December dues (Ana Ruiz)",
      "December dues (Ben Ruiz)",
      "Payment toward December dues (Ben Ruiz)",
    ]);
    expect(s.closing).toBe(10000);
  });
});

describe("buildStatement and a charge's own amount paid", () => {
  it("shows what the charge says it was paid beyond its allocation rows as a payment, on the day it was paid", () => {
    const s = buildStatement({
      charges: [
        { id: "old", title: "March dues", amount: "100.00", amountPaid: "100.00", paidAt: "2026-03-04T12:00:00Z", dueDate: "2026-03-01", status: "paid" },
        { id: "part", title: "April dues", amount: "100.00", amountPaid: "60.00", dueDate: "2026-04-01", status: "partially_paid" },
      ],
      allocations: [{ kind: "payment", chargeId: "part", fundId: OP, amount: "20.00", date: "2026-04-03" }],
      from: "2026-01-01",
      to: "2026-12-31",
      operatingFundId: OP,
    });
    const paid = s.lines.filter((l) => l.kind === "payment").map((l) => [l.date, l.chargeId, l.amountCents, l.label]);
    expect(paid).toEqual([
      ["2026-03-04", "old", -10000, "Paid toward March dues"],
      ["2026-04-01", "part", -4000, "Paid toward April dues"],
      ["2026-04-03", "part", -2000, "Payment toward April dues"],
    ]);
    // What aging says is owed: 40 on April.
    expect(s.closing).toBe(4000);
    expect(s.byFund).toEqual([{ fundId: OP, openingCents: 0, chargedCents: 20000, paidCents: 16000, owedCents: 4000 }]);
  });

  it("adds nothing when the allocation rows already cover it, or a refund took it back", () => {
    const s = buildStatement({
      charges: [{ id: "c", title: "Dues", amount: "100.00", amountPaid: "0.00", dueDate: "2026-03-01", status: "active" }],
      allocations: [
        { kind: "payment", chargeId: "c", fundId: OP, amount: "100.00", date: "2026-03-02" },
        { kind: "refund", chargeId: "c", fundId: OP, amount: "-100.00", date: "2026-03-09" },
      ],
      from: "2026-01-01",
      to: "2026-12-31",
      operatingFundId: OP,
    });
    expect(s.lines.map((l) => l.kind)).toEqual(["charge", "payment", "refund"]);
    expect(s.closing).toBe(10000);
  });
});

describe("waivers, payments on their way and returns (spec-payments-owner §5.6)", () => {
  const base = { from: "2026-01-01", to: "2026-12-31", operatingFundId: OP };
  const fee: StatementCharge = { id: "f", title: "Late fee", amount: "25.00", dueDate: "2026-12-06", requestType: "late_fee" };

  it("shows a partial waiver as the charge at its first amount and a Waived line; the closing is unchanged", () => {
    const cut = { ...fee, amount: "15.00" };
    const without = buildStatement({ ...base, charges: [cut], allocations: [] });
    const s = buildStatement({ ...base, charges: [cut], allocations: [], waivers: [{ chargeId: "f", amount: "10.00", date: "2026-12-10" }] });
    expect(s.lines.map((l) => [l.kind, l.label, l.amountCents])).toEqual([["charge", "Late fee", 2500], ["waived", "Late fee waived", -1000]]);
    expect(s.closing).toBe(without.closing);
    expect(s.byFund[0]).toMatchObject({ chargedCents: 1500, paidCents: 0, owedCents: 1500 });
  });

  it("shows a fully waived charge, canceled, and takes it all off", () => {
    const gone = { ...fee, status: "canceled" };
    const s = buildStatement({ ...base, charges: [gone], allocations: [], waivers: [{ chargeId: "f", amount: "25.00", date: "2026-12-10", full: true }] });
    expect(s.lines.map((l) => l.amountCents)).toEqual([2500, -2500]);
    expect(s.closing).toBe(buildStatement({ ...base, charges: [gone], allocations: [] }).closing);
  });

  it("leaves the closing alone when a charge is waived after a part payment", () => {
    const paid: AllocRow = { kind: "payment", chargeId: "f", fundId: OP, amount: "10.00", date: "2026-12-07" };
    const partly = { ...fee, amount: "20.00", amountPaid: "10.00" };
    expect(buildStatement({ ...base, charges: [partly], allocations: [paid], waivers: [{ chargeId: "f", amount: "5.00", date: "2026-12-10" }] }).closing).toBe(
      buildStatement({ ...base, charges: [partly], allocations: [paid] }).closing,
    );
    const gone = { ...fee, status: "canceled", amountPaid: "10.00" };
    expect(buildStatement({ ...base, charges: [gone], allocations: [paid], waivers: [{ chargeId: "f", amount: "25.00", date: "2026-12-10", full: true }] }).closing).toBe(
      buildStatement({ ...base, charges: [gone], allocations: [paid] }).closing,
    );
  });

  it("never takes a waiver off before its charge is due", () => {
    const later = { ...fee, amount: "0.00", dueDate: "2027-02-01" };
    const s = buildStatement({ ...base, charges: [later], allocations: [], waivers: [{ chargeId: "f", amount: "25.00", date: "2026-12-10" }] });
    expect(s.closing).toBe(0);
  });

  it("shows a payment on its way without moving the balance", () => {
    const s = buildStatement({ ...base, charges: [fee], allocations: [], pending: [{ transactionId: "t", date: "2026-12-08", amount: "25.00", chargeIds: ["f"] }] });
    expect(s.lines[1]).toMatchObject({ status: "on_its_way", amountCents: 0, pendingCents: 2500, balanceCents: 2500 });
    expect(s.closing).toBe(2500);
  });

  it("marks a returned bank payment and puts the money back", () => {
    const s = buildStatement({
      ...base,
      charges: [fee],
      allocations: [
        { kind: "payment", chargeId: "f", fundId: OP, amount: "25.00", date: "2026-12-07", transactionId: "t" },
        { kind: "refund", chargeId: "f", fundId: OP, amount: "-25.00", date: "2026-12-09", transactionId: "t", refundRef: "fail:pi_1" },
      ],
    });
    expect(s.lines.at(-1)).toMatchObject({ kind: "refund", status: "returned", amountCents: 2500 });
    expect(s.closing).toBe(2500);
  });

  it("names interest after the charge it accrued on, and costs by their title; both are charges", () => {
    const s = buildStatement({
      ...base,
      charges: [
        { id: "d", title: "December dues", amount: "100.00", dueDate: "2026-12-01" },
        { id: "i", title: "Interest", amount: "1.50", dueDate: "2026-12-31", requestType: "interest", source: "interest", sourceId: "d" },
        { id: "c", title: "Attorney's fees", amount: "50.00", dueDate: "2026-12-31", requestType: "collection_cost" },
      ],
      allocations: [],
    });
    expect(s.lines.map((l) => [l.label, l.chargeKind])).toEqual([["December dues", "charge"], ["Interest · December dues", "interest"], ["Attorney's fees", "collection_cost"]]);
    expect(s.closing).toBe(15150);
  });
});
