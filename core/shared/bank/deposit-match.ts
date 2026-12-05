/**
 * Which feed row a closed deposit is (docs/spec-bank-accounts.md §5). Pure.
 * Proposals only, computed on read.
 *
 * A closed deposit, and an inflow that is posted, unmatched and not removed,
 * on the deposit's account (any account when it has none), dated 0 to
 * `windowDays` (5) days after the deposit date. The amount equals the bank
 * total (preferred) or, failing any such row, the payments total. The best
 * candidate wins (bank total first, then the nearest date); a tie gives no
 * proposal, and each row and deposit is in at most one proposal.
 */
import { cents } from "#core/shared/money/charge-corrections";
import { daysBetween, isOpenRow, mutualBest, refId, type FeedRow } from "#core/shared/bank/pairing";

export interface DepositFacts {
  id: string;
  status: string;
  depositDate: string;
  /** The bank's total, when entered. */
  bankCents: number | null;
  /** The payments' total. */
  totalCents: number;
  bankAccount: string | null;
}

export interface DepositProposal {
  transactionId: string;
  depositId: string;
  on: "bank_total" | "payments_total";
  days: number;
}

export function proposeDepositMatches(
  rows: readonly FeedRow[],
  deposits: readonly DepositFacts[],
  opts?: { windowDays?: number },
): DepositProposal[] {
  const windowDays = opts?.windowDays ?? 5;
  const ins = rows.filter(isOpenRow).map((r) => ({ r, c: cents(r.amount), account: refId(r.account) })).filter((x) => x.c > 0);

  const edges: Array<{ a: string; b: string; rank: number; on: DepositProposal["on"]; days: number }> = [];
  for (const d of deposits) {
    if (d.status !== "closed") continue;
    const near = ins
      .filter((x) => !d.bankAccount || x.account === d.bankAccount)
      .map((x) => ({ x, days: daysBetween(d.depositDate, x.r.date) }))
      .filter((n) => n.days >= 0 && n.days <= windowDays);
    const onBank = d.bankCents != null ? near.filter((n) => n.x.c === d.bankCents) : [];
    const on: DepositProposal["on"] = onBank.length ? "bank_total" : "payments_total";
    const pool = onBank.length ? onBank : near.filter((n) => n.x.c === d.totalCents);
    // Bank-total edges rank ahead of payments-total ones for a row two deposits want.
    for (const n of pool) edges.push({ a: d.id, b: n.x.r.id, rank: (on === "bank_total" ? 0 : 1000) + n.days, on, days: n.days });
  }
  return mutualBest(edges).map((e) => ({ transactionId: e.b, depositId: e.a, on: e.on, days: e.days }));
}
