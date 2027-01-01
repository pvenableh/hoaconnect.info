/**
 * The preview behind "It's a loan" and "Split Them" (docs/plan-loan-tracking.md
 * §4.3, §4.4). Reads and works out; nothing is written here, the screen labels
 * through `lines/bulk`, which keeps closed years and shared months. Who: as
 * labelling. A closed year and a labelled row in a shared month are left and named.
 */
import type { H3Event } from "h3";
import { bankRefId, booksStartFrom } from "#core/server/utils/bank";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { lockedMonthsIn, yearSpecs } from "#core/server/utils/past-year-rules";
import { LINE_FIELDS, ROW_FIELDS, rowYearOf } from "#core/server/utils/past-lines";
import { isPastRow } from "#core/shared/bank/row-lines";
import { storedPayeeKey } from "#core/shared/bank/payee-key";
import { vendorLabel } from "#core/shared/finance/vendors";
import { planLoanRows, sourceWords, splitLines, type LoanRow, type SplitLoan } from "#core/shared/loans/split-rows";
import { termsFrom, toCents } from "#core/shared/loans/view";
import { isUuid } from "#core/shared/uuid";

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** Stored bank rows and lines as the split reads them. Rows from the books start on take no line. */
export function loanRowsOf(rows: readonly any[], lines: readonly any[], booksStart: string | null): LoanRow[] {
  const of = new Map<string, any[]>();
  for (const l of lines) of.set(String(bankRefId(l.row)), [...(of.get(String(bankRefId(l.row))) ?? []), l]);
  return rows
    .filter((r) => !r.removed_at && !r.pending && isPastRow({ date: String(r.date), source: r.source }, booksStart))
    .map((r) => ({
      id: String(r.id),
      date: String(r.date).slice(0, 10),
      cents: toCents(r.amount) ?? 0,
      name: String(r.name || r.merchant || ""),
      vendor: bankRefId(r.vendor),
      payeeKey: storedPayeeKey(r as any) || null,
      lines: (of.get(String(r.id)) ?? []).map((l) => ({
        kind: l.kind,
        amountCents: toCents(l.amount) ?? 0,
        category: l.category ?? null,
        vendor: bankRefId(l.vendor),
        loan: bankRefId(l.loan),
        note: l.note ?? null,
        confirmed: !!bankRefId(l.confirmed_by),
      })),
    }))
    .filter((r) => r.cents !== 0);
}

/** A loan record, its terms and its entries as the split reads them. */
export function splitLoanOf(loan: any, terms: readonly any[], entries: readonly any[]): SplitLoan {
  return {
    id: String(loan.id),
    lender: bankRefId(loan.lender),
    startDate: day(loan.start_date),
    lenderName: loan.lender && typeof loan.lender === "object" ? vendorLabel(loan.lender) : null,
    facts: { openingOwed: toCents(loan.opening_owed), openingOwedOn: day(loan.opening_owed_on), creditLimit: toCents(loan.credit_limit) },
    terms: terms.map(termsFrom),
    entries: entries.filter((e) => !e.voided_at).map((e) => ({ kind: e.kind, date: day(e.date)!, principal: toCents(e.principal), interest: toCents(e.interest), fee: toCents(e.fee) })),
  };
}

export async function previewLoanSplit(event: H3Event, id: unknown, body: Record<string, any>) {
  await requireUserSession(event);
  const orgId = String(body.orgId ?? "").trim();
  if (!isUuid(orgId)) refusePast(400, "bad_org", "orgId is required");
  if (!isUuid(String(id))) refusePast(404, "not_found", "That loan was not found.");
  const org = { organization: { _eq: orgId } };
  const mine = { ...org, loan: { _eq: String(id) } };
  const { read } = await pastBooksGate(event, orgId, "canLabel", "Labelling past bank rows", {
    write: false,
    specs: {
      ...yearSpecs(orgId),
      loans: { collection: "hoa_loans", fields: ["id", "lender.id", "lender.company", "lender.name", "start_date", "opening_owed", "opening_owed_on", "credit_limit"], filter: { ...org, status: { _neq: "removed" } }, limit: -1 },
      terms: { collection: "hoa_loan_terms", fields: ["from_date", "rate", "pays", "payment", "first_due", "last_due", "final_payment", "day_count", "schedule"], filter: mine, limit: -1 },
      entries: { collection: "hoa_loan_entries", fields: ["date", "kind", "principal", "interest", "fee", "voided_at"], filter: mine, limit: -1 },
      rows: { collection: "bank_transactions", fields: [...ROW_FIELDS], filter: org, limit: -1 },
      lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS], filter: org, limit: -1 },
    },
  });
  const record = (read.loans ?? []).find((l) => String(l.id) === String(id)) ?? refusePast(404, "not_found", "That loan was not found.");
  const loan = splitLoanOf(record, read.terms ?? [], read.entries ?? []);

  const typed = new Map<string, number>();
  for (const [row, value] of Object.entries(body.interest && typeof body.interest === "object" ? body.interest : {})) {
    const cents = toCents(value);
    if (cents != null) typed.set(row, cents);
  }
  const closed = new Set((read.years ?? []).filter((y) => y.state === "closed").map((y) => Number(y.year)));
  const locked = lockedMonthsIn(read);
  const plan = planLoanRows({
    loan,
    onlyLoan: (read.loans ?? []).length === 1,
    rows: loanRowsOf(read.rows ?? [], read.lines ?? [], booksStartFrom(read)),
    ids: Array.isArray(body.rowIds) ? body.rowIds.slice(0, 500).map(String) : null,
    typed,
    // A row with nothing confirmed takes its one label in a shared month.
    kept: (r) => (closed.has(rowYearOf(r.date, read)) ? "closed" : locked.has(r.date.slice(0, 7)) && r.lines.some((l) => l.confirmed) ? "shared" : null),
  });

  return {
    rows: plan.rows.map((at) => ({
      rowId: at.row.id,
      date: at.row.date,
      name: at.row.name,
      amount: at.row.cents,
      old: at.old,
      draw: at.draw,
      interest: at.interest,
      principal: at.principal,
      source: at.source ? sourceWords(at.source, at.rate) : null,
      left: at.left,
      first: at.first,
      owedAfter: at.owedAfter,
      lines: splitLines(at, loan).map((l) => ({ amount: l.amountCents / 100, kind: l.kind, category: l.category ?? null, vendor: l.vendorId ?? null, loan: l.loanId, suggestedReason: l.suggestedReason ?? null })),
    })),
    closedYears: [...new Set(plan.kept.filter((k) => k.why === "closed").map((k) => rowYearOf(k.row.date, read)))].sort(),
    sharedMonths: [...new Set(plan.kept.filter((k) => k.why === "shared").map((k) => k.row.date.slice(0, 7)))].sort(),
    kept: plan.kept.length,
  };
}

export type LoanSplitPreview = Awaited<ReturnType<typeof previewLoanSplit>>;
