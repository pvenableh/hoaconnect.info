/**
 * Past rows grouped by who the money was with, so one answer labels them all
 * (docs/spec-bank-history-import.md F6). Pure; money is dollars on the rows,
 * cents in the total.
 *
 * Rows with no lines only. Transfers have their own panel, and a row that names
 * no one has nothing to group by; the bank's interest and fees are two groups
 * of their own. People and bill payments are grouped like anyone else.
 */
import { cents } from "../money/charge-corrections";
import { payeeOfRow } from "./payee-key";
import { bankOwnKind } from "./row-lines";
import { transferTextOf } from "./transfer-text";

export interface GroupSuggestion {
  kind: string;
  unit?: string | null;
  category?: string | null;
  vendor?: string | null;
}

export interface GroupablePastRow<S extends GroupSuggestion> {
  id: string;
  name: string;
  amount: number;
  lines: readonly unknown[];
  payeeKey?: string | null;
  suggestion?: S | null;
  homeChoice?: string | null;
}

export interface PayeeGroup<S extends GroupSuggestion = GroupSuggestion> {
  /** `${in|out}|${payeeKey}`, or `bank|interest`, `bank|fee`. */
  id: string;
  label: string;
  direction: "in" | "out";
  rowIds: string[];
  totalCents: number;
  /** Only when every row has the same one: kind, home, category and vendor. */
  suggestion: S | null;
  /** The sender is on several homes: what to say when there is no one suggestion. */
  homeChoice: string | null;
}

/** The group a row belongs to; null for a transfer and a row that names no one. */
export function groupIdOf(row: GroupablePastRow<GroupSuggestion>): string | null {
  if (row.suggestion?.kind === "transfer" || transferTextOf(row.name)) return null;
  const bank = bankOwnKind(row.name, cents(row.amount));
  if (bank) return bank === "bank_interest" ? "bank|interest" : "bank|fee";
  return row.payeeKey ? `${row.amount > 0 ? "in" : "out"}|${row.payeeKey}` : null;
}

/**
 * A row the bank gives no name for, and nothing suggests an answer to: a
 * deposit slip, a withdrawal; or one a person marked "not explained yet" (E.4).
 */
export function isStillToExplain(row: { name: string; amount: number; lines: readonly { kind?: string | null }[]; payeeKey?: string | null; suggestion?: unknown }): boolean {
  if (row.lines.length) return row.lines.some((l) => l.kind === "unexplained");
  return !row.suggestion && !row.payeeKey && !transferTextOf(row.name) && !bankOwnKind(row.name, cents(row.amount));
}

const BANK_LABELS: Readonly<Record<string, string>> = { "bank|interest": "Interest from the bank", "bank|fee": "Bank fees" };
/** Dues into one account and an assessment into another are one answer: the sender's home. */
const sameAs = (s: GroupSuggestion | null | undefined) => (s ? [s.kind, s.unit, s.kind === "owner_payment" ? null : s.category, s.vendor].map((v) => v ?? "").join("|") : "");

/** Most rows first, then most money. */
export function groupByPayee<S extends GroupSuggestion>(rows: readonly GroupablePastRow<S>[]): PayeeGroup<S>[] {
  const groups = new Map<string, PayeeGroup<S>>();
  for (const r of rows) {
    if (r.lines.length) continue;
    const id = groupIdOf(r);
    if (!id) continue;
    let g = groups.get(id);
    if (!g) {
      const label = BANK_LABELS[id] ?? (payeeOfRow({ name: r.name }).label || r.name);
      g = { id, label, direction: r.amount > 0 ? "in" : "out", rowIds: [], totalCents: 0, suggestion: r.suggestion ?? null, homeChoice: null };
      groups.set(id, g);
    } else if (sameAs(g.suggestion) !== sameAs(r.suggestion)) g.suggestion = null;
    g.homeChoice ??= r.homeChoice ?? null;
    g.rowIds.push(r.id);
    g.totalCents += Math.abs(cents(r.amount));
  }
  return [...groups.values()].sort((a, b) => b.rowIds.length - a.rowIds.length || b.totalCents - a.totalCents);
}
