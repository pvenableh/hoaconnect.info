/**
 * A move between two banks that is not a move between two funds (plan
 * payments-easy 8.3). I Moved It (docs/spec-fund-routing.md §6) records the
 * board moving a fund's share from the operating bank to the fund's own bank.
 * That money was the fund's from the day it was allocated, so the row settles
 * "Operating holds $X for Reserve" (`dueBetweenFunds` reads every done
 * transfer that way) and must not move a fund balance again.
 *
 * `fund_transfers` has no field that says so (no schema change, Peter
 * 2026-12-14): the row is known by the sentence I Moved It writes as its
 * reason, and only I Moved It writes it. A transfer proposed by hand, a bank
 * pair and the demo's monthly reserve contribution still move balances.
 */

/** How I Moved It's reason ends: "… Moved at the bank Dec 9." */
export const movedAtBankSentence = (day: string): string => `Moved at the bank ${day}.`;

const MOVED_AT_BANK = /(^|\.\s)Moved at the bank [A-Z][a-z]{2} \d{1,2}\.$/;

/** True for a row I Moved It wrote: a bank move only, outside fund balances. */
export function isBankMove(t: { source?: string | null; reason?: string | null }): boolean {
  if (t.source === "bank_pair") return false;
  return MOVED_AT_BANK.test(String(t.reason ?? "").trim());
}
