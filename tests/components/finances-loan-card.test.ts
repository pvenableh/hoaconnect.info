/** The loan card's words (docs/plan-loan-tracking.md §6.1, the mockup). */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { computed } from "vue";
import LoanCard from "~/components/Finances/Loan/LoanCard.vue";

Object.assign(globalThis, { computed });

const loan = {
  title: "Roof loan", purpose: "Replaced the roof", lender: null, owed: 43013689, borrowed: 55000000, repaid: 11986311, rate: 6.5,
  next: { due: "2027-08-01", total: 506712 }, paidOffBy: { date: "2037-01-01", lastPayment: null }, interestThisYear: 1760773, problems: [],
  check: { state: "differs", date: "2027-07-31", lenderOwed: 43013689, difference: 326597 },
};

describe("LoanCard", () => {
  it("says what is owed, what comes next and how far the lender's figure is", () => {
    const text = mount(LoanCard, { props: { loan: loan as never } }).text();
    expect(text).toContain("$430,136.89 owed");
    expect(text).toContain("$119,863.11 repaid of $550,000 borrowed");
    expect(text).toContain("6.50% · Next payment $5,067.12 on Aug 1, 2027 · Paid off by Jan 1, 2037");
    expect(text).toContain("Your records say $433,402.86. $3,265.97 apart.");
  });

  it("says when what is owed is not known, never $0", () => {
    const text = mount(LoanCard, { props: { loan: { ...loan, owed: null, borrowed: 0, check: null } as never } }).text();
    expect(text).toContain("Owed: not known yet");
    expect(text).not.toContain("$0 owed");
  });
});
