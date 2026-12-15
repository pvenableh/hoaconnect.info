/**
 * An expense's Ledger entry as an owner reads it while the community keeps
 * vendors to the board (docs/plan-finance-dashboard.md §4, "Owners can see
 * vendors", off by default).
 *
 * The entries stay as they were written: the board reads who was paid, and the
 * switch works both ways without touching the record. Only the copy handed to
 * an owner leaves the vendor out of the sentence, the title and the payload.
 * Every reader that serves owners uses this one function: the Ledger page,
 * search and Ask the HOA.
 *
 * The bank's own wording ("Bank: ZELLE TO …") and the bank row's id are never
 * an owner's, whatever the switch says: the wording can name a person.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { namesOne, namesPattern } from "../finance/hidden-names";
import { visibleTiersFor, type LedgerViewer } from "./visibility";

/** The owner-visible events that name who was paid (entries.ts). */
const EXPENSE_EVENTS = new Set(["expense_recorded", "expense_approved", "expense_voided"]);

interface Entry {
  readonly event_type: string;
  readonly summary: string;
  readonly payload?: unknown;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function ownerEntry<T extends Entry>(entry: T, vendorsShown: boolean): T {
  if (!EXPENSE_EVENTS.has(entry.event_type)) return entry;
  const payload = { ...((entry.payload ?? {}) as Record<string, unknown>) };
  delete payload.bank_transaction;
  if (!vendorsShown || /^bank:/i.test(text(payload.paid_reference) ?? "")) delete payload.paid_reference;
  const vendor = text(payload.vendor);
  if (vendorsShown || !vendor) return { ...entry, payload };

  const pattern = namesPattern([vendor]);
  let summary = String(entry.summary ?? "");
  // "Acme was paid $5.00 for …" and "$5.00 to Acme for …" (buildExpenseRecordedEntry, expensePhrase).
  const paid = `${vendor} was paid `;
  if (summary.startsWith(paid)) summary = summary.slice(paid.length).replace(" for ", " was paid for ");
  else summary = summary.replace(` to ${vendor} for `, () => " for ");
  const title = text(payload.title);
  if (title && namesOne(title, pattern)) {
    summary = summary.replace(title, () => "an expense");
    payload.title = null;
  }
  payload.vendor = null;
  // A void's reason is typed too.
  const hide = (s: string) => (pattern ? s.replace(pattern, "the vendor") : s);
  for (const [k, v] of Object.entries(payload)) if (typeof v === "string") payload[k] = hide(v);
  return { ...entry, summary: hide(summary), payload };
}

/** Entries as this viewer reads them: unchanged for anyone who sees the board's tier. */
export function entriesForViewer<T extends Entry>(entries: readonly T[], viewer: LedgerViewer, org: { owners_see_vendors?: unknown } | null | undefined): T[] {
  if (visibleTiersFor(viewer).includes("board")) return [...entries];
  const shown = org?.owners_see_vendors === true;
  return entries.map((e) => ownerEntry(e, shown));
}
