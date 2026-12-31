/**
 * What is owed (docs/plan-loan-tracking.md §5.1): the typed opening balance,
 * plus draws and what the lender added, less principal paid.
 */
import type { LoanBalanceFacts, Movement } from "./types";

/** A confirmed past bank line of a loan kind. `amount` is cents, signed. */
export interface LoanLine {
  kind: string;
  date: string;
  amount: number;
  confirmed: boolean;
}

/** One `hoa_loan_entries` row, its parts in cents. */
export interface LoanEntry {
  kind: "draw" | "payment" | "early_paydown" | "added" | "statement";
  date: string;
  principal?: number | null;
  interest?: number | null;
  fee?: number | null;
  voided?: boolean;
}

/**
 * Lines and entries as one list. Only confirmed lines and entries not voided
 * count. A statement checks and changes nothing.
 */
export function loanMovements(lines: readonly LoanLine[], entries: readonly LoanEntry[]): Movement[] {
  const out: Movement[] = [];
  const add = (date: string, kind: Movement["kind"], cents: number) => {
    if (cents) out.push({ date, kind, cents });
  };
  for (const l of lines) {
    if (!l.confirmed) continue;
    if (l.kind === "loan_draw") add(l.date, "draw", Math.abs(l.amount));
    if (l.kind === "loan_principal") add(l.date, "principal", Math.abs(l.amount));
  }
  for (const e of entries) {
    if (e.voided) continue;
    if (e.kind === "draw") add(e.date, "draw", e.principal ?? 0);
    if (e.kind === "added") add(e.date, "added", (e.principal ?? 0) + (e.interest ?? 0) + (e.fee ?? 0));
    if (e.kind === "payment" || e.kind === "early_paydown") add(e.date, "principal", e.principal ?? 0);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface Owed {
  /** Owed at the end of the day; null when it is not known. Below zero is a problem, shown as it is. */
  owed: number | null;
  /** All draws counted. */
  drawn: number;
  /** The limit less all draws: paying down makes no room. Null with no limit, or an opening balance. */
  stillToDraw: number | null;
  problems: Array<"repaid_more_than_owed" | "drawn_over_limit">;
}

/** With an opening balance, nothing dated on or before its day is added. */
export function owedOn(facts: LoanBalanceFacts, movements: readonly Movement[], asOf: string): Owed {
  const { openingOwed: opening, openingOwedOn: openingOn, creditLimit: limit } = facts;
  const halfTyped = (opening == null) !== (openingOn == null);
  const hasOpening = opening != null && openingOn != null;
  const counted = movements.filter((m) => m.date <= asOf && (!hasOpening || m.date > openingOn));
  const sum = (kind: Movement["kind"]) => counted.reduce((s, m) => (m.kind === kind ? s + m.cents : s), 0);
  const drawn = sum("draw");

  // With no opening balance, the start is only known from a draw.
  const known = !halfTyped && (hasOpening ? asOf >= openingOn : counted.some((m) => m.kind === "draw"));
  const owed = known ? (hasOpening ? opening : 0) + drawn + sum("added") - sum("principal") : null;
  const stillToDraw = limit == null || hasOpening || halfTyped ? null : Math.max(0, limit - drawn);

  const problems: Owed["problems"] = [];
  if (owed != null && owed < 0) problems.push("repaid_more_than_owed");
  if (limit != null && drawn > limit) problems.push("drawn_over_limit");
  return { owed, drawn, stillToDraw, problems };
}
