/** The board's words for a loan (docs/plan-loan-tracking.md §6, the mockup). Money arrives in cents. */
import { formatDay } from "#core/shared/ledger/entries";
import type { LoanView } from "#core/server/utils/loans";
import { money } from "~/components/Finances/money";

export const cents = (c: number) => money(c / 100);
export const day = (d: string) => formatDay(d);

export const loanLine = (l: Pick<LoanView, "rate" | "next" | "paidOffBy">): string =>
  [
    l.rate == null ? null : `${l.rate.toFixed(2)}%`,
    l.next?.total != null ? `Next payment ${cents(l.next.total)} on ${day(l.next.due)}` : null,
    l.paidOffBy ? `Paid off by ${day(l.paidOffBy.date)}${l.paidOffBy.lastPayment == null ? "" : `, with a last payment of about ${cents(l.paidOffBy.lastPayment)}`}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

export function checkLine(l: Pick<LoanView, "check">): string | null {
  const c = l.check;
  if (!c || c.state === "not_known" || c.lenderOwed == null) return null;
  if (c.state === "matches") return `Matches the lender on ${day(c.date)}.`;
  return `On ${day(c.date)} the lender says ${cents(c.lenderOwed)}. Your records say ${cents(c.lenderOwed + c.difference!)}. ${cents(Math.abs(c.difference!))} apart.`;
}

export const KIND_WORDS = { draw: "Loan money received", payment: "Payment", early_paydown: "Paid early", added: "Added by the lender", statement: "Lender statement" } as const;
export const FILE_WORDS: Record<string, string> = { agreement: "Agreement", change: "Change", statement: "Lender statement", schedule: "Payment schedule", board_vote: "Board vote", other: "Other" };
export const PAYS_WORDS: Record<string, string> = { equal: "Equal payments", interest_only: "Interest only", none: "Nothing is due yet" };
export const selectClass = "w-full px-3 py-2 border rounded-md bg-background text-sm";
