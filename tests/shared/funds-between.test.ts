import { describe, expect, it } from "vitest";
import { fundLoans, proposalFor, wrongAccountLines, type BetweenTransferRow } from "#core/shared/funds/between-funds";

const sumNet = (net: Map<string, number>) => [...net.values()].reduce((a, b) => a + b, 0);

describe("wrongAccountLines", () => {
  const accounts = [
    { id: "acc-op", fund: null },
    { id: "acc-res", fund: { id: "res" } },
  ];
  const allocations = [
    // A payment split across funds that landed in Operating's account.
    { fund: "sa", kind: "payment", amount: 150, date: "2026-11-01", account: "acc-op" },
    { fund: "res", kind: "payment", amount: "200.50", date: "2026-11-01", account: "acc-op" },
    // Operating money that landed in the reserve account.
    { fund: "op", kind: "payment", amount: 40, date: "2026-11-02", account: { id: "acc-res" } },
    { fund: "sa", kind: "payment", amount: 10, date: "2026-11-03", account: "acc-res" },
  ];

  it("one line per holder and owner, netted per pair, and the net sums to zero", () => {
    const { lines, net } = wrongAccountLines({ loans: [], operatingFundId: "op", accounts, allocations, transfers: [] });
    expect(lines).toEqual([
      { holder: "op", owner: "sa", amountCents: 15000, coveredCents: 0, uncoveredCents: 15000 },
      { holder: "op", owner: "res", amountCents: 16050, coveredCents: 0, uncoveredCents: 16050 },
      { holder: "res", owner: "sa", amountCents: 1000, coveredCents: 0, uncoveredCents: 1000 },
    ]);
    expect(net.get("op")).toBe(-31050);
    expect(net.get("sa")).toBe(16000);
    expect(net.get("res")).toBe(15050);
    expect(sumNet(net)).toBe(0);
  });

  it("a proposed or approved bank move covers its line; rejected, void and fund moves do not", () => {
    const transfers: BetweenTransferRow[] = [
      { id: "t1", kind: "bank_move", from_fund: "op", to_fund: "sa", amount: 100, status: "proposed" },
      { id: "t2", kind: "bank_move", from_fund: { id: "op" }, to_fund: "res", amount: 500, status: "approved", from_account: "acc-op", to_account: "acc-res" },
      { id: "t3", kind: "bank_move", from_fund: "op", to_fund: "sa", amount: 20, status: "rejected" },
      { id: "t4", kind: "fund_move", from_fund: "op", to_fund: "sa", amount: 20, status: "proposed" },
      { id: "t5", kind: "bank_move", from_fund: "sa", to_fund: "op", amount: 7, status: "void" },
    ];
    const { lines, net } = wrongAccountLines({ loans: [], operatingFundId: "op", accounts, allocations, transfers });
    expect(lines[0]).toMatchObject({ holder: "op", owner: "sa", coveredCents: 10000, uncoveredCents: 5000 });
    // Covered is capped at the line.
    expect(lines[1]).toMatchObject({ holder: "op", owner: "res", coveredCents: 16050, uncoveredCents: 0 });
    expect(proposalFor(lines[0]!)).toEqual({ kind: "bank_move", from_fund: "op", to_fund: "sa", amount: 50 });
    expect(proposalFor(lines[1]!)).toBeNull();
    // Pending moves change nothing yet.
    expect(sumNet(net)).toBe(0);
    expect(net.get("op")).toBe(-31050);
  });

  it("a pending move the wrong way covers nothing", () => {
    const { lines } = wrongAccountLines({ loans: [],
      operatingFundId: "op", accounts, allocations,
      transfers: [{ kind: "bank_move", from_fund: "sa", to_fund: "op", amount: 150, status: "proposed" }],
    });
    expect(lines[0]).toMatchObject({ holder: "op", owner: "sa", coveredCents: 0 });
  });

  it("a finished transfer clears the line", () => {
    const transfers: BetweenTransferRow[] = [
      { id: "t1", kind: "bank_move", from_fund: "op", to_fund: "sa", amount: 150, status: "done", date: "2026-11-05" },
    ];
    const { lines, net } = wrongAccountLines({ loans: [], operatingFundId: "op", accounts, allocations, transfers });
    expect(lines.find((l) => l.owner === "sa" && l.holder === "op")).toBeUndefined();
    expect(sumNet(net)).toBe(0);
    expect(net.get("sa")).toBe(1000);
  });

  it("nothing held for another fund: no lines, empty net", () => {
    const r = wrongAccountLines({ loans: [], operatingFundId: "op", allocations: [{ fund: "op", kind: "payment", amount: 50 }], transfers: [] });
    expect(r.lines).toEqual([]);
    expect(sumNet(r.net)).toBe(0);
  });
});

describe("fundLoans", () => {
  const loan = (over: Partial<BetweenTransferRow> = {}): BetweenTransferRow => ({
    id: "L1", kind: "fund_move", is_loan: true, from_fund: "res", to_fund: "op", amount: 1000,
    status: "done", date: "2026-06-01", repay_by: "2026-12-01", ...over,
  });
  const repay = (id: string, amount: number, over: Partial<BetweenTransferRow> = {}): BetweenTransferRow => ({
    id, kind: "fund_move", from_fund: "op", to_fund: "res", amount, status: "done", repays: "L1", ...over,
  });

  it("repaid, outstanding, pending and overdue", () => {
    const r = fundLoans([
      loan(),
      repay("R1", 300),
      repay("R2", 200, { repays: { id: "L1" }, from_fund: { id: "op" } }),
      repay("R3", 100, { status: "proposed" }),
      repay("R4", 50, { status: "rejected" }),
    ], "2026-12-20");
    expect(r.loans).toEqual([{
      id: "L1", lender: "res", borrower: "op", amountCents: 100000, date: "2026-06-01", repayBy: "2026-12-01",
      repaidCents: 50000, excessCents: 0, outstandingCents: 50000, pendingCents: 10000, overdue: true,
    }]);
    expect(r.owed).toEqual([{ from: "op", to: "res", amountCents: 50000 }]);
    expect(r.strayRepayments).toEqual([]);
  });

  it("not overdue on or before the repay-by date, nor when repaid", () => {
    expect(fundLoans([loan()], "2026-12-01").loans[0]!.overdue).toBe(false);
    expect(fundLoans([loan(), repay("R1", 1000)], "2027-01-01").loans[0]!.overdue).toBe(false);
    expect(fundLoans([loan({ repay_by: null })], "2030-01-01").loans[0]!.overdue).toBe(false);
  });

  it("a repayment past the balance is capped and the rest shown as excess", () => {
    const r = fundLoans([loan(), repay("R1", 800), repay("R2", 500)], "2026-07-01");
    expect(r.loans[0]).toMatchObject({ repaidCents: 100000, excessCents: 30000, outstandingCents: 0 });
    expect(r.owed).toEqual([]);
  });

  it("repayments that point elsewhere or go the wrong way pay nothing and are listed", () => {
    const r = fundLoans([
      loan(),
      loan({ id: "L2", status: "proposed" }),
      { id: "F1", kind: "fund_move", from_fund: "res", to_fund: "op", amount: 10, status: "done" },
      repay("S1", 100, { repays: "nope" }),
      repay("S2", 100, { repays: "L2" }),
      repay("S3", 100, { repays: "F1" }),
      repay("S4", 100, { from_fund: "res", to_fund: "op" }),
      repay("S5", 100, { from_fund: "sa" }),
      repay("S6", 100, { kind: "bank_move" }),
      repay("S7", 100, { status: "void" }),
    ], "2026-07-01");
    expect(r.loans.map((l) => l.id)).toEqual(["L1"]);
    expect(r.loans[0]).toMatchObject({ repaidCents: 0, outstandingCents: 100000 });
    expect(r.strayRepayments).toEqual(["S1", "S2", "S3", "S4", "S5", "S6"]);
  });

  it("only done fund-move loans count", () => {
    const r = fundLoans([loan({ kind: "bank_move" }), loan({ id: "L3", is_loan: false }), loan({ id: "L4", status: "approved" })], "2026-07-01");
    expect(r.loans).toEqual([]);
  });

  it("totals are netted per pair of funds", () => {
    const r = fundLoans([
      loan(),
      loan({ id: "L2", amount: 250 }),
      loan({ id: "L3", from_fund: "op", to_fund: "res", amount: 400 }),
      loan({ id: "L4", from_fund: { id: "sa" }, to_fund: "op", amount: "75.25" }),
    ], "2026-07-01");
    expect(r.owed).toEqual([
      { from: "op", to: "res", amountCents: 85000 },
      { from: "op", to: "sa", amountCents: 7525 },
    ]);
  });
});
