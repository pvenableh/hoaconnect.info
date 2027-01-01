/**
 * The notes under a budget's lines for payments that cover many months
 * (docs/spec-finance-dashboard.md §9). Reads only the payments that say so:
 * paid expenses with both dates, and confirmed Past Years lines with months.
 * Finances says the same sentences from rows it already has.
 */
import { booksStartFrom, booksStartSpecs, isBeforeStart } from "#core/shared/bank/past-rows";
import { prepaidNote } from "#core/shared/finance/covered-months";
import { monthYear } from "#core/shared/finance/month-totals";
import { coveredPayments, fiscalMonths, type Entry } from "#core/shared/reporting/finances";
import { peoplePattern } from "#core/shared/finance/hidden-names";
import { memberNamesOf } from "#core/server/utils/finances-viewer";
import { COVERS_FIELDS, FIN_EXPENSE_FIELDS, coversFields } from "#core/server/utils/finance-rows";
import { pastYearsSpec, statementYearsOf } from "#core/server/utils/statement-years";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export function prepaidSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    pastYears: pastYearsSpec(orgId),
    coveredLines: {
      collection: "bank_row_lines",
      filter: { ...org, kind: { _eq: "expense" }, months_by: { _eq: "person" }, confirmed_by: { _nnull: true } },
      fields: ["id", "amount", "category", "fund", "for_months", "vendor.id", "vendor.company", "vendor.name", "vendor.hoa_member", "row.id", "row.date", "row.source", "row.removed_at", "row.pending"],
      limit: -1,
    },
    ...(coversFields().length
      ? { coveredExpenses: { collection: "payment_expenses", filter: { ...org, status: { _eq: "paid" }, covers_to: { _nnull: true } }, fields: [...FIN_EXPENSE_FIELDS, ...COVERS_FIELDS], limit: -1 } }
      : {}),
  };
}

export interface PrepaidNote {
  fundId: string | null;
  category: string;
  note: string;
}

/** The notes for `year`. An owner reads only the past months shared with them, and a vendor's name only where owners see vendors. */
export function prepaidNotesFor(
  read: Record<string, any[] | undefined>,
  opts: { year: number; startMonth: number; owner: boolean; ownersSeeVendors: boolean; members: readonly any[]; operatingId: string | null },
): PrepaidNote[] {
  const start = booksStartFrom(read);
  const years = new Map(statementYearsOf(read.pastYears, opts.owner ? "owner" : "board", opts.startMonth, start).map((y) => [y.year, y.shared]));
  const fromStatements = (month: string) => {
    const shared = years.get(monthYear(month, opts.startMonth));
    return !!shared && (!opts.owner || shared.has(month));
  };
  const entries: Entry[] = [];
  for (const l of read.coveredLines ?? []) {
    const row = l.row && typeof l.row === "object" ? l.row : null;
    if (!row?.date || row.removed_at || row.pending || !isBeforeStart(row, start) || !Array.isArray(l.for_months) || Number(l.amount) >= 0) continue;
    const date = String(row.date).slice(0, 10);
    if (!fromStatements(date.slice(0, 7))) continue;
    entries.push({
      date, direction: "out", amount: Math.abs(Number(l.amount)), category: l.category ?? "other", fund: idOf(l.fund) ?? opts.operatingId,
      covers: { months: l.for_months.map((m: any) => ({ month: String(m.month), cents: Math.abs(Number(m.cents ?? 0)) })), vendor: l.vendor && typeof l.vendor === "object" ? l.vendor : null },
    } as Entry);
  }
  for (const e of read.coveredExpenses ?? []) {
    const date = String(e.paid_date ?? e.expense_date ?? "").slice(0, 10);
    if (!date) continue;
    entries.push({ date, direction: "out", amount: Number(e.amount), category: e.category ?? "other", fund: idOf(e.fund) ?? opts.operatingId, row: e } as Entry);
  }
  const names = memberNamesOf(opts.members);
  const see = { named: !opts.owner || opts.ownersSeeVendors, memberNames: names, people: opts.owner ? peoplePattern(names) : null };
  const months = fiscalMonths(opts.year, opts.startMonth);
  // A payment recorded here and labelled in Past Years is one payment: the same sentence is said once.
  const said = new Set<string>();
  return entries
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((e) =>
      coveredPayments([e], see).flatMap((p) => {
        const note = prepaidNote(p, months);
        const key = `${e.fund}:${p.category}:${note}`;
        if (!note || said.has(key)) return [];
        said.add(key);
        return [{ fundId: e.fund ?? null, category: p.category, note }];
      })
    );
}
