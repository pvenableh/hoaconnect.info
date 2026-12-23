/**
 * Plain words for a ledger line the month check puts on the "to look at" list (walk #3). Pure.
 *
 * A treasurer finds a payment or a bill by what it is, how much and who, never by an entry date alone:
 * "Bill from Acme Landscaping (landscaping), $450.00, from Jan 15, has not reached the bank".
 */

export interface SourceFacts {
  /** The collection the entry was posted from (`payment_expenses`, `payment_transactions`, ...). */
  collection: string | null;
  /** The row itself, with the few fields below when it was read. */
  row?: Record<string, any> | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nice = (s: unknown) => String(s ?? "").replace(/_/g, " ").trim();
const money = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `2026-01-15` → `Jan 15, 2026`. Anything else comes back as it was. */
export function plainDate(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}, ${m[1]}` : d;
}

/** What the line is, in a few words: what it is, and who or what. Never "an entry". */
export function describeSource(s: SourceFacts, memo?: string | null): string {
  const r = s.row ?? {};
  switch (s.collection) {
    case "payment_expenses": {
      const what = String(r.title ?? "").trim() || nice(r.category) || "a bill";
      const who = String(r.vendor ?? "").trim();
      return `Bill${who ? ` from ${who}` : ""}${what && what !== who ? ` (${what})` : ""}`;
    }
    case "payment_transactions": {
      const m = r.member && typeof r.member === "object" ? r.member : null;
      const who = m ? `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() : "";
      const how = nice(r.method ?? r.stripe_payment_method);
      return `Payment${who ? ` from ${who}` : ""}${how ? ` by ${how}` : ""}`;
    }
    case "payment_deposits":
      return `Deposit${r.reference ? ` ${r.reference}` : ""}${r.deposit_date ? ` of ${plainDate(String(r.deposit_date))}` : ""}`;
    case "fund_transfers":
      return `Move between funds${r.reason ? ` (${String(r.reason).trim()})` : ""}`;
    case "stripe_payouts":
      return `Card payout${r.arrival_date ? ` due ${plainDate(String(r.arrival_date))}` : ""}`;
    default:
      return memo?.trim() ? cap(memo.trim()) : "A payment or bill";
  }
}

/** The "to look at" sentence for an item waiting too long for the bank. */
export function onTheWayText(what: string, cents: number, date: string): string {
  return `${what}, ${money(cents)}, from ${plainDate(date)}, has not reached the bank`;
}
