/**
 * The loan cards and the not-counted line on Finances
 * (docs/plan-loan-tracking.md §6.1, §6.2). Pure, from rows the route read.
 *
 * The board's card is the loan page's own figures. An owner's is built from a
 * named set of fields: no id, account, promise, warning, document or lender
 * check, a lender's name only where vendors are shown, and only for a loan
 * switched on for owners in a fund they see. Interest and principal from the
 * statements stop at the months shared with them.
 */
import { loanFigures, toCents, type LoanFigures, type ViewLine } from "#core/shared/loans/view";
import { vendorLabel } from "#core/shared/finance/vendors";
import { fiscalMonths } from "#core/shared/reporting/finances";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import type { FinancesViewer } from "#core/shared/reporting/finances";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? (v.id == null ? null : String(v.id)) : String(v));
const day = (v: unknown) => (v ? String(v).slice(0, 10) : "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface LoanCardData extends Pick<LoanFigures, "owed" | "borrowed" | "repaid" | "rate" | "next" | "paidOffBy" | "problems" | "check"> {
  /** The board's alone, for the link to the loan's page. */
  id?: string;
  title: string;
  purpose: string | null;
  lender: { name: string } | null;
  /** Cents; null when no month of the year is shared with an owner. */
  interestThisYear: number | null;
  interestLabel?: string;
}

export const financeLoanSpecs = (orgId: string) => {
  const filter = { organization: { _eq: orgId } };
  return {
    loans: {
      collection: "hoa_loans",
      fields: ["id", "title", "purpose", "lender.company", "lender.name", "fund", "credit_limit", "opening_owed", "opening_owed_on", "owner_visible", "status", "start_date"],
      filter: { ...filter, status: { _neq: "removed" } },
      sort: ["start_date"],
      limit: -1,
    },
    loanTerms: { collection: "hoa_loan_terms", fields: ["loan", "from_date", "rate", "pays", "payment", "first_due", "last_due", "final_payment", "day_count", "schedule"], filter, limit: -1 },
    loanLines: { collection: "bank_row_lines", fields: ["id", "loan", "row.id", "row.date", "row.removed_at", "amount", "kind", "category", "confirmed_by", "suggested_reason"], filter: { ...filter, loan: { _nnull: true } }, limit: -1 },
  };
};

/** "Jan to Apr 2027", or each month where they do not run on. */
function monthWords(months: readonly string[], all: readonly string[]): string {
  const name = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
  const first = months[0]!;
  const last = months[months.length - 1]!;
  const runs = all.indexOf(last) - all.indexOf(first) === months.length - 1;
  if (months.length === 1) return name(first);
  if (!runs) return months.map(name).join(", ");
  return `${first.slice(0, 4) === last.slice(0, 4) ? MONTHS[Number(first.slice(5)) - 1] : name(first)} to ${name(last)}`;
}

export function financeLoans(input: {
  viewer: FinancesViewer;
  read: Record<string, any[] | undefined>;
  funds: ReadonlyArray<{ id: string; owner_visible?: boolean | null }>;
  operatingFundId: string | null;
  fund: string | null;
  ownersSeeVendors: boolean;
  today: string;
  year: number;
  yearLabel: string;
  startMonth: number;
  booksStart: string | null;
  /** Past Years months owners see. */
  shared: ReadonlySet<string>;
  period: { start: string; end: string };
  months: ReadonlyArray<{ month: string; source: string | null }>;
}): { loans?: LoanCardData[]; loanPrincipal?: number } {
  const { read, today, booksStart, shared } = input;
  const owner = input.viewer === "owner";
  const range = fiscalYearRange(input.year, input.startMonth);
  const yearMonths = fiscalMonths(input.year, input.startMonth);
  const current = input.year === fiscalYearOf(today, input.startMonth);
  // Months whose money out comes from rows or statements: typed totals say for themselves what they hold.
  const counted = new Set(input.months.filter((m) => m.source === "recorded" || m.source === "statements").map((m) => m.month));
  const cards: LoanCardData[] = [];
  let principal = 0;

  for (const loan of read.loans ?? []) {
    const fund = idOf(loan.fund) ?? input.operatingFundId;
    if (input.fund && fund !== input.fund) continue;
    if (owner && !(loan.owner_visible === true && input.funds.some((f) => f.id === fund && f.owner_visible))) continue;
    const mine = (list: any[] | undefined) => (list ?? []).filter((r) => idOf(r.loan) === loan.id);
    const lines: ViewLine[] = mine(read.loanLines).flatMap((l) => (l.row?.date && !l.row.removed_at ? [{ ...l, row: String(l.row.id), date: day(l.row.date) }] : []));
    const entries = mine(read.loanEntries);
    // An owner's totals stop at the shared months, once any of the loan's statement money is outside them.
    const past = (d: string) => !booksStart || d < booksStart;
    const restricted = owner && lines.some((l) => past(l.date) && !shared.has(l.date.slice(0, 7)));
    const mayCount = (d: string) => !restricted || shared.has(d.slice(0, 7)) || !past(d);

    const inPeriod = (d: string) => d >= input.period.start && d <= input.period.end && counted.has(d.slice(0, 7)) && mayCount(d);
    for (const l of lines) if (l.confirmed_by && l.kind === "loan_principal" && inPeriod(l.date)) principal += Math.abs(toCents(l.amount) ?? 0);
    for (const e of entries) if (!e.voided_at && (e.kind === "payment" || e.kind === "early_paydown") && inPeriod(day(e.date))) principal += toCents(e.principal) ?? 0;

    if (loan.status !== "active") continue;
    const figures = loanFigures({ loan, terms: mine(read.loanTerms), entries, lines, today });
    // Interest for the year on the page.
    const interestOf = (test: (d: string) => boolean) => {
      const inYear = (d: string) => d >= range.start && d <= range.end && d <= today && test(d);
      return (
        lines.reduce((s, l) => (l.confirmed_by && l.category === "loan_interest" && inYear(l.date) ? s + Math.abs(toCents(l.amount) ?? 0) : s), 0) +
        entries.reduce((s, e) => (!e.voided_at && (e.kind === "payment" || e.kind === "early_paydown") && inYear(day(e.date)) ? s + (toCents(e.interest) ?? 0) : s), 0)
      );
    };
    const interest = interestOf(mayCount);
    let interestThisYear: number | null = interest;
    // The loan's own page says "this year" for the calendar year, as a lender does, so a fiscal year is named.
    let interestLabel = current && input.startMonth === 1 ? "Interest paid this year" : `Interest paid in ${input.yearLabel}`;
    if (restricted) {
      const seen = yearMonths.filter((m) => m <= today.slice(0, 7) && mayCount(`${m}-01`));
      if (seen.length) interestLabel = `Interest paid in ${monthWords(seen, yearMonths)}, the months shared`;
      else interestThisYear = null;
    }
    cards.push({
      ...(owner ? {} : { id: String(loan.id) }),
      title: loan.title,
      purpose: loan.purpose ?? null,
      lender: loan.lender && (!owner || input.ownersSeeVendors) ? { name: vendorLabel(loan.lender) } : null,
      owed: figures.owed,
      borrowed: figures.borrowed,
      repaid: figures.repaid,
      rate: figures.rate,
      next: figures.next,
      paidOffBy: figures.paidOffBy,
      interestThisYear,
      interestLabel,
      problems: owner ? [] : figures.problems,
      check: owner ? null : figures.check,
    });
  }
  return { ...(cards.length ? { loans: cards } : {}), ...(principal ? { loanPrincipal: principal / 100 } : {}) };
}
