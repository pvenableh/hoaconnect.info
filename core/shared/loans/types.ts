/**
 * The facts loan arithmetic works from (docs/plan-loan-tracking.md §3, §5).
 * Money is whole cents, rates are yearly percents, days are `YYYY-MM-DD`.
 * A missing fact is null, and what depends on it is "not known", never 0.
 */

export type DayCount = "month" | "actual_360" | "actual_365";

export interface ScheduleLine {
  due: string;
  /** Cents. */
  interest: number;
  /** Cents. */
  principal: number;
}

/** One `hoa_loan_terms` row. */
export interface LoanTerms {
  from: string;
  rate: number;
  pays: "interest_only" | "equal" | "none";
  /** The equal payment, as the lender set it. */
  payment?: number | null;
  firstDue?: string | null;
  lastDue?: string | null;
  finalPayment?: number | null;
  dayCount?: DayCount | null;
  schedule?: ScheduleLine[] | null;
}

/**
 * A change to what is owed. `draw` and `added` raise it, `principal` lowers it.
 * `cents` is positive.
 */
export interface Movement {
  date: string;
  kind: "draw" | "added" | "principal";
  cents: number;
}

/** What the loan record says about its balance. */
export interface LoanBalanceFacts {
  openingOwed?: number | null;
  openingOwedOn?: string | null;
  creditLimit?: number | null;
}
