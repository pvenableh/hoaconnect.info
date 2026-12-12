/**
 * Who has paid this period (docs/plan-ux-rollout.md W10.1, 2.9 "Money"): the
 * phone's lead on admin Payments. It reads only what the money summary route
 * already returns (`chargeRows`, `billed.ids`, `outstanding.ids`) and computes
 * no money of its own: every amount here is a charge's `remaining` or a sum of
 * them, as the summary gave it.
 *
 *   - a household is the member a charge bills (else its name and unit);
 *   - "paid" means every charge billed this month to that household has
 *     nothing remaining;
 *   - the unpaid list is every household with an outstanding charge, the
 *     longest late first.
 *
 * Pure: no Vue, no Directus, no H3.
 */

export interface WhoPaidCharge {
  id: string;
  title: string;
  who: string;
  unit: string;
  memberId?: string | null;
  due: string | null;
  amount: number;
  remaining: number | null;
}

export interface Household {
  key: string;
  name: string;
  unit: string;
  memberId: string | null;
  /** The sum of the remaining on this household's outstanding charges. */
  owed: number;
  /** The earliest due day among them ("YYYY-MM-DD"), or null. */
  oldestDue: string | null;
  /** Whole days past `oldestDue` (0 when not yet due). */
  daysLate: number;
  chargeIds: string[];
}

export interface WhoPaid {
  /** Households billed this month. */
  billed: number;
  /** Of those, the households whose month's charges are all paid. */
  paid: number;
  /** Every household that still owes, the longest late first. */
  unpaid: Household[];
}

const keyOf = (c: WhoPaidCharge) => (c.memberId ? `m:${c.memberId}` : `n:${c.who}|${c.unit}`);
const remainingOf = (c: WhoPaidCharge) => (c.remaining == null ? c.amount : c.remaining);

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);

/** Whole days from `due` to `today` (both "YYYY-MM-DD"); 0 when not yet due or unknown. */
export function daysPast(due: string | null | undefined, today: string): number {
  if (!due) return 0;
  const d = dayNumber(due);
  const t = dayNumber(today);
  if (Number.isNaN(d) || Number.isNaN(t)) return 0;
  return Math.max(0, t - d);
}

export function whoPaid(input: {
  chargeRows: readonly WhoPaidCharge[];
  billedIds: readonly string[];
  outstandingIds: readonly string[];
  today: string;
}): WhoPaid {
  const byId = new Map(input.chargeRows.map((c) => [c.id, c]));

  // This month: a household is paid when none of its billed charges remain.
  const month = new Map<string, boolean>();
  for (const id of input.billedIds) {
    const c = byId.get(id);
    if (!c) continue;
    const k = keyOf(c);
    const settled = remainingOf(c) <= 0;
    month.set(k, (month.get(k) ?? true) && settled);
  }

  const owing = new Map<string, Household>();
  for (const id of input.outstandingIds) {
    const c = byId.get(id);
    if (!c) continue;
    const left = remainingOf(c);
    if (left <= 0) continue;
    const k = keyOf(c);
    const h =
      owing.get(k) ??
      ({ key: k, name: c.who, unit: c.unit, memberId: c.memberId ?? null, owed: 0, oldestDue: null, daysLate: 0, chargeIds: [] } as Household);
    h.owed = Math.round((h.owed + left) * 100) / 100;
    h.chargeIds.push(c.id);
    if (c.due && (!h.oldestDue || c.due < h.oldestDue)) h.oldestDue = c.due;
    owing.set(k, h);
  }
  const unpaid = [...owing.values()]
    .map((h) => ({ ...h, daysLate: daysPast(h.oldestDue, input.today) }))
    .sort((a, b) => b.daysLate - a.daysLate || b.owed - a.owed || a.name.localeCompare(b.name));

  let paid = 0;
  for (const settled of month.values()) if (settled) paid++;
  return { billed: month.size, paid, unpaid };
}

export const householdWords = (n: number) => `${n} ${n === 1 ? "household" : "households"}`;

/** "31 of 40 households paid", or null when nothing was billed this month. */
export function paidSentence(w: Pick<WhoPaid, "billed" | "paid">): string | null {
  if (!w.billed) return null;
  return `${w.paid} of ${householdWords(w.billed)} paid`;
}

/** The row's late words: "12 days late", "Due today", "Due Dec 1". */
export function lateWords(h: Pick<Household, "daysLate" | "oldestDue">, today: string, formatDay: (d: string) => string): string {
  if (h.daysLate > 0) return `${h.daysLate} ${h.daysLate === 1 ? "day" : "days"} late`;
  if (h.oldestDue && h.oldestDue.slice(0, 10) === today) return "Due today";
  return h.oldestDue ? `Due ${formatDay(h.oldestDue)}` : "";
}

/** The Remind confirm. It always names how many households get the reminder. */
export function remindConfirm(count: number) {
  return {
    title: `Remind ${householdWords(count)}?`,
    body: `A reminder goes out by email now to ${count === 1 ? "this household" : `these ${count} households`}. It can't be unsent.`,
    confirmLabel: "Send Reminder",
  };
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** "$1,234.50", as the money pages show dollars (chargeCurrency's format). */
export const dollars = (v?: number | null) => USD.format(v || 0);

/** One household's charge in a billing run (the same title and due day). */
export interface RunCharge {
  id: string;
  title?: string | null;
  due_date?: string | null;
  status?: string | null;
  amount?: number | null;
  amount_remaining?: number | null;
  withdrawn_at?: string | null;
}

/**
 * Who paid and who has not, for the billing a charge belongs to (W10.2): the
 * charges with its title and due day, the withdrawn and canceled left out.
 * Paid is the charge's own status; what remains is its own `amount_remaining`.
 * Null when the charge was billed to one household only.
 */
export function chargeRun<T extends RunCharge>(rows: readonly T[], charge: RunCharge): { paid: T[]; unpaid: T[] } | null {
  const day = (d?: string | null) => (d ? String(d).slice(0, 10) : "");
  const title = (charge.title ?? "").trim();
  if (!title) return null;
  const run = rows.filter(
    (r) => (r.title ?? "").trim() === title && day(r.due_date) === day(charge.due_date) && !r.withdrawn_at && r.status !== "canceled",
  );
  if (run.length < 2) return null;
  const left = (r: T) => Number(r.amount_remaining ?? r.amount ?? 0);
  return {
    paid: run.filter((r) => r.status === "paid"),
    unpaid: run.filter((r) => r.status !== "paid").sort((a, b) => left(b) - left(a)),
  };
}
