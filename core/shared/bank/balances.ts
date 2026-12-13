/**
 * Bank balances beside fund balances (docs/spec-bank-accounts.md §5, Q7).
 * Pure. Cents inside and out; rows come as Directus returns them (dollars).
 *
 * - `balanceTrend`: past balances, walked back from the current one through
 *   the feed (no history table). Pending and removed rows are left out.
 * - `fundVsBank`: each fund's balance beside what its accounts hold, plan §5's
 *   "the report says so". An account with a null fund holds Operating; hidden
 *   and disconnected accounts, accounts kept from uploaded statements
 *   (`statements`), and accounts with no synced balance, count nothing.
 */
import { cents } from "../money/charge-corrections";
import { daysBetween, refId, type FeedRow } from "./pairing";

const addDays = (d: string, n: number) => {
  const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, (dd ?? 1) + n)).toISOString().slice(0, 10);
};

/**
 * `days` end-of-day balances, oldest first, the last on the date of `at`
 * (the current balance). `rows` are the account's feed rows.
 */
export function balanceTrend(
  account: { currentCents: number; at: string },
  rows: readonly Pick<FeedRow, "amount" | "date" | "pending" | "removed_at">[],
  days: number,
): Array<{ date: string; cents: number }> {
  if (!(days > 0)) return [];
  const end = String(account.at).slice(0, 10);
  // Net movement per day after the first day shown, up to and including `end`.
  const net = new Map<number, number>();
  for (const r of rows) {
    if (r.pending || r.removed_at) continue;
    const back = daysBetween(r.date, end); // 0 = on `end`
    if (back < 0 || back >= days) continue;
    net.set(back, (net.get(back) ?? 0) + cents(r.amount));
  }
  const out: Array<{ date: string; cents: number }> = [];
  let bal = account.currentCents;
  for (let back = 0; back < days; back++) {
    out.push({ date: addDays(end, -back), cents: bal });
    bal -= net.get(back) ?? 0;
  }
  return out.reverse();
}

export interface FundVsBank {
  fundId: string;
  fundCents: number;
  bankCents: number;
  differenceCents: number;
}

/**
 * Per fund: its balance (dollars, as `fundBalances` gives it), what its
 * accounts hold, and the bank less the fund. `operatingFundId` is where an
 * account with a null fund goes; omitted, the fund of kind `operating`.
 */
export function fundVsBank(
  fundBalances: ReadonlyArray<{ fundId: string; balance: number; kind?: string }>,
  accounts: ReadonlyArray<{ id: string; fund: string | { id: string } | null; status?: string | null; balance_current?: unknown }>,
  opts?: { operatingFundId?: string | null },
): FundVsBank[] {
  const op = opts?.operatingFundId ?? fundBalances.find((f) => f.kind === "operating")?.fundId ?? null;
  const bank = new Map<string, number>();
  for (const a of accounts) {
    if (a.status === "hidden" || a.status === "disconnected" || a.status === "statements") continue;
    if (a.balance_current == null || a.balance_current === "") continue;
    const fund = refId(a.fund) ?? op;
    if (!fund) continue;
    bank.set(fund, (bank.get(fund) ?? 0) + cents(a.balance_current));
  }
  return fundBalances.map((f) => {
    const fundCents = cents(f.balance);
    const bankCents = bank.get(f.fundId) ?? 0;
    return { fundId: f.fundId, fundCents, bankCents, differenceCents: bankCents - fundCents };
  });
}
