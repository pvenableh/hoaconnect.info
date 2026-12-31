/**
 * Group D of the derivation: bank loans (docs/plan-loan-tracking.md §5.5).
 * L38, L39 and L40 from loan entries dated from the books start; what was owed
 * at the start goes to the opening entry (`loansAtStart`, derive-opening.ts).
 * Pure: reads `base` and its own rows.
 */
import { addDays } from "../../loans/days";
import { lenderPaidExpenses, loanEntryAccount, type SrcLoanEntry } from "../../loans/money";
import { loanMovements, owedOn, type Owed } from "../../loans/owed";
import { toCents, type DeriveBase } from "./derive";
import type { BankRef } from "./draft";
import { postL38Draw, postL38DrawToContractor, postL39Principal, postL40Added, type LoanEvent } from "./rules-loans";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

export interface SrcLoan {
  id: string;
  fund?: Ref;
  opening_owed?: unknown;
  opening_owed_on?: string | null;
  date_created?: string | null;
}

export interface LoanRows {
  /** `hoa_loans`, not removed. */
  loans?: readonly SrcLoan[];
  /** `hoa_loan_entries` of those loans. */
  entries?: readonly SrcLoanEntry[];
  /** Past bank lines of a loan kind, with their bank row's day. Dollars. */
  lines?: ReadonlyArray<{ loan?: Ref; kind?: string | null; amount?: unknown; date?: string | null; confirmed: boolean }>;
  booksStartDate?: string | null;
}

/** What one loan owed at the end of a day: §5.1's sum, over every line and entry. */
export function loanOwedOn(loan: SrcLoan, rows: LoanRows, asOf: string): Owed {
  const mine = <T extends { loan?: unknown }>(list: readonly T[] | undefined) => (list ?? []).filter((r) => idOf(r.loan) === loan.id);
  const cents = (v: unknown) => (v == null || v === "" ? null : toCents(v));
  return owedOn(
    { openingOwed: cents(loan.opening_owed), openingOwedOn: day(loan.opening_owed_on) },
    loanMovements(
      mine(rows.lines).flatMap((l) => (l.date ? [{ kind: String(l.kind), date: day(l.date)!, amount: toCents(l.amount), confirmed: l.confirmed }] : [])),
      mine(rows.entries).flatMap((e) =>
        e.date ? [{ kind: e.kind as "draw", date: day(e.date)!, principal: toCents(e.principal), interest: toCents(e.interest), fee: toCents(e.fee), voided: !!e.voided_at }] : [],
      ),
    ),
    asOf,
  );
}

export interface LoanAtStart {
  loan: SrcLoan;
  fund: string | null;
  owed_cents: number;
}

/** What each loan owed as the books start; a loan not yet owed is left out, and one that cannot be read is a gap. */
export function loansAtStart(base: DeriveBase, rows: LoanRows, start: string): LoanAtStart[] {
  const out: LoanAtStart[] = [];
  for (const loan of rows.loans ?? []) {
    const typedOn = loan.opening_owed == null || loan.opening_owed === "" ? null : day(loan.opening_owed_on);
    if (typedOn && typedOn > start) {
      base.gaps.push({ rule: "L28", source: `hoa_loans/${loan.id}`, message: `what the loan owes is known from ${typedOn}, after the books start ${start}` });
      continue;
    }
    // Movements on the start day post by their own rule, unless what is owed was typed as of that day.
    const { owed } = loanOwedOn(loan, rows, typedOn === start ? start : addDays(start, -1));
    if (owed) out.push({ loan, fund: idOf(loan.fund), owed_cents: owed });
  }
  return out;
}

/** Expenses no bank account of the community paid: the core pass posts no L18 for them. */
export function lenderPaidOf(rows: LoanRows): string[] {
  const start = day(rows.booksStartDate);
  return (rows.entries ?? []).filter((e) => !start || !e.date || day(e.date)! >= start).flatMap(lenderPaidExpenses);
}

export function deriveBankLoans(base: DeriveBase, rows: LoanRows): void {
  const { ctx, guarded, input } = base;
  const start = day(rows.booksStartDate);
  if (!start) return;
  const loans = new Map((rows.loans ?? []).map((l) => [l.id, l]));
  const expenseById = new Map(input.expenses.map((e) => [e.id, e]));
  for (const e of rows.entries ?? []) {
    const loan = loans.get(idOf(e.loan) ?? "");
    const date = day(e.date);
    if (!loan || !date || e.voided_at || e.kind === "statement" || date < start || date > input.today) continue;
    const event: LoanEvent = { id: e.id, date, loan: loan.id, fund: idOf(loan.fund) };
    const principal = toCents(e.principal);
    const bankOf = (): BankRef => {
      const bank = base.bankRef(loanEntryAccount(e));
      if (!bank) throw new Error("the loan entry names no bank account of this community");
      return bank;
    };
    /** What is owed was typed for a later day: §5.1 leaves this entry out, so the ledger cannot count it. */
    const covered = () => {
      const typedOn = day(loan.opening_owed_on);
      if (typedOn && loan.opening_owed != null && date <= typedOn) throw new Error(`the entry is dated on or before ${typedOn}, the day of what the lender said was owed`);
    };
    const source = `hoa_loan_entries/${e.id}`;
    if (e.kind === "draw" && principal) {
      guarded("L38", source, () => {
        covered();
        const paid = idOf(e.direct_expense);
        if (!paid) return postL38Draw(event, bankOf(), principal, ctx);
        const x = expenseById.get(paid);
        if (x?.status !== "paid") throw new Error("the expense the lender paid is not a paid expense");
        return postL38DrawToContractor(event, { category: x.category ?? null, fund: idOf(x.fund), amount_cents: toCents(x.amount) }, principal, ctx);
      });
    } else if ((e.kind === "payment" || e.kind === "early_paydown") && principal) {
      guarded("L39", source, () => {
        covered();
        return postL39Principal(event, bankOf(), principal, ctx);
      });
    } else if (e.kind === "added") {
      guarded("L40", source, () => {
        covered();
        if (principal) throw new Error("an amount added to the loan is neither interest nor a fee");
        return postL40Added(event, { interest: toCents(e.interest), fee: toCents(e.fee) }, ctx);
      });
    }
  }
}
