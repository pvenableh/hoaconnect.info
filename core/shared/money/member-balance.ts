// What a member owes, from the charges themselves. `hoa_members.outstanding_balance`
// is never written, so every reader derives the figure from open `payment_requests`
// (`amount_remaining`) — the same source the Units page uses (`owedByUnit`).
// Unapplied credit (`payment_allocations` rows with no charge) comes off it, so a
// balance can read negative: "Credit $X".

import { unappliedCredit, type AllocRow } from "#core/shared/funds/balances";

/** Statuses of a charge that is still owed. */
export const OPEN_CHARGE_STATUSES = ["active", "partially_paid", "overdue"] as const;

export interface OpenCharge {
  member?: string | { id: string } | null;
  amount_remaining?: number | string | null;
}

/** Dollars owed per member id, from open charges. Members owing nothing are absent. */
export function balancesByMember(charges: OpenCharge[]): Map<string, number> {
  const owed = new Map<string, number>();
  for (const c of charges) {
    const id = typeof c.member === "string" ? c.member : (c.member?.id ?? null);
    const amount = Number(c.amount_remaining ?? 0);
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
