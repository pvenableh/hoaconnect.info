/**
 * The reads behind How It Was Paid For (docs/plan-nested-projects.md §4.4; the
 * sums are core/shared/projects/funding.ts).
 *
 * For whoever may see the project's money and read the books: an admin, a board
 * seat or the bookkeeper, on a project they may see in full. A fund is linked
 * through PATCH /api/org/funds/:id (`project`), an admin's, where funds are on.
 * Figures only: no bank words, payer or account leaves here.
 */
import type { H3Event } from "h3";
import { bankRefId, booksStartFrom, booksStartSpecs } from "#core/server/utils/bank";
import { fundsOnFor, readFundRows } from "#core/server/utils/funds";
import { pastBooksGate } from "#core/server/utils/past-books";
import { isPastRow } from "#core/shared/bank/row-lines";
import { fundBalances, type FundRow } from "#core/shared/funds/balances";
import { toCents } from "#core/shared/loans/view";
import { projectFunding, type ProjectFundingAnswer } from "#core/shared/projects/funding";
import { isUuid } from "#core/shared/uuid";

/** Operating and reserves pay for many things, so neither is one project's. */
const LINKABLE = ["special_assessment", "other"];
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const centsOf = (v: unknown): number => toCents(v) ?? 0;

export async function readProjectFunding(event: H3Event, orgId: string, projectId: string): Promise<ProjectFundingAnswer> {
  if (!isUuid(orgId) || !isUuid(projectId)) throw createError({ statusCode: 404, message: "Project not found" });
  const access = await getProjectAccess(event, orgId);
  if (!access.elevated) throw createError({ statusCode: 403, message: "Not authorized" });
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "How a project was paid for", {
    write: false,
    specs: {
      project: { collection: "hoa_projects", fields: ["id"], filter: { ...org, id: { _eq: projectId } }, limit: 1 },
      phases: { collection: "hoa_projects", fields: ["id"], filter: { ...org, parent_project: { _eq: projectId } }, limit: -1 },
      allFunds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "project"], filter: org, sort: ["sort", "name"], limit: -1 },
    },
  });
  if (!read.project?.length) throw createError({ statusCode: 404, message: "Project not found" });

  const here = new Set([projectId, ...(read.phases ?? []).map((p) => String(p.id))]);
  const all = read.allFunds ?? [];
  const linked = all.filter((f) => here.has(bankRefId(f.project) ?? ""));
  const canLink = viewer.isAdmin && (await fundsOnFor(event, orgId));
  const answer = {
    canLink,
    funds: linked.map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund"), closed: f.status === "closed", own: bankRefId(f.project) === projectId })),
    choices: canLink ? all.filter((f) => !f.project && f.status !== "closed" && LINKABLE.includes(f.kind)).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund") })) : [],
  };
  if (!linked.length) return { ...answer, funding: null };

  const ids = linked.map((f) => String(f.id));
  const rows = await readFundRows(orgId, {
    fees: false,
    extra: {
      ...booksStartSpecs(orgId),
      accounts: { collection: "bank_accounts", fields: ["id", "status", "balance_current", "balance_at"], filter: { ...org, fund: { _in: ids }, status: { _neq: "hidden" } }, limit: -1 },
      statements: { collection: "bank_statement_imports", fields: ["account", "period_end", "closing_balance"], filter: { ...org, state: { _eq: "imported" }, account: { fund: { _in: ids } } }, sort: ["-period_end"], limit: -1 },
      bankRows: { collection: "bank_transactions", fields: ["id", "account", "date", "amount", "source"], filter: { ...org, account: { fund: { _in: ids } }, removed_at: { _null: true }, pending: { _eq: false } }, limit: -1 },
      // An assessment labelled to another fund, or a loan's payment, may be on any account.
      lines: {
        collection: "bank_row_lines",
        fields: ["row.id", "row.account", "row.date", "row.amount", "row.source", "row.removed_at", "amount", "kind", "category", "fund", "loan"],
        filter: { ...org, confirmed_by: { _nnull: true }, _or: [{ fund: { _in: ids } }, { loan: { _nnull: true } }, { category: { _eq: "assessment" } }, { row: { account: { fund: { _in: ids } } } }] },
        limit: -1,
      },
      loanRows: { collection: "hoa_loans", fields: ["id", "opening_owed", "opening_owed_on"], filter: { ...org, fund: { _in: ids }, status: { _neq: "removed" } }, limit: -1 },
      entryRows: { collection: "hoa_loan_entries", fields: ["loan", "date", "kind", "principal", "interest", "fee"], filter: { ...org, loan: { fund: { _in: ids } }, voided_at: { _null: true } }, limit: -1 },
    },
  });

  const start = booksStartFrom(rows);
  const past = new Map<string, { id: string; account: string | null; date: string; cents: number }>();
  const keep = (r: any) => {
    if (r?.id && !r.removed_at && isPastRow({ date: String(r.date), source: r.source }, start)) past.set(String(r.id), { id: String(r.id), account: bankRefId(r.account), date: day(r.date)!, cents: centsOf(r.amount) });
  };
  for (const r of rows.bankRows ?? []) keep(r);
  for (const l of rows.lines ?? []) keep(l.row);

  const held = fundBalances({ funds: rows.funds as FundRow[], allocations: rows.allocations, expenses: rows.expenses, transfers: rows.transfers, coveredFees: [], loans: rows.loans }).filter((b) => ids.includes(b.fundId));
  const total = (pick: (b: (typeof held)[number]) => number) => held.reduce((n, b) => n + centsOf(pick(b)), 0);

  return {
    ...answer,
    funding: projectFunding({
      funds: new Set(ids),
      accounts: (rows.accounts ?? []).map((a) => {
        const last = a.status === "statements" || a.balance_current == null ? (rows.statements ?? []).find((s) => bankRefId(s.account) === String(a.id)) : null;
        return { id: String(a.id), balance: toCents(last ? last.closing_balance : a.balance_current), on: day(last ? last.period_end : a.balance_at) };
      }),
      rows: [...past.values()],
      lines: (rows.lines ?? []).map((l) => ({ row: String(bankRefId(l.row)), kind: l.kind ?? null, category: l.category ?? null, fund: bankRefId(l.fund), loan: bankRefId(l.loan), cents: centsOf(l.amount) })),
      loans: (rows.loanRows ?? []).map((l) => ({
        id: String(l.id),
        openingOwed: toCents(l.opening_owed),
        openingOwedOn: day(l.opening_owed_on),
        entries: (rows.entryRows ?? []).filter((e) => bankRefId(e.loan) === String(l.id)).map((e) => ({ kind: e.kind, date: day(e.date)!, principal: toCents(e.principal), interest: toCents(e.interest), fee: toCents(e.fee) })),
      })),
      books: { owners: total((b) => b.moneyIn), balance: total((b) => b.balance) },
      today: new Date().toISOString().slice(0, 10),
    }),
  };
}
