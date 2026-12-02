// What a member owes, from the charges themselves. `hoa_members.outstanding_balance`
// is never written, so every reader derives the figure from open `payment_requests`
// (`amount_remaining`) — the same source the Units page uses (`owedByUnit`).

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

/** Stamp each member row's `outstanding_balance` with what the charges say (0 when none). */
export function withBalances<T extends { id?: string }>(
  members: T[],
  charges: OpenCharge[],
): Array<T & { outstanding_balance: number }> {
  const owed = balancesByMember(charges);
  return members.map((m) => ({ ...m, outstanding_balance: owed.get(String(m.id)) ?? 0 }));
}
