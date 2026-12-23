/**
 * GET /api/org/ledger/pack?orgId=&year=YYYY — the year-end pack, one zip (docs/spec-month-close.md §9; package Y.2).
 * The statements, trial balance by fund, ledger detail, assessment roll, owners' aging, paid ahead, every
 * month's bank check, transfers with their approvals, the budget, adjusting entries, a source-document
 * list, the year's journal file, the books check, and a cover that says how each file was made and which
 * checks passed. For anyone who can see the books; owners appear by name and unit only. A year not yet
 * closed makes a DRAFT pack. Read-only. Behind FUND_LEDGER=1; 404 otherwise.
 */
import { isUuid } from "#core/shared/uuid";
import archiver from "archiver";
import { booksAccessFrom, oversightSpecs } from "#core/server/utils/books-access";
import { checkLedgerFor } from "#core/server/utils/ledger-writer";
import { loadJournal } from "#core/server/utils/ledger-export";
import { buildYearStatements } from "#core/server/utils/ledger-statements-data";
import { ledgerScope } from "#core/shared/ledger/books/scope";
import { RULES_VERSION } from "#core/shared/ledger/books/draft";
import { fiscalYearLabel } from "#core/shared/reporting/finances";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { buildPack, type PackInput } from "#core/shared/ledger/pack/build";

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const cents = (v: unknown) => Math.round(Number(v || 0) * 100);

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  const session = await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  const flag = process.env.FUND_LEDGER;
  if (flag !== "1") throw createError({ statusCode: 404, message: "Not found" });
  await requireAnyModule(event, orgId, ["payments", "expenses", "receivables"]);
  if (!/^\d{4}$/.test(String(q.year ?? ""))) throw createError({ statusCode: 400, message: "Say which year (year=YYYY)." });
  const year = Number(q.year);

  const first = await readItemsBatch<string>({
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "slug", "modules", "payment_setup", "timezone", "fiscal_year_start_month", "governing_law"], limit: 1 },
    ...oversightSpecs(orgId),
  });
  const orgRow = (first.org?.[0] ?? null) as Record<string, any> | null;
  if (!ledgerScope(orgRow, flag).on) throw createError({ statusCode: 404, message: "Not found" });
  const today = localIsoDate(orgTimeZone(orgRow as never), new Date());
  const access = await booksAccessFrom(event, (first.members ?? []) as any[], first as any, today);
  if (!access.allowed) throw createError({ statusCode: 403, message: "The year-end pack is for people who can see the books." });

  const range = fiscalYearRange(year, Number(orgRow?.fiscal_year_start_month) || 1);
  const org = { organization: { _eq: orgId } };
  const monthsOfYear: string[] = [];
  for (let d = range.start.slice(0, 7); d <= range.end.slice(0, 7); d = d.slice(5) === "12" ? `${Number(d.slice(0, 4)) + 1}-01` : `${d.slice(0, 5)}${String(Number(d.slice(5)) + 1).padStart(2, "0")}`) monthsOfYear.push(d);
  const months = { _in: monthsOfYear };
  const [statements, journal, read, books] = await Promise.all([
    buildYearStatements(orgId, orgRow, year, range),
    loadJournal(orgId, { from: "1900-01-01", to: range.end }),
    readItemsBatch<string>({
      ledgerYear: { collection: "ledger_years", filter: { ...org, fiscal_year: { _eq: year } }, fields: ["state", "unpaid_bills"], limit: 1 },
      charges: { collection: "payment_requests", filter: org, fields: ["id", "request_type", "due_date", "fund"], limit: -1 },
      banks: { collection: "bank_accounts", filter: org, fields: ["id", "name"], limit: -1 },
      checks: { collection: "ledger_bank_checks", filter: { ...org, period: months }, fields: ["period", "bank_account", "ledger_balance_cents", "bank_balance_cents", "bank_balance_source", "on_the_way_cents", "agrees"], limit: -1 },
      periods: { collection: "ledger_periods", filter: { ...org, period: months }, fields: ["period", "state", "checked_by", "checked_at", "signed_by", "signed_at"], limit: -1 },
      imports: { collection: "bank_statement_imports", filter: { ...org, state: { _eq: "imported" }, period_end: { _gte: range.start, _lte: range.end } }, fields: ["period_end"], limit: -1 },
      transfers: { collection: "fund_transfers", filter: { ...org, status: { _eq: "done" }, date: { _gte: range.start, _lte: range.end } }, fields: ["id", "date", "from_fund", "to_fund", "amount", "kind", "is_loan", "reason", "status", "vote"], limit: -1 },
      decisions: { collection: "money_approval_decisions", filter: { approval: { organization: { _eq: orgId }, transfer: { date: { _gte: range.start, _lte: range.end } } } }, fields: ["approval.transfer", "office", "decision", "date_created"], limit: -1 },
      budgets: { collection: "budgets", filter: { ...org, fiscal_year: { _eq: year }, state: { _eq: "adopted" } }, fields: ["id", "fund", "adopted_on"], limit: -1 },
      budgetLines: { collection: "budget_lines", filter: { ...org, budget: { fiscal_year: { _eq: year }, state: { _eq: "adopted" } } }, fields: ["budget", "kind", "category", "amount"], limit: -1 },
      expenses: { collection: "payment_expenses", filter: { ...org, status: { _eq: "paid" }, paid_date: { _gte: range.start, _lte: range.end } }, fields: ["vendor", "title", "amount", "paid_date", "receipt.filename_download"], limit: -1 },
      deposits: { collection: "payment_deposits", filter: { ...org, status: { _eq: "closed" }, deposit_date: { _gte: range.start, _lte: range.end } }, fields: ["deposit_date", "reference", "bank_total"], limit: -1 },
      reports: { collection: "hoa_financial_reports", filter: { ...org, fiscal_year: { _eq: year } }, fields: ["title", "period_end", "file.filename_download"], limit: -1 },
    }),
    checkLedgerFor(getTypedDirectus() as never, orgId),
  ]);

  const people: Record<string, string> = {};
  for (const m of (first.members ?? []) as any[]) {
    const u = idOf(m.user);
    if (u) people[u] = [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || "A member";
  }
  const approvalsOf = new Map<string, { office: string | null; decision: string; at: string | null }[]>();
  for (const d of (read.decisions ?? []) as any[]) {
    const t = idOf(d.approval?.transfer);
    if (t) approvalsOf.set(t, [...(approvalsOf.get(t) ?? []), { office: d.office ?? null, decision: String(d.decision), at: d.date_created ?? null }]);
  }
  const budgetOf = new Map(((read.budgets ?? []) as any[]).map((b) => [b.id, b]));
  const uploaded = new Set(((read.imports ?? []) as any[]).map((r) => String(r.period_end).slice(0, 7)));
  const lastLedgerMonth = journal.lines.reduce((m, l) => (l.entry_date > m ? l.entry_date : m), "").slice(0, 7);
  const ly = (read.ledgerYear?.[0] ?? null) as Record<string, any> | null;

  const input: PackInput = {
    orgName: String(orgRow?.name ?? "Community"),
    yearLabel: fiscalYearLabel(year, Number(orgRow?.fiscal_year_start_month) || 1),
    range,
    closed: ly?.state === "closed",
    madeOn: new Date().toISOString(),
    madeBy: people[String((session.user as { id?: unknown }).id ?? "")] ?? "a member",
    rulesVersion: RULES_VERSION,
    tier: statements.tier ? { name: statements.tier.name, citation: statements.tierRule?.citation ?? null, effective_from: statements.tierRule?.effective_from ?? null } : null,
    revenueCents: statements.revenueCents ?? null,
    lines: journal.lines,
    fundNames: journal.fundNames,
    labels: journal.labels,
    statements: statements.statements,
    charges: ((read.charges ?? []) as any[]).map((c) => ({ id: String(c.id), request_type: c.request_type ?? null, due_date: c.due_date ? String(c.due_date).slice(0, 10) : null, fund: idOf(c.fund) })),
    bankNames: Object.fromEntries(((read.banks ?? []) as any[]).map((b) => [String(b.id), String(b.name ?? "Bank account")])),
    bankChecks: ((read.checks ?? []) as any[]).map((c) => ({ period: c.period, bank_account: idOf(c.bank_account) ?? "", ledger_balance_cents: c.ledger_balance_cents ?? null, bank_balance_cents: c.bank_balance_cents ?? null, bank_balance_source: c.bank_balance_source ?? null, on_the_way_cents: c.on_the_way_cents ?? null, agrees: !!c.agrees })),
    periods: ((read.periods ?? []) as any[]).map((p) => ({ period: p.period, state: p.state ?? "open", checked_by: idOf(p.checked_by), checked_at: p.checked_at ?? null, signed_by: idOf(p.signed_by), signed_at: p.signed_at ?? null })),
    monthsWithoutStatement: monthsOfYear.filter((m) => m <= lastLedgerMonth && !uploaded.has(m)),
    transfers: ((read.transfers ?? []) as any[]).map((t) => ({ id: String(t.id), date: t.date ? String(t.date).slice(0, 10) : null, from_fund: idOf(t.from_fund) ?? "", to_fund: idOf(t.to_fund) ?? "", cents: cents(t.amount), kind: t.kind ?? "fund_move", is_loan: !!t.is_loan, reason: String(t.reason ?? ""), status: t.status, approvals: approvalsOf.get(String(t.id)) ?? [], vote: t.vote ? JSON.stringify(t.vote) : null })),
    budget: ((read.budgetLines ?? []) as any[]).map((b) => ({ fund: idOf(budgetOf.get(idOf(b.budget) ?? "")?.fund), kind: b.kind, category: String(b.category), cents: cents(b.amount), adopted_on: budgetOf.get(idOf(b.budget) ?? "")?.adopted_on ?? null })),
    sourceDocs: [
      ...((read.expenses ?? []) as any[]).map((e) => ({ kind: "expense" as const, date: e.paid_date ?? null, who: e.vendor ?? null, cents: cents(e.amount), what: String(e.title ?? ""), file: e.receipt?.filename_download ?? null })),
      ...((read.deposits ?? []) as any[]).map((d) => ({ kind: "deposit" as const, date: d.deposit_date ?? null, who: null, cents: cents(d.bank_total), what: String(d.reference ?? "Deposit"), file: null })),
      ...((read.reports ?? []) as any[]).map((r) => ({ kind: "report" as const, date: r.period_end ?? null, who: null, cents: null, what: String(r.title ?? "Report"), file: r.file?.filename_download ?? null })),
    ],
    unpaidBills: ly?.unpaid_bills ?? null,
    booksCheck: (books ?? []).map((r) => ({ rule: r.rule, title: r.title, ok: r.ok, ...(r.skipped ? { skipped: r.skipped } : {}) })),
    people,
  };
  const pack = buildPack(input);

  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("end", () => resolve());
    archive.on("error", reject);
  });
  for (const f of pack.files) archive.append(f.text, { name: f.name });
  await archive.finalize();
  await done;
  const slug = String(orgRow?.slug ?? "community").replace(/[^a-z0-9-]/gi, "");
  setHeader(event, "Content-Type", "application/zip");
  setHeader(event, "Content-Disposition", `attachment; filename="${slug}-year-end-pack-${year}${input.closed ? "" : "-DRAFT"}.zip"`);
  setHeader(event, "Cache-Control", "no-store");
  return Buffer.concat(chunks);
});
