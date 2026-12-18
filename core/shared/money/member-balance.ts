// What a member owes, from the charges themselves. `hoa_members.outstanding_balance`
// is never written, so every reader derives the figure from open `payment_requests`
// (`amount_remaining`) — the same source the Units page uses (`owedByUnit`).
// Unapplied credit (`payment_allocations` rows with no charge) comes off it, so a
// balance can read negative: "Credit $X".

import { unappliedCredit, type AllocRow } from "../funds/balances";
import { dueSplit, type ChargeRow } from "../home/glances";
import { creditRowsFor } from "../quickbooks/owner-view";
import { openCharges, owedCents } from "./summary";

/** Statuses of a charge that is still owed. */
export const OPEN_CHARGE_STATUSES = ["active", "partially_paid", "overdue"] as const;

export interface OpenCharge {
  member?: string | { id: string } | null;
  status?: string | null;
  source?: unknown;
  amount?: number | string | null;
  amount_paid?: number | string | null;
  amount_remaining?: number | string | null;
}

/** Dollars owed per member id, from open charges. Members owing nothing are absent. */
export function balancesByMember(charges: OpenCharge[]): Map<string, number> {
  const owed = new Map<string, number>();
  for (const c of charges) {
    const id = typeof c.member === "string" ? c.member : (c.member?.id ?? null);
    const amount = owedCents(c) / 100;
    if (!id || !(amount > 0)) continue;
    owed.set(id, (owed.get(id) ?? 0) + amount);
  }
  for (const [id, v] of owed) owed.set(id, Math.round(v * 100) / 100);
  return owed;
}

/** Dollars of unapplied credit per member id, from allocation rows. Members with none are absent. */
export function creditByMember(allocations: AllocRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, c] of unappliedCredit(allocations)) out.set(id, c / 100);
  return out;
}

/**
 * Stamp each member row's `outstanding_balance` with what the charges say less
 * any unapplied credit (0 when neither). Negative means the member holds credit.
 */
export function withBalances<T extends { id?: string }>(
  members: T[],
  charges: OpenCharge[],
  allocations: AllocRow[] = [],
): Array<T & { outstanding_balance: number }> {
  const owed = balancesByMember(charges);
  const credit = creditByMember(allocations);
  return members.map((m) => {
    const id = String(m.id);
    const cents = Math.round((owed.get(id) ?? 0) * 100) - Math.round((credit.get(id) ?? 0) * 100);
    return { ...m, outstanding_balance: cents / 100 };
  });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One owner's standing (spec-one-set-of-books O8): their open charges (the
 * Money hub's `openCharges`, so a draft is never owed and, while QuickBooks
 * leads, only the mirror's charges count), split at `now` into due now and
 * billed ahead, less the unapplied credit they hold. `allocations` are their
 * allocation rows, or the credit in dollars when the route already worked it
 * out. `balance` is the whole net figure and reads negative for a credit;
 * `owedNow` and `later` are what the credit leaves of each half.
 */
export function memberStanding<C extends ChargeRow>(
  charges: readonly C[],
  allocations: readonly AllocRow[] | number,
  opts: { leads?: boolean; now?: number } = {},
): { open: C[]; credit: number; owedNow: number; later: number; balance: number } {
  const leads = opts.leads === true;
  const open = openCharges(charges, { leads }).sort((a, b) => String(a.due_date ?? "9999").localeCompare(String(b.due_date ?? "9999")));
  const { dueNow, upcoming } = dueSplit(open, opts.now ?? Date.now());
  const credit =
    typeof allocations === "number"
      ? allocations
      : (creditByMember(creditRowsFor(leads, allocations).map((a) => ({ ...a, member: "me" }))).get("me") ?? 0);
  return {
    open,
    credit,
    owedNow: Math.max(0, round2(dueNow - credit)),
    later: round2(upcoming - Math.max(0, credit - dueNow)),
    balance: round2(dueNow + upcoming - credit),
  };
}
