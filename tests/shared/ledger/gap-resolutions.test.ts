/** The five spec gaps, resolved 2026-12-22 (plan §7 calls 14 to 19). */
import { describe, expect, it } from "vitest";
import { lockedPeriodProblem, postL11Refund, postL13DisputeLost, postL20FundMove, postL21BankMove, postL22Loan, postL30CreditToOwners, makeEntry } from "#core/shared/ledger/rules";
import { c, ctx, expectBalanced, expectTable, OPB, RSB } from "./helpers";

const SAB = { id: "SAB", fund: "SA" };

describe("gap resolutions", () => {
  it("L20 with a bank that is neither fund's own: SA's money in OPB moves to RS's RSB", () => {
    const e = postL20FundMove({ id: "t", done_on: "2026-06-01", from_fund: "SA", to_fund: "RS", amount_cents: c(100), from_bank: OPB, to_bank: RSB, money_moved: true }, ctx);
    expectBalanced(e);
    expectTable(e, [["SA", "3100", 100], ["SA", "1200", -100], ["OP", "2200", 100], ["OP", "1000", -100], ["RS", "1000", 100], ["RS", "3100", -100]]);
  });

  it("L21 between two banks of other funds settles through the owner's claims", () => {
    const e = postL21BankMove({ id: "t", done_on: "2026-06-01", fund: "SA", amount_cents: c(50), from_bank: OPB, to_bank: RSB }, ctx);
    expectBalanced(e);
  });

  it("L22 loan with a bank belonging to neither fund", () => {
    const e = postL22Loan({ id: "t", done_on: "2026-06-01", lender: "SA", borrower: "RS", amount_cents: c(70), is_repayment: false, money_in_borrowers_bank: false, lender_bank: OPB, borrower_bank: SAB }, ctx);
    expectBalanced(e);
  });

  it("L30 credit to owners, from Operating's bank and from the closing fund's own bank", () => {
    const credits = [{ member: "m1", amount_cents: c(250) }, { member: "m2", amount_cents: c(150) }];
    const inOp = postL30CreditToOwners({ fund: "SA", date: "2026-06-30" }, OPB, credits, ctx);
    expectBalanced(inOp);
    expectTable(inOp, [["SA", "3200", 400], ["SA", "1200", -400], ["OP", "2200", 400], ["OP", "2100", -400]]);
    const inOwn = postL30CreditToOwners({ fund: "SA", date: "2026-06-30" }, SAB, credits, ctx);
    expectBalanced(inOwn);
    expectTable(inOwn, [["SA", "3200", 400], ["SA", "2200", -400], ["OP", "1200", 400], ["OP", "2100", -400]]);
    expect(() => postL30CreditToOwners({ fund: "SA", date: "2026-06-30" }, RSB, credits, ctx)).toThrow(/third fund/);
  });

  it("L11 and L13 give paid-ahead money back to 2100 with its charge", () => {
    const refund = postL11Refund({ id: "r", refunded_on: "2026-06-01" }, { account: "1060" }, [{ refunded_kind: "payment", fund: "OP", amount_cents: c(340), member: "m1", charge: "c1", charge_due_posted: false }], {}, ctx);
    expectBalanced(refund);
    expect(refund.lines.find((l) => l.account === "2100")).toMatchObject({ amount_cents: c(340), charge: "c1" });
    const lost = postL13DisputeLost(
      { id: "t" },
      "2026-06-02",
      [
        { kind: "payment", fund: "OP", amount_cents: c(340), member: "m1", charge: "c1", charge_due_posted: false },
        { kind: "credit", fund: "OP", amount_cents: c(60), member: "m1" },
      ],
      ctx,
    );
    expectBalanced(lost);
    expect(lost.lines.filter((l) => l.account === "2100")).toHaveLength(2);
  });

  it("the closing entry may be dated in a signed-off month; an event may not", () => {
    const locked = new Set(["2026-12"]);
    const e = makeEntry({ rule: "L34", kind: "closing", source_collection: null, source_id: null, source_key: "L34:x", entry_date: "2026-12-31" }, []);
    expect(lockedPeriodProblem(e, locked)).toBeNull();
    expect(lockedPeriodProblem({ ...e, kind: "event" }, locked)?.code).toBe("locked_period");
  });
});
