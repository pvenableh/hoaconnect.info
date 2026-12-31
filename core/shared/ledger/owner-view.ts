/**
 * An expense's Ledger entry as an owner reads it (docs/plan-finance-dashboard.md §4).
 *
 * Owners read which vendor was paid, always: the Ledger is the community's
 * record. "Show vendors on Finances" is about the Finances page alone. Two
 * things are left out of the copy handed to an owner:
 *
 *   - an owner's name, when the money went to one (a refund, a reimbursement),
 *     as Finances does; who entered or approved it stays;
 *   - the bank's own wording ("Bank: ZELLE TO …"), which can name a person, and
 *     the bank row's id.
 *
 * The entries stay as they were written, and the board reads them so. Every
 * reader that serves owners uses this one function: the Ledger page, search
 * and Ask the HOA.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { namesOne, peoplePattern } from "../finance/hidden-names";
import { visibleTiersFor, type LedgerViewer } from "./visibility";

/** The owner-visible events that name who was paid (entries.ts). */
const EXPENSE_EVENTS = new Set(["expense_recorded", "expense_approved", "expense_voided"]);
/** What a person typed into them, in the order the sentence says it. The people who acted are in other fields. */
const TYPED = ["vendor", "title", "reason", "paid_reference"] as const;

interface Entry {
  readonly event_type: string;
  readonly summary: string;
  readonly actor_name?: string | null;
  readonly payload?: unknown;
}

/** A membership's name, as `hoa_members` holds it. */
export interface MemberName {
  first_name?: string | null;
  last_name?: string | null;
}

function ownerEntry<T extends Entry>(entry: T, people: RegExp | null): T {
  if (!EXPENSE_EVENTS.has(entry.event_type)) return entry;
  const payload = { ...((entry.payload ?? {}) as Record<string, unknown>) };
  delete payload.bank_transaction;
  if (/^\s*bank:/i.test(String(payload.paid_reference ?? ""))) delete payload.paid_reference;

  let summary = String(entry.summary ?? "");
  for (const key of TYPED) {
    const typed = payload[key];
    if (typeof typed !== "string" || !namesOne(typed, people)) continue;
    const hidden = typed.replace(people!, "an owner");
    payload[key] = hidden;
    // The first mention is this field's: whoever approved it is named after.
    if (key !== "paid_reference") summary = summary.replace(typed.trim(), () => hidden.trim());
  }
  return { ...entry, summary: summary.replace(/^an owner/, "An owner"), payload };
}

/**
 * A past books helper's work, for someone who sees the board's tier but cannot
 * open Past Years: a property manager without the bookkeeper grant
 * (docs/spec-past-books.md §11.1). That it was done stays, with who and when;
 * the answer, the note and the bank row the summary names (payer and amount)
 * go. The summary is written afresh, never cut, so no stored wording gets by.
 */
const withoutPastWork = <T extends Entry>(entries: readonly T[]): T[] =>
  entries.map((e) => {
    const { answer: _answer, note: _note, ...payload } = (e.payload ?? {}) as Record<string, unknown>;
    const who = `${e.actor_name || "Someone"} (past books helper)`;
    if (e.event_type === "past_helper_answered") return { ...e, payload };
    if (e.event_type === "past_helper_noted") return { ...e, summary: `${who} noted a past bank row.`, payload };
    if (e.event_type !== "past_helper_suggested") return e;
    const n = Array.isArray(payload.row_ids) ? payload.row_ids.length : 0;
    return { ...e, summary: `${who} suggested labels for ${n === 1 ? "a past bank row" : n ? `${n} past bank rows` : "past bank rows"}.`, payload };
  });

/**
 * Entries as this viewer reads them, the one rule for the Ledger page, search and
 * the Assistant. Unchanged for the board's tier, but for a helper's work when they
 * cannot open Past Years. `members` is everyone in the community.
 */
export function entriesForViewer<T extends Entry>(entries: readonly T[], viewer: LedgerViewer, members: readonly MemberName[] | null | undefined): T[] {
  if (visibleTiersFor(viewer).includes("board")) return viewer.readsPastBooks === true ? [...entries] : withoutPastWork(entries);
  const people = peoplePattern((members ?? []).map((m) => [m.first_name, m.last_name].filter(Boolean).join(" ")));
  return entries.map((e) => ownerEntry(e, people));
}
