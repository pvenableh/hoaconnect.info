/**
 * The records checked against a lender's statement (docs/plan-loan-tracking.md
 * §5.2). Nothing here makes them agree: it says how far apart they are and the
 * likely reasons, in the order the spec lists them.
 */
import { daysBetween } from "./days";

export type CheckReason =
  | "unlabelled_payment"
  | "needs_interest"
  | "payment_near_statement"
  | "one_payments_principal"
  | "worked_out_splits";

export interface LenderCheckInput {
  statement: { date: string; owed: number | null; interestYtd?: number | null };
  /** What the records say was owed that day; null when not known. */
  owed: number | null;
  /** Payments to this lender with no label. */
  unlabelled: number;
  /** Payments waiting for their interest amount. */
  needingInterest: number;
  payments: ReadonlyArray<{ date: string; principal: number; workedOut: boolean }>;
  /** Interest recorded as paid that year, up to the statement's day. */
  interestYtd?: number | null;
}

export interface LenderCheck {
  state: "matches" | "differs" | "not_known";
  /** Records less the lender: above zero, the records owe more. */
  difference: number | null;
  reasons: CheckReason[];
  /** Only when the statement printed interest and the records know theirs. */
  interest: { matches: boolean; difference: number } | null;
}

const NEAR_DAYS = 5;

export function lenderCheck(input: LenderCheckInput): LenderCheck {
  const { statement, owed, payments } = input;
  const interest =
    statement.interestYtd != null && input.interestYtd != null
      ? { matches: input.interestYtd === statement.interestYtd, difference: input.interestYtd - statement.interestYtd }
      : null;
  if (statement.owed == null || owed == null) return { state: "not_known", difference: null, reasons: [], interest };

  const difference = owed - statement.owed;
  if (difference === 0) return { state: "matches", difference, reasons: [], interest };

  const found: Array<[CheckReason, boolean]> = [
    ["unlabelled_payment", input.unlabelled > 0],
    ["needs_interest", input.needingInterest > 0],
    ["payment_near_statement", payments.some((p) => Math.abs(daysBetween(p.date, statement.date)) <= NEAR_DAYS)],
    ["one_payments_principal", payments.some((p) => p.principal === Math.abs(difference))],
    ["worked_out_splits", payments.some((p) => p.workedOut)],
  ];
  return { state: "differs", difference, reasons: found.filter(([, yes]) => yes).map(([reason]) => reason), interest };
}
