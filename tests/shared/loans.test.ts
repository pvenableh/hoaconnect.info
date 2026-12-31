/**
 * Loan arithmetic (docs/plan-loan-tracking.md §2, §5.1 to §5.3), on the made-up
 * Palm Court roof loan.
 */
import { describe, it, expect } from "vitest";
import { addMonths } from "#core/shared/loans/days";
import { interestFor, levelPayment, splitPayment } from "#core/shared/loans/interest";
import { lenderCheck } from "#core/shared/loans/lender-check";
import { loanMovements, owedOn } from "#core/shared/loans/owed";
import { outlook } from "#core/shared/loans/payoff";
import type { LoanTerms, Movement } from "#core/shared/loans/types";

const $ = (dollars: number) => Math.round(dollars * 100);

const interestOnly: LoanTerms = { from: "2026-03-03", rate: 7, pays: "interest_only", firstDue: "2026-04-01", lastDue: "2027-01-01" };
const equal: LoanTerms = { from: "2027-01-01", rate: 6.5, pays: "equal", payment: $(6245.14), firstDue: "2027-02-01", lastDue: "2037-01-01" };
const reset: LoanTerms = { ...equal, from: "2027-07-15", payment: $(5067.12), firstDue: "2027-08-01" };
const draws: Movement[] = [
  { date: "2026-03-03", kind: "draw", cents: $(400_000) },
  { date: "2026-06-10", kind: "draw", cents: $(150_000) },
];
const facts = { creditLimit: $(600_000) };
const owed = (movements: Movement[], day: string) => owedOn(facts, movements, day).owed;

/** Every payment from Feb 1 to Jul 1, 2027, split in order. */
function sixPayments() {
  const movements = [...draws];
  const splits = [];
  for (let n = 0; n < 6; n++) {
    const date = addMonths("2027-02-01", n);
    const split = splitPayment({ date, amount: equal.payment!, terms: [interestOnly, equal], facts, movements });
    if (!split.split) throw new Error(`${date}: ${split.reason}`);
    splits.push(split);
    movements.push({ date, kind: "principal", cents: split.principal });
  }
  return { movements, splits };
}

describe("the Palm Court roof loan", () => {
  it("owes each draw as it is taken, with what is left of the limit", () => {
    expect(owed(draws, "2026-03-03")).toBe($(400_000));
    expect(owed(draws, "2026-06-10")).toBe($(550_000));
    expect(owedOn(facts, draws, "2026-12-31").stillToDraw).toBe($(50_000));
  });

  it("takes interest only, and nothing off what is owed, to Jan 1, 2027", () => {
    for (const date of ["2026-07-01", "2027-01-01"]) {
      const split = splitPayment({ date, amount: $(3208.33), terms: [interestOnly, equal], facts, movements: draws });
      expect(split).toMatchObject({ split: true, interest: $(3208.33), principal: 0 });
    }
    expect(owed(draws, "2027-01-01")).toBe($(550_000));
  });

  it("makes the equal payment the lender set", () => {
    expect(levelPayment($(550_000), 6.5, 120)).toBe($(6245.14));
    expect(levelPayment($(430_136.89), 6.5, 114)).toBe($(5067.12));
  });

  it("splits Feb 1, and owes $530,136.89 after the sixth payment", () => {
    const { movements, splits } = sixPayments();
    expect(splits[0]).toMatchObject({ interest: $(2979.17), principal: $(3265.97), source: "worked_out", rate: 6.5 });
    expect(owed(movements, "2027-02-01")).toBe($(546_734.03));
    expect(owed(movements, "2027-07-01")).toBe($(530_136.89));
    for (const s of splits) expect(s.interest + s.principal).toBe(equal.payment);
  });

  it("owes $430,136.89 after the early paydown, and splits the reset payment", () => {
    const { movements } = sixPayments();
    movements.push({ date: "2027-07-15", kind: "principal", cents: $(100_000) });
    expect(owed(movements, "2027-07-15")).toBe($(430_136.89));
    const split = splitPayment({ date: "2027-08-02", amount: $(5067.12), terms: [interestOnly, equal, reset], facts, movements });
    expect(split).toMatchObject({ split: true, due: "2027-08-01", interest: $(2329.91), principal: $(2737.21) });
  });

  it("is paid off by Jan 1, 2037, the last payment ending at exactly 0", () => {
    const o = outlook([interestOnly, equal], $(550_000), "2027-01-02");
    expect(o.next).toEqual({ due: "2027-02-01", total: $(6245.14), interest: $(2979.17), principal: $(3265.97) });
    expect(o.payments).toHaveLength(120);
    expect(o.paidOffBy).toEqual({ date: "2037-01-01", lastPayment: null });
    expect(o.payments.reduce((s, p) => s + p.principal!, 0)).toBe($(550_000));
    for (const p of o.payments) expect(p.interest! + p.principal!).toBe(p.total);
    expect(o.interestLeft).toBe(o.payments.reduce((s, p) => s + p.total!, 0) - $(550_000));
  });

  it("names a large last payment when the payments would not clear it in time", () => {
    const o = outlook([{ ...equal, payment: $(5000) }], $(550_000), "2027-01-02");
    expect(o.paidOffBy?.date).toBe("2037-01-01");
    expect(o.paidOffBy?.lastPayment).toBeGreaterThan($(100_000));
  });
});

describe("splits that are not made", () => {
  const at = (over: Partial<Parameters<typeof splitPayment>[0]>) =>
    splitPayment({ date: "2027-02-01", amount: equal.payment!, terms: [equal], facts, movements: draws, ...over });

  it("leaves an amount that is not the payment", () => {
    expect(at({ amount: $(100_000) })).toEqual({ split: false, reason: "odd_amount", due: "2027-02-01" });
  });

  it("says not known with no terms, no date near a payment, or nothing drawn", () => {
    expect(at({ terms: [] })).toMatchObject({ reason: "not_known" });
    expect(at({ date: "2026-10-01" })).toMatchObject({ reason: "not_known" });
    expect(at({ movements: [] })).toMatchObject({ reason: "not_known" });
  });

  it("takes the lender's own list first", () => {
    const schedule = [{ due: "2027-02-01", interest: $(3000), principal: $(3245.14) }];
    expect(at({ terms: [{ ...equal, schedule }], movements: [] })).toMatchObject({ source: "schedule", interest: $(3000) });
  });
});

describe("day counting", () => {
  const february = { from: "2028-02-01", to: "2028-03-01", rate: 6, balanceOn: () => $(100_000) };

  it("counts 29 days of a leap February", () => {
    expect(interestFor({ ...february, dayCount: "actual_360" })).toBe($(483.33));
    expect(interestFor({ ...february, dayCount: "actual_365" })).toBe($(476.71));
    expect(interestFor({ ...february, dayCount: "month" })).toBe($(500));
  });

  it("counts a draw from its own day", () => {
    const balanceOn = (day: string) => (day < "2028-02-16" ? 0 : $(100_000));
    expect(interestFor({ ...february, balanceOn, dayCount: "actual_360" })).toBe($(233.33));
  });

  it("keeps a 31st after a short month", () => {
    expect([addMonths("2027-01-31", 1), addMonths("2027-01-31", 2)]).toEqual(["2027-02-28", "2027-03-31"]);
  });
});

describe("what is owed", () => {
  it("is not known without a draw or an opening balance, never 0", () => {
    expect(owedOn(facts, [], "2027-01-01").owed).toBeNull();
    expect(owedOn({}, [{ date: "2027-01-01", kind: "principal", cents: 100 }], "2027-02-01").owed).toBeNull();
    expect(owedOn({ openingOwed: $(1) }, [], "2027-01-01").owed).toBeNull();
    expect(outlook([equal], null, "2027-01-02")).toMatchObject({ next: { total: equal.payment, interest: null }, paidOffBy: null, interestLeft: null });
    expect(outlook([interestOnly], $(550_000), "2026-05-01").paidOffBy).toBeNull();
  });

  it("starts from an opening balance and ignores earlier rows", () => {
    const opening = { openingOwed: $(500_000), openingOwedOn: "2026-06-10", creditLimit: $(600_000) };
    const later: Movement = { date: "2026-07-01", kind: "principal", cents: $(1000) };
    expect(owedOn(opening, [...draws, later], "2026-12-31")).toMatchObject({ owed: $(499_000), stillToDraw: null });
    expect(owedOn(opening, draws, "2026-01-01").owed).toBeNull();
  });

  it("shows too much drawn or repaid as a problem", () => {
    expect(owedOn({ creditLimit: $(500_000) }, draws, "2027-01-01").problems).toEqual(["drawn_over_limit"]);
    const over: Movement = { date: "2026-07-01", kind: "principal", cents: $(600_000) };
    expect(owedOn(facts, [...draws, over], "2027-01-01")).toMatchObject({ owed: $(-50_000), problems: ["repaid_more_than_owed"] });
  });

  it("counts confirmed lines and entries not voided, and no statement", () => {
    const movements = loanMovements(
      [
        { kind: "loan_draw", date: "2026-03-03", amount: $(397_500), confirmed: true },
        { kind: "loan_principal", date: "2026-04-01", amount: $(-100), confirmed: false },
        { kind: "expense", date: "2026-04-01", amount: $(-50), confirmed: true },
      ],
      [
        { kind: "added", date: "2026-03-03", fee: $(2500) },
        { kind: "payment", date: "2026-05-01", principal: $(1000), interest: $(20) },
        { kind: "draw", date: "2026-05-01", principal: $(5), voided: true },
        { kind: "statement", date: "2026-05-02", principal: $(9) },
      ],
    );
    expect(owedOn(facts, movements, "2026-12-31").owed).toBe($(399_000));
  });
});

describe("the lender check", () => {
  const base = { unlabelled: 0, needingInterest: 0, payments: [] as Array<{ date: string; principal: number; workedOut: boolean }> };
  const statement = { date: "2027-07-31", owed: $(430_136.89) };

  it("matches to the cent", () => {
    expect(lenderCheck({ ...base, statement, owed: $(430_136.89) })).toMatchObject({ state: "matches", reasons: [] });
  });

  it("says how far apart, with the reasons it can see in order", () => {
    const check = lenderCheck({
      statement,
      owed: $(433_402.86),
      unlabelled: 1,
      needingInterest: 2,
      payments: [{ date: "2027-07-29", principal: $(3265.97), workedOut: true }],
    });
    expect(check).toMatchObject({ state: "differs", difference: $(3265.97) });
    expect(check.reasons).toEqual(["unlabelled_payment", "needs_interest", "payment_near_statement", "one_payments_principal", "worked_out_splits"]);
  });

  it("compares interest for the year when both are there, and says not known otherwise", () => {
    expect(lenderCheck({ ...base, statement: { ...statement, interestYtd: $(100) }, owed: null, interestYtd: $(90) })).toMatchObject({
      state: "not_known",
      interest: { matches: false, difference: $(-10) },
    });
  });
});

describe("the last payment", () => {
  const short: LoanTerms = { from: "2027-01-01", rate: 6, pays: "equal", payment: $(500), firstDue: "2027-02-01", lastDue: "2027-02-01" };
  const movements: Movement[] = [{ date: "2027-01-01", kind: "draw", cents: $(1000) }];

  it("takes what is left, so nothing is owed after it", () => {
    const split = splitPayment({ date: "2027-02-01", amount: $(1005), terms: [short], facts: {}, movements });
    expect(split).toMatchObject({ split: true, principal: $(1000), interest: $(5) });
  });
});
