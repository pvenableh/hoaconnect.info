/** Loan warnings (docs/plan-loan-tracking.md §7, LN.9): each just before, on and after its limit. */
import { describe, it, expect } from "vitest";
import { loanWarnings, worstWarning, type WarningAccount, type WarningInput } from "#core/shared/loans/warnings";

const account = (over: Partial<WarningAccount> = {}): WarningAccount => ({ name: "Checking ••4417", balance: 10_000_000, asOf: "2027-07-31", lastRow: "2027-07-31", ...over });
const terms = { from: "2027-01-01", rate: 6.5, pays: "equal" as const, payment: 624514, firstDue: "2027-02-01", lastDue: "2037-01-01", dayCount: "month" as const };
const input = (over: Partial<WarningInput> = {}): WarningInput => ({
  today: "2027-07-20", lenderName: "First Harbor Bank", startDate: "2026-03-03", openingOwedOn: null, owed: 53000000, payFrom: "a", autopayRequired: false, drawUntil: null,
  depositRequired: null, depositAccounts: [], depositNote: null, rateIfBroken: null, terms: [terms], accounts: new Map([["a", account()]]),
  payments: [{ date: "2027-07-01", accountId: "a" }], waiting: [], next: null, paidOffBy: null, check: null, ...over,
});
const kinds = (over: Partial<WarningInput> = {}) => loanWarnings(input(over)).map((w) => w.kind);
const deposit = (balance: number, over: Partial<WarningAccount> = {}) => ({ depositRequired: 7_500_000, depositAccounts: ["d"], accounts: new Map([["d", account({ balance, ...over })]]), payFrom: null });

describe("loanWarnings", () => {
  it("is quiet when nothing is wrong", () => expect(kinds()).toEqual([]));

  it("says the deposit is short, close or fine, to the cent", () => {
    expect(kinds(deposit(7_499_999))).toEqual(["deposit_short"]);
    expect(kinds(deposit(7_500_000))).toEqual(["deposit_close"]);
    expect(kinds(deposit(8_250_000))).toEqual(["deposit_close"]);
    expect(kinds(deposit(8_250_001))).toEqual([]);
    expect(loanWarnings(input({ ...deposit(6_120_000), rateIfBroken: "2% more" }))[0]!.words).toBe("You promised to keep $75,000.00 at First Harbor Bank. On Jul 31, 2027 there was $61,200.00, $13,800.00 short. Your rate can go up.");
  });

  it("claims no broken promise from one day where the bank averages", () => {
    const words = loanWarnings(input({ ...deposit(6_120_000), depositNote: "Monthly average", rateIfBroken: "x" }))[0]!.words;
    expect(words).toContain("One day does not show the average");
    expect(words).not.toContain("rate");
  });

  it("can't check an old or missing balance, and never calls it fine", () => {
    // 45 days before Jul 20 is Jun 5.
    expect(kinds(deposit(9_000_000, { asOf: "2027-06-05" }))).toEqual([]);
    expect(kinds(deposit(9_000_000, { asOf: "2027-06-04" }))).toEqual(["cant_check_deposit"]);
    expect(kinds(deposit(9_000_000, { balance: null }))).toEqual(["cant_check_deposit"]);
    expect(kinds({ depositRequired: 100, depositAccounts: [] })).toEqual(["cant_check_deposit"]);
    expect(kinds({ depositRequired: 100, depositAccounts: ["gone"] })).toEqual(["cant_check_deposit"]);
  });

  it("says a payment is not seen 5 days after it was due, when the rows reach that far", () => {
    const at = (today: string, over: Partial<WarningInput> = {}) => kinds({ today, payments: [], accounts: new Map([["a", account({ lastRow: today })]]), ...over });
    expect(at("2027-08-05", { payments: [{ date: "2027-07-01", accountId: "a" }] })).toEqual([]);
    expect(at("2027-08-06", { payments: [{ date: "2027-07-01", accountId: "a" }] })).toEqual(["payment_not_seen"]);
    expect(at("2027-08-07", { payments: [{ date: "2027-08-02", accountId: "a" }] })).toEqual([]);
    expect(at("2027-08-07", { payments: [], waiting: [{ date: "2027-08-02", needsInterest: false }] })).toEqual(["payments_need_work"]);
    expect(kinds({ today: "2027-08-20", payments: [], accounts: new Map([["a", account({ lastRow: "2027-08-05" })]]) })).toEqual([]);
  });

  it("names a payment from another account only where autopay is promised", () => {
    const other = { payments: [{ date: "2027-07-01", accountId: "s" }], accounts: new Map([["a", account()], ["s", account({ name: "Savings ••4410" })]]) };
    expect(kinds(other)).toEqual([]);
    expect(kinds({ ...other, autopayRequired: true })).toEqual(["paid_another_way"]);
    expect(kinds({ autopayRequired: true })).toEqual([]);
  });

  it("says when the next payment is not covered, within 7 days", () => {
    const next = (due: string, balance: number) => ({ next: { due, total: 506712, interest: null, principal: null }, accounts: new Map([["a", account({ balance })]]) });
    expect(kinds(next("2027-07-28", 390000))).toEqual([]);
    expect(kinds(next("2027-07-27", 390000))).toEqual(["not_enough"]);
    expect(kinds(next("2027-07-27", 506712))).toEqual([]);
  });

  it("warns 60 days before the payment changes and before the last day to draw", () => {
    const stage = [{ from: "2026-03-03", rate: 7, pays: "interest_only" as const, firstDue: "2026-04-01", lastDue: "2027-01-01", dayCount: "month" as const }, terms];
    const at = (today: string) => loanWarnings(input({ today, owed: 55000000, terms: stage, payFrom: null, payments: [] }));
    expect(at("2026-11-01")).toEqual([]);
    expect(at("2026-11-02")[0]!.words).toBe("On Jan 1, 2027 the payment goes from about $3,208.33 to $6,245.14.");
    expect(at("2027-01-01")).toEqual([]);
    // 60 days after Jul 20 is Sep 18.
    expect(kinds({ drawUntil: "2027-09-19" })).toEqual([]);
    expect(kinds({ drawUntil: "2027-09-18" })).toEqual(["changing"]);
    expect(kinds({ drawUntil: "2027-07-20" })).toEqual(["changing"]);
    expect(kinds({ drawUntil: "2027-07-19" })).toEqual([]);
  });

  it("orders a short deposit before a lender mismatch, and picks the worst across loans", () => {
    const check = { state: "differs" as const, date: "2027-07-31", lenderOwed: 43013689, difference: 326597, reasons: [], interest: null };
    expect(kinds({ ...deposit(1), check })).toEqual(["deposit_short", "lender_differs"]);
    const loans = [{ warnings: loanWarnings(input({ check })) }, { warnings: loanWarnings(input(deposit(1))) }];
    expect(worstWarning(loans)!.loan).toBe(loans[1]);
    expect(worstWarning([{ warnings: [] }])).toBeNull();
  });
});
