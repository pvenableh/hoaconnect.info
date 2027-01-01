/**
 * The loan cards and the not-counted line on Finances (docs/plan-loan-tracking.md
 * §6.1, §6.2, LN.6). §2's example on Jul 31, 2027.
 */
import { describe, it, expect } from "vitest";
import { financeLoans } from "#core/server/utils/finance-loans";
import { loanFigures } from "#core/shared/loans/view";

const line = (id: string, date: string, amount: number, kind: string, category: string | null = null) => ({ id, loan: "l-1", row: { id: `row-${id}`, date }, amount: -amount, kind, category, confirmed_by: "u-9", suggested_reason: null });
const read = () => ({
  loans: [{ id: "l-1", title: "Roof loan", purpose: "Replaced the roof", lender: { company: "First Harbor Bank", name: null }, fund: "f-res", credit_limit: "600000.00", opening_owed: null, opening_owed_on: null, owner_visible: true, status: "active", start_date: "2026-03-03" }],
  loanTerms: [{ loan: "l-1", from_date: "2027-01-01", rate: 6.5, pays: "equal", payment: "6245.14", first_due: "2027-02-01", last_due: "2037-01-01", final_payment: null, day_count: "month", schedule: null }],
  loanEntries: [
    { id: "e-1", loan: { id: "l-1" }, kind: "draw", date: "2026-03-03", principal: "400000.00", voided_at: null },
    { id: "e-2", loan: { id: "l-1" }, kind: "statement", date: "2027-07-31", lender_owed: "396000.00", voided_at: null },
    { id: "e-3", loan: { id: "l-1" }, kind: "payment", date: "2027-06-01", principal: "999.00", interest: "1.00", voided_at: "2027-06-02" },
  ],
  loanLines: [
    line("p1", "2027-02-01", 1000, "loan_principal"),
    line("i1", "2027-02-01", 300, "expense", "loan_interest"),
    line("p2", "2027-06-01", 2000, "loan_principal"),
    line("i2", "2027-06-01", 200, "expense", "loan_interest"),
  ],
});
const months = Array.from({ length: 12 }, (_, i) => ({ month: `2027-${String(i + 1).padStart(2, "0")}`, source: i < 7 ? "statements" : null }));
const ask = (over: Partial<Parameters<typeof financeLoans>[0]> = {}, data: ReturnType<typeof read> = read()) =>
  financeLoans({
    viewer: "board", read: data, funds: [{ id: "f-op", owner_visible: true }, { id: "f-res", owner_visible: true }], operatingFundId: "f-op", fund: null, ownersSeeVendors: false,
    today: "2027-07-31", year: 2027, yearLabel: "2027", startMonth: 1, booksStart: "2028-01-01", shared: new Set(months.slice(0, 4).map((m) => m.month)), period: { start: "2027-01-01", end: "2027-07-31" }, months, ...over,
  });

describe("financeLoans", () => {
  it("gives the board the loan page's own figures", () => {
    const data = read();
    const card = ask({}, data).loans![0]!;
    const page = loanFigures({ loan: data.loans[0], terms: data.loanTerms, entries: data.loanEntries, lines: data.loanLines.map((l) => ({ ...l, row: l.row.id, date: l.row.date })), today: "2027-07-31" });
    for (const key of ["owed", "borrowed", "repaid", "rate", "next", "paidOffBy", "check"] as const) expect(card[key]).toEqual(page[key]);
    expect(card).toMatchObject({ id: "l-1", owed: 39700000, interestThisYear: 50000, interestLabel: "Interest paid this year", lender: { name: "First Harbor Bank" } });
    expect(card.check?.state).toBe("differs");
    expect(ask().loanPrincipal).toBe(3000);
  });

  it("names a fiscal year, and leaves out a row that was taken back", () => {
    expect(ask({ startMonth: 7, yearLabel: "2026-27" }).loans![0]!.interestLabel).toBe("Interest paid in 2026-27");
    const data = read();
    Object.assign(data.loanLines[2]!.row, { removed_at: "2027-06-09" });
    Object.assign(data.loanLines[3]!.row, { removed_at: "2027-06-09" });
    expect(ask({}, data).loans![0]).toMatchObject({ owed: 39900000, interestThisYear: 30000 });
    expect(ask({}, data).loanPrincipal).toBe(1000);
  });

  it("gives an owner no id, lender, check or warning, and stops at the shared months", () => {
    const answer = ask({ viewer: "owner" });
    const card = answer.loans![0]!;
    expect(Object.keys(card).sort()).toEqual(["borrowed", "check", "interestLabel", "interestThisYear", "lender", "next", "owed", "paidOffBy", "problems", "purpose", "rate", "repaid", "title"]);
    expect(card).toMatchObject({ lender: null, check: null, problems: [], owed: 39700000, interestThisYear: 30000, interestLabel: "Interest paid in Jan to Apr 2027, the months shared" });
    expect(answer.loanPrincipal).toBe(1000);
    expect(ask({ viewer: "owner", ownersSeeVendors: true }).loans![0]!.lender).toEqual({ name: "First Harbor Bank" });
    expect(ask({ viewer: "owner", shared: new Set() }).loans![0]!.interestThisYear).toBeNull();
    expect(JSON.stringify(answer)).not.toMatch(/l-1|e-1|row-|u-9|f-res/);
  });

  it("gives an owner nothing for a loan not switched on or in a hidden fund", () => {
    const off = read();
    off.loans[0]!.owner_visible = false;
    expect(ask({ viewer: "owner" }, off)).toEqual({});
    expect(ask({ viewer: "owner", funds: [{ id: "f-res", owner_visible: false }] })).toEqual({});
  });

  it("adds nothing with no loan, and follows the fund picked", () => {
    expect(ask({}, { loans: [], loanTerms: [], loanEntries: [], loanLines: [] })).toEqual({});
    expect(ask({ fund: "f-op" })).toEqual({});
  });

  it("leaves typed months out of the not-counted line, and a paid-off loan has no card", () => {
    expect(ask({ months: months.map((m) => (m.month === "2027-06" ? { ...m, source: "typed" } : m)) }).loanPrincipal).toBe(1000);
    const paid = read();
    paid.loans[0]!.status = "paid_off";
    expect(ask({}, paid)).toEqual({ loanPrincipal: 3000 });
  });
});
