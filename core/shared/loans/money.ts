/**
 * Bank loan money as fund balances and the fund ledger read it
 * (docs/plan-loan-tracking.md §5.5). Pure.
 *
 * Only entries count here: a past bank line belongs to Past Years. Once the
 * books have a start, an entry dated before it is inside the opening.
 */
type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const toCents = (v: unknown): number => Math.round(Number(v ?? 0) * 100) || 0;

/** A `hoa_loan_entries` row, money in dollars. */
export interface SrcLoanEntry {
  id: string;
  /** Expanded where fund balances are read, for the loan's fund. */
  loan?: Ref | { id?: unknown; fund?: Ref; status?: string | null };
  date?: string | null;
  kind?: string | null;
  principal?: unknown;
  interest?: unknown;
  fee?: unknown;
  /** Expanded for its account. */
  bank_row?: Ref | { id?: unknown; account?: Ref };
  bank_account?: Ref;
  interest_expense?: Ref;
  fee_expense?: Ref;
  direct_expense?: Ref;
  voided_at?: string | null;
}

const ENTRY_FIELDS = ["id", "date", "kind", "principal", "interest", "fee", "bank_row.id", "bank_row.account", "bank_account", "interest_expense", "fee_expense", "direct_expense", "voided_at"];

/** The one read every fund balance needs for its loans: `loanMoneyRows` takes the rows. */
export const loanMoneySpec = (orgId: string) => ({
  collection: "hoa_loan_entries",
  fields: [...ENTRY_FIELDS, "loan.id", "loan.fund", "loan.status"],
  filter: { organization: { _eq: orgId }, voided_at: { _null: true }, kind: { _neq: "statement" } },
  limit: -1,
});

/** What one loan entry does to a fund's money. */
export interface LoanMoneyRow {
  /** The loan's fund; null reads as Operating. */
  fund: string | null;
  date: string | null;
  /** Dollars: a draw adds, principal repaid takes away. */
  amount: number;
  /** The bank account it went through; null when none is known, or none did. */
  account?: string | null;
  /** Spending the lender paid or added to the loan: it left no bank account of the community's. */
  lenderPaid?: string[];
  /** The interest and fee expenses paid with it, from the same account. */
  paidWith?: string[];
}

const live = (e: SrcLoanEntry) => !e.voided_at && !!e.kind && e.kind !== "statement" && (e.loan as { status?: string | null } | null)?.status !== "removed";
const ids = (...refs: Ref[]) => refs.map(idOf).filter((x): x is string => !!x);

/** The bank account an entry went through: the one it names, else its bank row's. */
export const loanEntryAccount = (e: SrcLoanEntry): string | null => idOf(e.bank_account) ?? idOf((e.bank_row as { account?: Ref } | null)?.account);

/** The expenses an entry stands for that no bank account paid (L38, L40): they post no L18. */
export function lenderPaidExpenses(e: SrcLoanEntry): string[] {
  if (!live(e)) return [];
  if (e.kind === "draw") return ids(e.direct_expense);
  return e.kind === "added" ? ids(e.interest_expense, e.fee_expense) : [];
}

export function loanMoneyRows(entries: readonly SrcLoanEntry[] | null | undefined, booksStart: string | null | undefined): LoanMoneyRow[] {
  const start = day(booksStart);
  const out: LoanMoneyRow[] = [];
  for (const e of entries ?? []) {
    const date = day(e.date);
    if (!live(e) || (start && date && date < start)) continue;
    const base = { fund: idOf((e.loan as { fund?: Ref } | null)?.fund), date };
    const lenderPaid = lenderPaidExpenses(e);
    if (e.kind === "draw") {
      out.push({ ...base, amount: toCents(e.principal) / 100, ...(lenderPaid.length ? { lenderPaid } : { account: loanEntryAccount(e) }) });
    } else if (e.kind === "added") {
      // The spending it made is money out in the balance, and the lender put it in.
      const cents = (idOf(e.interest_expense) ? toCents(e.interest) : 0) + (idOf(e.fee_expense) ? toCents(e.fee) : 0);
      if (cents) out.push({ ...base, amount: cents / 100, lenderPaid });
    } else {
      out.push({ ...base, amount: -toCents(e.principal) / 100, account: loanEntryAccount(e), paidWith: ids(e.interest_expense, e.fee_expense) });
    }
  }
  return out;
}
