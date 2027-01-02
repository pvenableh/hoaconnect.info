/**
 * The reads behind What It Cost You and Cost by Home
 * (docs/plan-nested-projects.md §4.5; the sums are core/shared/projects/home-costs.ts).
 *
 * Whoever reads the books gets every home. Anyone else gets their own homes
 * only, by the rules Earlier History has: an owner's own links, each with a
 * start date, and only months the board shared. Figures only: no bank words,
 * payer, account, or another home ever leaves here for an owner, and neither
 * does the project's total.
 */
import type { H3Event } from "h3";
import { requireAnyModule } from "#core/server/utils/addons";
import { bankRefId, booksStartFrom, booksStartSpecs } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { OWNER_LINE_KINDS, SHARE_YEAR_FIELDS } from "#core/server/utils/earlier-history";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { readFundRows } from "#core/server/utils/funds";
import { unitWords } from "#core/server/utils/my-account";
import { pastBooksGate } from "#core/server/utils/past-books";
import { homeOwedOut, homeOwedReady, homeOwedSpec } from "#core/server/utils/project-home-owed";
import { projectPaymentsReady } from "#core/server/utils/project-payments";
import { isPastRow } from "#core/shared/bank/row-lines";
import { sharedMonthsOf } from "#core/shared/finance/month-sources";
import { fiscalYearOf } from "#core/shared/finance/reports";
import { toCents } from "#core/shared/loans/view";
import { homesWithoutStart, ownershipOf } from "#core/shared/money/earlier-history";
import { costByHome, costOfMyHomes, ownerBlockers, type HomeCostsAnswer, type HomePayment } from "#core/shared/projects/home-costs";
import { sharesOf, standingOf } from "#core/shared/projects/home-owed";
import { wholeCost } from "#core/shared/projects/phases";
import { isUuid } from "#core/shared/uuid";

const centsOf = (v: unknown): number => toCents(v) ?? 0;
const day = (v: unknown): string => String(v ?? "").slice(0, 10);

/** What the caller may do with the community's books; null when they may not read them. Any other failure is thrown. */
async function booksAccess(event: H3Event, orgId: string) {
  try {
    return (await pastBooksGate(event, orgId, "canRead", "What a project cost each home", { write: false })).viewer.access;
  } catch (e) {
    if ((e as { statusCode?: number })?.statusCode === 403) return null;
    throw e;
  }
}

export async function readHomeCosts(event: H3Event, orgId: string, projectId: string): Promise<HomeCostsAnswer> {
  if (!isUuid(orgId) || !isUuid(projectId)) throw createError({ statusCode: 404, message: "Project not found" });
  const access = await getProjectAccess(event, orgId);
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const org = { organization: { _eq: orgId } };
  const first = (await readItemsBatch({
    project: { collection: "hoa_projects", fields: ["id", "member_visible", "actual_spend"], filter: { ...org, id: { _eq: projectId } }, limit: 1 },
    phases: { collection: "hoa_projects", fields: ["id", "status", "actual_spend"], filter: { ...org, parent_project: { _eq: projectId } }, limit: -1 },
    funds: { collection: "finance_funds", fields: ["id", "name", "project"], filter: { ...org, project: { _nnull: true } }, limit: -1 },
  } as any)) as Record<string, any[]>;
  const project = first.project?.[0];
  if (!project) throw createError({ statusCode: 404, message: "Project not found" });
  if (!access.elevated && !project.member_visible) throw createError({ statusCode: 403, message: "Not authorized" });

  const phases = first.phases ?? [];
  const here = [projectId, ...phases.map((p) => String(p.id))];
  const funds = (first.funds ?? []).filter((f) => here.includes(bankRefId(f.project) ?? ""));
  const books = access.elevated ? await booksAccess(event, orgId) : null;
  const all = !!books;
  const empty: HomeCostsAnswer = { view: all ? "all" : "own", homes: [], funds: [], mayBeLow: false, blockers: [] };
  if (!funds.length || (!all && !memberId)) return empty;

  const ids = funds.map((f) => String(f.id));
  const links = (filter: Record<string, unknown>) => ({
    collection: "hoa_member_units",
    fields: ["id", "unit_id", "member_id.member_type", "member_type", "start_date", "end_date", "status"],
    filter: { ...filter, unit_id: { organization: { _eq: orgId } } },
    limit: -1,
  });
  const read = (await readFundRows(orgId, {
    fees: false,
    extra: {
      ...booksStartSpecs(orgId),
      links: links(all ? {} : { member_id: { id: { _eq: String(memberId) } } }),
      units: { collection: "hoa_units", fields: ["id", "unit_number", "status", "voting_weight"], filter: org, limit: -1 },
      shareOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
      years: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, source: { _neq: "reference_ledger" } }, limit: -1 },
      lines: {
        collection: "bank_row_lines",
        fields: ["id", "unit", "amount", "category", ...(all ? ["note"] : []), "row.id", "row.date", "row.source"],
        filter: { ...org, fund: { _in: ids }, kind: { _in: [...OWNER_LINE_KINDS] }, confirmed_by: { _nnull: true }, row: { removed_at: { _null: true }, pending: { _eq: false } } },
        limit: -1,
      },
      // Money into the funds' own accounts, and what of it is labelled: whether a home's figure may be low.
      moneyIn: { collection: "bank_transactions", fields: ["id", "date", "source"], filter: { ...org, account: { fund: { _in: ids } }, amount: { _gt: 0 }, removed_at: { _null: true }, pending: { _eq: false } }, limit: -1 },
      labelled: { collection: "bank_row_lines", fields: ["row"], filter: { ...org, confirmed_by: { _nnull: true }, row: { account: { fund: { _in: ids } } } }, limit: -1 },
      allocationUnits: { collection: "payment_allocations", fields: ["id", "payment_request.unit"], filter: { ...org, fund: { _in: ids } }, limit: -1 },
      ...(projectPaymentsReady() ? { paid: { collection: "project_payments", fields: ["id", "project", "amount"], filter: { ...org, project: { _in: here } }, limit: -1 } } : {}),
      ...(all ? { charges: { collection: "payment_requests", fields: ["id", "unit", "title", "due_date", "amount", "status"], filter: { ...org, fund: { _in: ids }, unit: { _nnull: true }, status: { _nin: ["draft", "canceled"] } }, limit: -1 } } : {}),
      ...(all && homeOwedReady() ? { homeOwed: homeOwedSpec(orgId, projectId) } : {}),
      spending: { collection: "payment_expenses", fields: ["id", "project", "amount"], filter: { ...org, project: { _in: here } }, limit: -1 },
    },
  })) as Record<string, any>;

  const start = booksStartFrom(read);
  const isPast = (r: any) => isPastRow({ date: day(r.date), source: r.source }, start);
  const unitOf = new Map<string, string | null>((read.allocationUnits ?? []).map((a: any) => [String(a.id), bankRefId(a.payment_request?.unit)]));
  // Dues wired to the fund's account are not a cost of the project.
  const payments: HomePayment[] = [
    ...(read.lines ?? []).filter((l: any) => l.row && isPast(l.row) && l.category !== "dues").map((l: any) => ({ unitId: bankRefId(l.unit), date: day(l.row.date), cents: centsOf(l.amount), past: true, note: l.note ?? null })),
    ...(read.allocations ?? [])
      .filter((a: any) => ids.includes(bankRefId(a.fund) ?? "") && a.payment_request)
      .map((a: any) => ({ unitId: unitOf.get(String(a.id)) ?? null, date: day(a.date), cents: centsOf(a.amount), past: false })),
  ];
  const labelled = new Set((read.labelled ?? []).map((l: any) => bankRefId(l.row)));
  const moneyOf = (p: any) => ({
    id: String(p.id),
    status: p.status,
    actual_spend: p.actual_spend,
    payments: (read.paid ?? []).filter((x: any) => bankRefId(x.project) === String(p.id)).map((x: any) => ({ id: String(x.id), date: "", amount: Number(x.amount) || 0, label: "Payment", stepId: null, hasPaper: null, vendorId: null })),
    expense_total: (read.spending ?? []).filter((x: any) => bankRefId(x.project) === String(p.id)).reduce((n: number, x: any) => n + centsOf(x.amount), 0) / 100,
  });
  const cost = Math.round(wholeCost({ ...moneyOf(project), phases: phases.map(moneyOf) }).paid * 100);
  const labels = new Map<string, string>((read.units ?? []).map((u: any) => [String(u.id), unitWords(u.unit_number)]));
  const startMonth = startMonthOf(read.shareOrg?.[0]);
  const shared = sharedMonthsOf(read.years ?? [], startMonth, start);
  const ownerLinks = (read.links ?? []).map((l: any) => ({
    unitId: bankRefId(l.unit_id),
    memberType: l.member_type ?? null,
    memberDefault: l.member_id?.member_type ?? null,
    start: l.start_date ?? null,
    end: l.end_date ?? null,
    archived: l.status === "archived",
  }));
  const answer = {
    ...empty,
    funds: funds.map((f) => String(f.name ?? "Fund")),
    mayBeLow: payments.some((p) => !p.unitId && p.cents > 0) || (read.moneyIn ?? []).some((r: any) => isPast(r) && !labelled.has(String(r.id))),
  };
  if (!all) return { ...answer, homes: costOfMyHomes(payments, ownershipOf(ownerLinks), shared, labels, cost) };

  const unshared = payments.filter((p) => p.past && p.unitId && !shared.has(p.date.slice(0, 7))).map((p) => fiscalYearOf(p.date, startMonth));
  const from = payments.map((p) => p.date).sort()[0];
  const homes = costByHome(payments, labels, cost);
  const owed = ((read.homeOwed ?? []) as any[]).map(homeOwedOut);
  // A home no longer in use carries no share, unless money was paid for it.
  const paid = new Set(homes.map((h) => h.unitId));
  const shares = sharesOf((read.units ?? []).filter((u: any) => !["inactive", "archived"].includes(u.status) || paid.has(String(u.id))).map((u: any) => ({ unitId: String(u.id), weight: u.voting_weight == null ? null : Number(u.voting_weight) })));
  const charges = (read.charges ?? []).map((c: any) => ({ unitId: String(bankRefId(c.unit)), title: String(c.title ?? "Invoice"), due: c.due_date ? day(c.due_date) : null, cents: centsOf(c.amount) }));
  return {
    ...answer,
    homes,
    standing: { homes: standingOf(homes, owed, payments, labels, shares, cost, charges), on: owed.map((o) => o.on).sort().at(-1) ?? null, canEdit: books.canLabel && homeOwedReady() },
    blockers: ownerBlockers({ visible: project.member_visible === true, unsharedYears: unshared, homesWithoutStart: from ? homesWithoutStart(ownerLinks, from).length : 0 }),
  };
}
