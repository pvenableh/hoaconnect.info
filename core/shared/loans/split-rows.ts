/**
 * Bank rows that are one loan's, and what each becomes (docs/plan-loan-tracking.md
 * §4.3, §4.4). Money in is loan money received. Money out is split oldest first:
 * the lender's own list, then what the app works out, then nothing. An earlier
 * payment with no split stops the later ones. Pure; whole cents, signed.
 */
import type { LineDraft } from "../bank/row-lines";
import { splitPayment } from "./interest";
import { loanMovements, owedOn, type LoanEntry } from "./owed";
import type { LoanBalanceFacts, LoanTerms, Movement } from "./types";

export interface LoanRowLine {
  kind: string;
  amountCents: number;
  category?: string | null;
  vendor?: string | null;
  loan?: string | null;
  note?: string | null;
  confirmed: boolean;
}

export interface LoanRow {
  id: string;
  date: string;
  /** Signed. */
  cents: number;
  name: string;
  vendor?: string | null;
  payeeKey?: string | null;
  lines: readonly LoanRowLine[];
}

export interface SplitLoan {
  id: string;
  lender: string | null;
  lenderName: string | null;
  /** The day it was signed: an earlier row is not this loan's unless it is asked about. */
  startDate: string | null;
  facts: LoanBalanceFacts;
  terms: readonly LoanTerms[];
  entries: readonly LoanEntry[];
}

export type SplitSource = "schedule" | "worked_out" | "typed";
export type SplitLeft = "not_known" | "odd_amount" | "earlier_unlabelled";

export interface PlannedRow {
  row: LoanRow;
  /** Labelled the old way: expense Other, or a transfer noted "Loan". */
  old: boolean;
  draw: boolean;
  interest: number | null;
  principal: number | null;
  source: SplitSource | null;
  rate: number | null;
  left: SplitLeft | null;
  /** The day of the payment that has to be labelled first. */
  first: string | null;
  owedAfter: number | null;
}

/** Why a row may not be rewritten: its year is closed, or its month is shared. */
export type Kept = "closed" | "shared";

export interface LoanPlan {
  rows: PlannedRow[];
  kept: Array<{ row: LoanRow; why: Kept; old: boolean }>;
}

const words = (s: string) => ` ${s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()} `;
const confirmedOf = (r: LoanRow) => r.lines.filter((l) => l.confirmed);

/**
 * §4.4: found by the lender as vendor or by the exact notes the old answer
 * wrote. With more than one loan a note alone does not say which.
 */
export function oldLoanLabel(row: LoanRow, loan: Pick<SplitLoan, "lender">, onlyLoan: boolean): boolean {
  const lines = confirmedOf(row);
  if (lines.length !== 1) return false;
  const l = lines[0]!;
  if (l.loan) return false;
  const lender = !!loan.lender && (l.vendor ?? row.vendor) === loan.lender;
  if (!lender && (!onlyLoan || !!l.vendor)) return false;
  if (l.kind === "transfer") return l.note === "Loan";
  return l.kind === "expense" && (l.note === "Loan payment" || (lender && l.category === "other"));
}

/** The rows that look like this lender's: by vendor, by the names on its labelled rows, or by its own name. */
function lenderRows(loan: SplitLoan, rows: readonly LoanRow[], more: readonly LoanRow[]) {
  const theirs = (r: LoanRow) => confirmedOf(r).some((l) => l.loan === loan.id || (!!loan.lender && l.vendor === loan.lender));
  const keys = new Set([...rows.filter(theirs), ...more].flatMap((r) => (r.payeeKey && r.cents < 0 ? [r.payeeKey] : [])));
  const name = loan.lenderName ? words(loan.lenderName) : "";
  return (r: LoanRow) =>
    (!!loan.lender && r.vendor === loan.lender) || (!!r.payeeKey && keys.has(r.payeeKey)) || (name.length > 5 && words(r.name).includes(name));
}

export function planLoanRows(input: {
  loan: SplitLoan;
  onlyLoan: boolean;
  /** Every past row, not only the ones asked about. */
  rows: readonly LoanRow[];
  /** The rows asked about; null for all the loan's payments still to split. */
  ids?: readonly string[] | null;
  /** Interest a person typed, in cents. */
  typed?: ReadonlyMap<string, number>;
  kept?: (row: LoanRow) => Kept | null;
}): LoanPlan {
  const { loan, rows, onlyLoan } = input;
  const asked = input.ids ? new Set(input.ids) : null;
  const old = (r: LoanRow) => oldLoanLabel(r, loan, onlyLoan);
  const open = (r: LoanRow) => !confirmedOf(r).length;
  const isLenders = lenderRows(loan, rows, asked ? rows.filter((r) => asked.has(r.id)) : []);
  const unsplit = (r: LoanRow) => (!loan.startDate || r.date >= loan.startDate) && (old(r) || (open(r) && r.cents < 0 && isLenders(r)));
  const wanted = (r: LoanRow) => (asked ? asked.has(r.id) && (open(r) || old(r)) : unsplit(r));

  const plan: LoanPlan = { rows: [], kept: [] };
  const movements: Movement[] = loanMovements(
    rows.flatMap((r) => confirmedOf(r).filter((l) => l.loan === loan.id).map((l) => ({ kind: l.kind, date: r.date, amount: l.amountCents, confirmed: true }))),
    loan.entries,
  );
  const sorted = rows.filter((r) => wanted(r) || unsplit(r)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  /** The earliest payment with no split yet. */
  let gap = null as string | null;
  const stop = (date: string) => (gap ??= date);

  for (const row of sorted) {
    if (!wanted(row)) {
      if (row.cents < 0) stop(row.date);
      continue;
    }
    const wasOld = old(row);
    const why = input.kept?.(row) ?? null;
    if (why) {
      plan.kept.push({ row, why, old: wasOld });
      if (row.cents < 0) stop(row.date);
      continue;
    }
    const at: PlannedRow = { row, old: wasOld, draw: row.cents > 0, interest: null, principal: null, source: null, rate: null, left: null, first: null, owedAfter: null };
    const move = (kind: Movement["kind"], cents: number) => {
      if (cents) movements.push({ date: row.date, kind, cents });
      at.owedAfter = owedOn(loan.facts, movements, row.date).owed;
    };
    plan.rows.push(at);
    if (at.draw) {
      move("draw", row.cents);
      continue;
    }
    const amount = -row.cents;
    const typed = input.typed?.get(row.id);
    if (typed != null && typed >= 0 && typed <= amount) {
      Object.assign(at, { interest: typed, principal: amount - typed, source: "typed" });
    } else if (gap && gap < row.date) {
      Object.assign(at, { left: "earlier_unlabelled", first: gap });
      continue;
    } else {
      const split = splitPayment({ date: row.date, amount, terms: loan.terms, facts: loan.facts, movements });
      if (split.split === false) {
        at.left = split.reason;
        stop(row.date);
        continue;
      }
      Object.assign(at, { interest: split.interest, principal: split.principal, source: split.source, rate: split.rate });
    }
    move("principal", at.principal!);
  }
  return plan;
}

/** How a split says where its figures came from; kept on its lines. */
export function sourceWords(source: SplitSource, rate: number | null): string {
  if (source === "schedule") return "From the lender's list of payments.";
  if (source === "typed") return "Interest typed by a person.";
  return `Worked out at ${(rate ?? 0).toFixed(2)}% by HOA Connect.`;
}

/** The lines a planned row becomes; none for a row left alone. */
export function splitLines(at: PlannedRow, loan: Pick<SplitLoan, "id" | "lender">): LineDraft[] {
  if (at.draw) return [{ amountCents: at.row.cents, kind: "loan_draw", loanId: loan.id }];
  if (at.interest == null || at.principal == null) return [];
  const suggestedReason = sourceWords(at.source!, at.rate);
  const lines: LineDraft[] = [];
  if (at.interest) lines.push({ amountCents: -at.interest, kind: "expense", category: "loan_interest", vendorId: loan.lender, loanId: loan.id, suggestedReason });
  if (at.principal) lines.push({ amountCents: -at.principal, kind: "loan_principal", loanId: loan.id, suggestedReason });
  return lines;
}
