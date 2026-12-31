/**
 * One loan as the board sees it (docs/plan-loan-tracking.md §5, §6.3), from its
 * rows. Money in and out is whole cents.
 */
import { lenderCheck, type LenderCheck } from "./lender-check";
import { loanMovements, owedOn, type LoanEntry, type LoanLine } from "./owed";
import { outlook, type PaidOff, type Payment } from "./payoff";
import type { LoanTerms } from "./types";

export const toCents = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

export const termsFrom = (r: any): LoanTerms => ({
  from: day(r.from_date)!,
  rate: Number(r.rate),
  pays: r.pays,
  payment: toCents(r.payment),
  firstDue: day(r.first_due),
  lastDue: day(r.last_due),
  finalPayment: toCents(r.final_payment),
  dayCount: r.day_count ?? "month",
  schedule: Array.isArray(r.schedule) ? r.schedule : null,
});

/** A past bank line of a loan, with its bank row's day. */
export interface ViewLine {
  id: string;
  row: string;
  date: string;
  amount: unknown;
  kind: string;
  category?: string | null;
  confirmed_by?: unknown;
  /** Where a split's figures came from. */
  suggested_reason?: string | null;
}

export interface HappenedRow {
  id: string;
  from: "entry" | "bank";
  date: string;
  kind: "draw" | "payment" | "early_paydown" | "added" | "statement";
  /** Cents. A statement's is what the lender said was owed. */
  amount: number | null;
  principal: number | null;
  interest: number | null;
  fee: number | null;
  owedAfter: number | null;
  note: string | null;
  bankRow: string | null;
}

export interface LoanFigures {
  owed: number | null;
  borrowed: number;
  repaid: number;
  stillToDraw: number | null;
  problems: string[];
  rate: number | null;
  next: Payment | null;
  paidOffBy: PaidOff | null;
  interestThisYear: number;
  check: (LenderCheck & { date: string; lenderOwed: number | null }) | null;
  happened: HappenedRow[];
}

export function loanFigures(input: { loan: any; terms: readonly any[]; entries: readonly any[]; lines: readonly ViewLine[]; today: string;
  /** This lender's payments with no split yet (`planLoanRows`). */
  waiting?: ReadonlyArray<{ date: string; needsInterest: boolean }>;
}): LoanFigures {
  const { loan, today } = input;
  const terms = input.terms.map(termsFrom).sort((a, b) => a.from.localeCompare(b.from));
  const entries = input.entries.filter((e) => !e.voided_at).map((e) => ({
    id: String(e.id),
    kind: e.kind as LoanEntry["kind"],
    date: day(e.date)!,
    principal: toCents(e.principal),
    interest: toCents(e.interest),
    fee: toCents(e.fee),
    lenderOwed: toCents(e.lender_owed),
    lenderInterest: toCents(e.lender_interest_ytd),
    note: (e.note as string | null) ?? null,
    bankRow: e.bank_row ? String(e.bank_row) : null,
  }));
  const lines: Array<LoanLine & ViewLine & { cents: number }> = input.lines.map((l) => ({ ...l, cents: toCents(l.amount) ?? 0, amount: toCents(l.amount) ?? 0, confirmed: !!l.confirmed_by }));
  const movements = loanMovements(lines, entries);
  const facts = { openingOwed: toCents(loan.opening_owed), openingOwedOn: day(loan.opening_owed_on), creditLimit: toCents(loan.credit_limit) };
  const owedAt = (d: string) => owedOn(facts, movements, d);
  const now = owedAt(today);
  const repaid = movements.reduce((s, m) => (m.kind === "principal" && m.date <= today && (!facts.openingOwedOn || m.date > facts.openingOwedOn) ? s + m.cents : s), 0);
  const borrowed = now.drawn + (facts.openingOwed ?? 0);
  const current = [...terms].reverse().find((t) => t.from <= today) ?? terms[0] ?? null;
  const out = outlook(terms, now.owed, today);

  // Interest paid: the Loan interest lines and the entries' own, a payment being in one of the two.
  const interestBetween = (from: string, to: string) =>
    lines.reduce((s, l) => (l.confirmed && l.category === "loan_interest" && l.date >= from && l.date <= to ? s + Math.abs(l.cents) : s), 0) +
    entries.reduce((s, e) => ((e.kind === "payment" || e.kind === "early_paydown") && e.date >= from && e.date <= to ? s + (e.interest ?? 0) : s), 0);

  const happened: HappenedRow[] = entries.map((e) => ({
    id: e.id,
    from: "entry",
    date: e.date,
    kind: e.kind,
    amount: e.kind === "statement" ? e.lenderOwed : (e.principal ?? 0) + (e.interest ?? 0) + (e.fee ?? 0),
    principal: e.principal,
    interest: e.interest,
    fee: e.fee,
    owedAfter: e.kind === "statement" ? null : owedAt(e.date).owed,
    note: e.note,
    bankRow: e.bankRow,
  }));
  // One row per bank row: its interest and principal lines are one payment.
  const byRow = new Map<string, typeof lines>();
  for (const l of lines) if (l.confirmed) byRow.set(l.row, [...(byRow.get(l.row) ?? []), l]);
  for (const [row, ls] of byRow) {
    const part = (test: (l: (typeof ls)[number]) => boolean) => ls.filter(test).reduce((s, l) => s + Math.abs(l.cents), 0);
    const draw = part((l) => l.kind === "loan_draw");
    const principal = part((l) => l.kind === "loan_principal");
    const interest = part((l) => l.category === "loan_interest");
    const fee = part((l) => l.kind === "expense" && l.category !== "loan_interest");
    const date = ls[0]!.date;
    happened.push({ id: row, from: "bank", date, kind: draw ? "draw" : "payment", amount: draw || principal + interest + fee, principal: draw || principal, interest, fee, owedAfter: owedAt(date).owed, note: null, bankRow: row });
  }
  happened.sort((a, b) => b.date.localeCompare(a.date));

  const workedOut = new Set(lines.filter((l) => l.suggested_reason?.startsWith("Worked out")).map((l) => l.row));
  const statement = entries.filter((e) => e.kind === "statement" && e.date <= today).sort((a, b) => b.date.localeCompare(a.date))[0];
  const check = statement
    ? {
        date: statement.date,
        lenderOwed: statement.lenderOwed,
        ...lenderCheck({
          statement: { date: statement.date, owed: statement.lenderOwed, interestYtd: statement.lenderInterest },
          owed: owedAt(statement.date).owed,
          unlabelled: (input.waiting ?? []).filter((w) => w.date <= statement.date).length,
          needingInterest: (input.waiting ?? []).filter((w) => w.needsInterest && w.date <= statement.date).length,
          payments: happened.filter((h) => h.kind === "payment" || h.kind === "early_paydown").map((h) => ({ date: h.date, principal: h.principal ?? 0, workedOut: workedOut.has(h.id) })),
          interestYtd: interestBetween(`${statement.date.slice(0, 4)}-01-01`, statement.date),
        }),
      }
    : null;

  return {
    owed: now.owed,
    borrowed,
    repaid,
    stillToDraw: now.stillToDraw,
    problems: now.problems,
    rate: current?.rate ?? null,
    next: out.next,
    paidOffBy: out.paidOffBy,
    interestThisYear: interestBetween(`${today.slice(0, 4)}-01-01`, today),
    check,
    happened,
  };
}
