/**
 * The board's unpaid-bills step at year end (docs/spec-month-close.md §5.1; plan §7 call 10; rule L37). Pure.
 *
 * For a community that keeps its own books: "Did any bills arrive for work done or goods received by December 31
 * that you had not paid by then?" Bills the app can see are suggested; each must be confirmed. The answer is
 * "none" or a list of bills. It becomes one approved adjustment (L37), marked as the board's.
 */
import { EXPENSE_CATEGORY_KEYS } from "../../finance/categories";

export interface UnpaidBill {
  /** One of the twelve expense categories. */
  category: string;
  /** Fund id; null is Operating. */
  fund: string | null;
  amount_cents: number;
  vendor?: string | null;
  vendor_id?: string | null;
  /** The bill's date, on or before the year's last day. */
  bill_date: string;
  memo?: string | null;
  /** An uploaded copy (optional). */
  file?: string | null;
}

export type UnpaidBillsAnswer = { kind: "none" } | { kind: "bills"; bills: readonly UnpaidBill[] };

export interface ExpenseSeen {
  id: string;
  status: string;
  category: string | null;
  fund: string | null;
  amount_cents: number;
  date: string;
  paid_date?: string | null;
  vendor?: string | null;
  vendor_id?: string | null;
}

/** An expense in draft, submitted or approved, dated in the year and not paid, plus January payments to vendors also paid in December. */
export function suggestUnpaidBills(input: { expenses: readonly ExpenseSeen[]; yearStart: string; yearEnd: string; nextYearEnd?: string | null }): Array<UnpaidBill & { source: string; why: string }> {
  const out: Array<UnpaidBill & { source: string; why: string }> = [];
  const decPaidVendors = new Set(input.expenses.filter((e) => e.status === "paid" && e.paid_date && e.paid_date >= input.yearStart && e.paid_date <= input.yearEnd && e.vendor_id).map((e) => e.vendor_id!));
  for (const e of input.expenses) {
    if (["draft", "submitted", "approved"].includes(e.status) && e.date >= input.yearStart && e.date <= input.yearEnd && !e.paid_date) {
      out.push({ category: e.category ?? "other", fund: e.fund, amount_cents: e.amount_cents, vendor: e.vendor ?? null, vendor_id: e.vendor_id ?? null, bill_date: e.date, source: e.id, why: "Entered but not yet paid" });
    } else if (e.status === "paid" && e.paid_date && e.paid_date > input.yearEnd && e.date <= input.yearEnd && e.vendor_id && decPaidVendors.has(e.vendor_id)) {
      out.push({ category: e.category ?? "other", fund: e.fund, amount_cents: e.amount_cents, vendor: e.vendor ?? null, vendor_id: e.vendor_id ?? null, bill_date: e.date, source: e.id, why: "Paid after the year ended, to someone you also paid in it" });
    }
  }
  return out;
}

export function checkUnpaidBills(answer: UnpaidBillsAnswer, yearEnd: string, fundIds: ReadonlySet<string>, operatingFund: string): string[] {
  if (answer.kind === "none") return [];
  const out: string[] = [];
  if (!answer.bills.length) out.push("List at least one bill, or answer that none were unpaid.");
  answer.bills.forEach((b, i) => {
    const n = i + 1;
    if (!(EXPENSE_CATEGORY_KEYS as readonly string[]).includes(b.category)) out.push(`Bill ${n}: choose what it was for.`);
    if (!Number.isInteger(b.amount_cents) || b.amount_cents <= 0) out.push(`Bill ${n}: the amount must be more than zero.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.bill_date) || b.bill_date > yearEnd) out.push(`Bill ${n}: the bill's date must be on or before ${yearEnd}.`);
    if (!fundIds.has(b.fund ?? operatingFund)) out.push(`Bill ${n}: choose one of the community's funds.`);
  });
  return out;
}

/** How the year's `unpaid_bills` field reads (ledger_years.unpaid_bills). */
export function unpaidBillsState(input: { answer: UnpaidBillsAnswer | null; accountantEntered: boolean }): "none" | "entered" | "left_to_accountant" | "not_answered" {
  if (input.answer?.kind === "none") return "none";
  if (input.answer?.kind === "bills") return "entered";
  return input.accountantEntered ? "left_to_accountant" : "not_answered";
}
