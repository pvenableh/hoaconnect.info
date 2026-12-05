/**
 * What the bank feed knows about closed deposits, for Receivables › Deposits
 * (docs/spec-bank-accounts.md §6): the feed row a deposit was matched to, and
 * the candidate waiting for a person to confirm. Read quietly: the feed is off
 * before the bank schema is applied, below Track, and closed to some callers,
 * and a deposit list must never fail because of that. Every failure is "no
 * hints".
 */
import type { BankRow, DepositProposal, MatchesAnswer } from "./bank";

export interface DepositHints {
  /** Deposit id → the feed row it was found on. */
  seen: Record<string, { accountName: string | null; date: string | null }>;
  /** Deposit id → the proposed row. */
  candidates: Record<string, DepositProposal>;
  canMatch: boolean;
}

export const NO_HINTS: DepositHints = { seen: {}, candidates: {}, canMatch: false };

export async function loadDepositHints(orgId: string): Promise<DepositHints> {
  try {
    const m = await $fetch<MatchesAnswer>("/api/org/bank/matches", { query: { orgId } });
    const candidates: DepositHints["candidates"] = {};
    for (const p of m.deposits ?? []) candidates[p.deposit.id] = p;
    const seen: DepositHints["seen"] = {};
    // The matched rows are the feed's: only the books view may read them.
    if (m.viewer?.books) {
      const t = await $fetch<{ transactions: Array<BankRow & { deposit?: string | null }> }>("/api/org/bank/transactions", {
        query: { orgId, match_kind: "deposit", limit: 200 },
      }).catch(() => ({ transactions: [] as Array<BankRow & { deposit?: string | null }> }));
      for (const r of t.transactions) if (r.deposit) seen[r.deposit] = { accountName: r.accountName ?? null, date: r.date };
    }
    return { seen, candidates, canMatch: m.viewer?.canMatchDeposits === true };
  } catch {
    return NO_HINTS;
  }
}
