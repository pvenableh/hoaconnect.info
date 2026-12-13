/**
 * Past Years into the books (package PB.7, docs/spec-past-books.md §9, §11,
 * §13). One read: the year's report (`readPastReport`) with the opening, its
 * adjustments and approvals, and the homes' owners in the gate's batch. Then:
 *
 *   intoBooksOf      what the screen shows: per fund, per home, the year's state
 *   askAdjustment    one fund, through 4.11's writer, the summary PDF attached
 *   bringForward     the homes still owing, ONE batch (`brought_forward`)
 *   postPaidAhead    the paid-ahead money not yet credited, ONE batch (`paid_ahead`)
 *   closeYear / reopenYear
 *
 * Asks are from the fiscal year the start follows only (its figures are the
 * books' first day), by admins and the Treasurer, once the books are open.
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { buildPastYearClosedEntry, buildPastYearReopenedEntry } from "#core/shared/ledger/entries";
import { adjustmentOf, openingOf, type OpeningFund } from "#core/shared/money/opening";
import { paidAheadHomes, paidAheadReason } from "#core/shared/money/paid-ahead";
import {
  adjustmentProposals, batchesOf, broughtForwardProposals, broughtForwardReason, broughtForwardSnapshot, closedWords, closeProblems, creditedWords, fundSnapshot,
  lastPastYear, paidAheadProposals, paidAheadSnapshot, worksheetReason, type IntoBooksAdjustment,
} from "#core/shared/bank/into-books";
import { bankRefId, guardBank } from "#core/server/utils/bank";
import { readPastReport, type PastReportData } from "#core/server/utils/past-report";
import { refusePast } from "#core/server/utils/past-books";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { renderMoneyPdf } from "#core/server/utils/money-pdf";
import { summaryDoc } from "#core/server/utils/past-report-files";
import { ADJUSTMENT_FIELDS, OPENING_FIELDS, OPENING_FUND_FIELDS, householdName, storeOpeningFile, type OpeningAccess, type OpeningContext } from "#core/server/utils/opening";
import { APPROVAL_FIELDS } from "#core/server/utils/money-approvals";
import { paidAheadSpecs } from "#core/server/utils/paid-ahead";
import { askOpeningAdjustment, writeOpeningBatch } from "#core/server/utils/opening-writers";
import { orgName } from "#core/server/utils/org-name";

const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);

/** The opening's reads, keyed apart from the report's. */
function intoBooksSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ibOrg: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "name", "slug", "books_start_date", "fiscal_year_start_month", "timezone", "is_demo"],
      limit: 1,
    },
    ibOpening: { collection: "books_openings", filter: org, fields: [...OPENING_FIELDS], limit: 1 },
    ibAdjustments: { collection: "opening_adjustments", filter: org, fields: [...ADJUSTMENT_FIELDS, "past_year", "worksheet_snapshot"], sort: ["date_created"], limit: -1 },
    ibFunds: { collection: "finance_funds", filter: org, fields: [...OPENING_FUND_FIELDS], limit: -1 },
    ibApprovals: { collection: "money_approvals", filter: { ...org, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: -1 },
    ...paidAheadSpecs(orgId),
  };
}

export interface IntoBooksRead {
  data: PastReportData;
  ctx: OpeningContext;
  adjustments: IntoBooksAdjustment[];
  start: string | null;
  booksOpen: boolean;
  lastYear: number | null;
  /** This year's `past_years` row. */
  yearRow: Record<string, any> | null;
}

export async function readIntoBooks(
  event: H3Event,
  orgId: string,
  year: number,
  opts: { need?: "canRead" | "canUpload" | "canReopen"; doing?: string; write?: boolean } = {},
): Promise<IntoBooksRead> {
  const data = await readPastReport(event, orgId, year, { ...opts, specs: intoBooksSpecs(orgId) });
  const read = data.read;
  const org = (read.ibOrg?.[0] ?? null) as OpeningContext["org"];
  const openingRow = (read.ibOpening?.[0] ?? null) as Record<string, any> | null;
  const adjustments: IntoBooksAdjustment[] = (read.ibAdjustments ?? []).map((r: any) => ({ ...adjustmentOf(r), pastYearId: bankRefId(r.past_year) }));
  const opening = openingOf(openingRow, org?.books_start_date ?? null);
  const ctx: OpeningContext = {
    orgId,
    org,
    openingRow,
    opening,
    adjustments,
    funds: (read.ibFunds ?? []) as OpeningFund[],
    members: read.members ?? [],
    // pastBooksGate refused a write while QuickBooks leads.
    lead: false,
    read,
  };
  const start = org?.books_start_date ? String(org.books_start_date).slice(0, 10) : (opening?.startDate ?? null);
  return {
    data,
    ctx,
    adjustments,
    start,
    booksOpen: !!org?.books_start_date && opening?.state === "open",
    lastYear: start ? lastPastYear(start, startMonthOf(read.fiscalOrg?.[0])) : null,
    yearRow: (read.years ?? []).find((y) => Number(y.year) === year) ?? null,
  };
}

const memberName = (members: readonly any[], userId: unknown): string | null => {
  const m = members.find((x) => bankRefId(x.user) === bankRefId(userId));
  return m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || null : null;
};

function homesOf(r: IntoBooksRead) {
  const households = new Map(r.ctx.members.map((m: any) => [String(m.id), householdName(r.ctx.members, String(m.id))]));
  return r.start ? paidAheadHomes(r.ctx.read.homeLinks ?? [], r.ctx.read.homeUnits ?? [], households, r.start) : [];
}

/** Everything the year's "Into the books" parts show. Money in cents. */
export function intoBooksOf(r: IntoBooksRead, year: number) {
  const { data, ctx, adjustments } = r;
  const report = data.report;
  const viewer = data.viewer;
  const pastYearId = r.yearRow ? String(r.yearRow.id) : null;
  const closed = r.yearRow?.state === "closed";
  const batches = batchesOf(ctx.read.ibApprovals ?? []);
  const homes = homesOf(r);
  const fromYear = adjustments.filter((a) => pastYearId && a.pastYearId === pastYearId);
  const isLast = r.lastYear === year;
  const proposals = ctx.opening && r.booksOpen && isLast
    ? adjustmentProposals({ figures: report.fundFigures, opening: ctx.opening, adjustments, funds: ctx.funds.map((f) => ({ id: String(f.id), status: f.status })), pastYearId })
    : null;
  const brought = isLast && report.hasRates ? broughtForwardProposals({ grid: report.grid, homes, adjustments }) : [];
  const ahead = isLast
    ? paidAheadProposals({ rows: data.bankRows, units: report.grid.map((g) => ({ id: g.unitId, label: g.label })), homes, adjustments, batches }).map((p) => ({ ...p, creditedWords: creditedWords(p) }))
    : [];
  const lists = [...new Set(fromYear.filter((a) => a.kind === "owner" && a.approvalId && batches.get(a.approvalId)).map((a) => a.approvalId!))].map((approvalId) => {
    const lines = fromYear.filter((a) => a.approvalId === approvalId);
    const b = batches.get(approvalId)!;
    return {
      approvalId,
      batch: b.batch,
      count: lines.length,
      cents: lines.reduce((s, a) => s + Math.abs(a.amountCents + a.feesCents), 0),
      status: lines.some((l) => l.status === "proposed") ? "proposed" : (lines[0]?.status ?? "proposed"),
      mine: lines[0]?.requestedBy === viewer.userId,
    };
  });
  const problems = closeProblems({ summary: report, openAdjustments: fromYear.filter((a) => a.status === "proposed").length });
  const canAsk = viewer.access.canUpload && !ctx.org?.is_demo;
  return {
    year,
    startDate: r.start,
    booksOpen: r.booksOpen,
    lastYear: r.lastYear,
    isLastYear: isLast,
    canAsk: canAsk && r.booksOpen && isLast,
    canClose: viewer.access.canUpload && !ctx.org?.is_demo,
    canReopen: viewer.access.canReopen && !ctx.org?.is_demo,
    closed,
    closedWords: closed ? closedWords(r.yearRow?.closed_at ?? null, memberName(ctx.members, r.yearRow?.closed_by)) : null,
    reopenedReason: r.yearRow?.reopened_reason ?? null,
    closeProblems: closed ? [] : problems,
    adjustments: proposals,
    broughtForward: brought,
    paidAhead: ahead,
    lists,
    asked: fromYear.map((a) => ({ id: a.id, kind: a.kind, status: a.status, fundId: a.fundId, unitId: a.unitId, amountCents: a.amountCents + a.feesCents, postedAt: a.postedAt })),
    defaultDocumentId: ctx.opening?.fileIds[0] ?? null,
  };
}

// ── Guards shared by the asks ───────────────────────────────────────────────

function askGuards(r: IntoBooksRead, year: number): { who: OpeningAccess; pastYearId: string } {
  if (!r.booksOpen || !r.ctx.opening) refusePast(409, "books_not_open", "Open the books first. Adjustments are asked once the start date and opening are set.");
  if (r.lastYear !== year) refusePast(409, "not_last_year", `Only ${r.lastYear}, the year before your start, goes into the books.`, { lastYear: r.lastYear });
  if (!r.yearRow) refusePast(409, "no_worksheet", `${year} has no worksheet yet.`);
  const v = r.data.viewer;
  return { who: { userId: v.userId, isAdmin: v.isAdmin, canWrite: true }, pastYearId: String(r.yearRow!.id) };
}

/** The year summary as a PDF in Records › Opening balances: the adjustment's document (W1). */
async function summaryDocument(r: IntoBooksRead, userId: string): Promise<string> {
  const doc = summaryDoc(r.data.report);
  const bytes = await renderMoneyPdf(doc);
  const stored = await storeOpeningFile(r.ctx.orgId, userId, { name: "file", filename: doc.filename, type: "application/pdf", data: bytes } as any);
  await addOrgStorageUsage(r.ctx.orgId, bytes.length);
  return stored.id;
}

// ── Ask for an Adjustment (per fund) ────────────────────────────────────────

export async function askAdjustment(event: H3Event, r: IntoBooksRead, year: number, body: { clientKey: string; fundId: string; amountCents: number | null; documentId: string | null }) {
  const { who, pastYearId } = askGuards(r, year);
  const replay = r.adjustments.find((a) => a.clientKey === body.clientKey);
  if (replay) return { replayed: true, adjustment: { id: replay.id, status: replay.status } };
  const view = intoBooksOf(r, year);
  const p = view.adjustments!.funds.find((f) => f.fundId === body.fundId);
  const f = r.data.report.fundFigures.funds.find((x) => x.fundId === body.fundId);
  if (!p || !f) refusePast(422, "unknown_fund", "That fund has no figures in this year.");
  const amountCents = body.amountCents ?? p!.proposedCents;
  if (!amountCents) refusePast(422, "no_amount", `${p!.name} already opens at what the statements say it should hold.`);
  const documentId = body.documentId ?? (await summaryDocument(r, who.userId));
  return {
    replayed: false,
    ...(await askOpeningAdjustment(event, r.ctx, who, {
      clientKey: body.clientKey,
      kind: "fund",
      fundId: body.fundId,
      amountCents,
      feesCents: 0,
      memberId: null,
      unitId: null,
      year,
      reason: worksheetReason(year),
      documentId,
      worksheet: { pastYearId, snapshot: fundSnapshot(year, f!, p!, amountCents, view.adjustments!.availableCents) },
    })),
  };
}

// ── Bring Forward Balances / Post Paid-Ahead Credits (batches) ─────────────

function pick<T extends { unitId: string; state: string; label: string }>(list: readonly T[], unitIds: readonly string[] | null): T[] {
  const ask = list.filter((p) => p.state === "ask");
  if (!unitIds) return ask;
  const want = new Set(unitIds);
  const named = list.filter((p) => want.has(p.unitId));
  const not = named.filter((p) => p.state !== "ask");
  if (not.length || named.length !== want.size) refusePast(422, "not_proposed", `${not[0]?.label ?? "A home"} has nothing to send to the board.`, { unitIds: not.map((p) => p.unitId) });
  return named;
}

export async function bringForward(event: H3Event, r: IntoBooksRead, year: number, body: { clientKey: string; unitIds: string[] | null; documentId: string | null }) {
  const { who, pastYearId } = askGuards(r, year);
  if (!r.data.report.hasRates) refusePast(409, "no_rates", "Add the past rates first: what each home owed comes from them.");
  const prior = r.adjustments.filter((a) => a.clientKey?.startsWith(`${body.clientKey}:`));
  const view = intoBooksOf(r, year);
  const chosen = prior.length ? [] : pick(view.broughtForward, body.unitIds);
  if (!prior.length && !chosen.length) refusePast(422, "nothing", "No home owes more than has been brought forward.");
  const grid = new Map(r.data.report.grid.map((g) => [g.unitId, g]));
  const documentId = prior[0]?.documentId ?? body.documentId ?? (await summaryDocument(r, who.userId));
  const out = await writeOpeningBatch(event, r.ctx, who, {
    kind: "brought_forward",
    clientKey: body.clientKey,
    hold: false,
    documentId,
    year,
    lines: chosen.map((p) => ({
      memberId: p.memberId!,
      unitId: p.unitId,
      cents: p.proposedCents,
      reason: broughtForwardReason(year, r.start!, p.behind),
      worksheet: { pastYearId, snapshot: broughtForwardSnapshot(year, grid.get(p.unitId)!, p) },
    })),
  });
  return { replayed: out.replayed, approval: out.approval, count: out.made.length, phrase: out.phrase };
}

export async function postPaidAhead(event: H3Event, r: IntoBooksRead, year: number, body: { clientKey: string; unitIds: string[] | null; hold: boolean; documentId: string | null }) {
  const { who, pastYearId } = askGuards(r, year);
  const prior = r.adjustments.filter((a) => a.clientKey?.startsWith(`${body.clientKey}:`));
  const view = intoBooksOf(r, year);
  const chosen = prior.length ? [] : pick(view.paidAhead, body.unitIds);
  if (!prior.length && !chosen.length) refusePast(422, "nothing", "Every home's paid-ahead money is credited already.");
  // The cash is in the opening bank balance: the opening's statement is the document, as PB.A's lists.
  const documentId = prior[0]?.documentId ?? body.documentId ?? r.ctx.opening?.fileIds[0] ?? (await summaryDocument(r, who.userId));
  const out = await writeOpeningBatch(event, r.ctx, who, {
    kind: "paid_ahead",
    clientKey: body.clientKey,
    hold: body.hold,
    documentId,
    year: Number(r.start!.slice(0, 4)),
    lines: chosen.map((p) => ({
      memberId: p.memberId!,
      unitId: p.unitId,
      cents: p.proposedCents,
      reason: paidAheadReason(r.start!, `from the association's ${year} bank statements`),
      worksheet: { pastYearId, snapshot: paidAheadSnapshot(year, p) },
    })),
  });
  return { replayed: out.replayed, approval: out.approval, count: out.made.length, phrase: out.phrase };
}

// ── Close and reopen ────────────────────────────────────────────────────────

const actorOf = (r: IntoBooksRead): LedgerActor => {
  const m = r.ctx.members.find((x: any) => bankRefId(x.user) === r.data.viewer.userId);
  return { userId: r.data.viewer.userId, name: m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || "Someone" : "Someone", email: m?.email ?? null };
};

export async function closeYear(r: IntoBooksRead, year: number) {
  if (!r.yearRow) refusePast(409, "no_worksheet", `${year} has no worksheet yet.`);
  if (r.yearRow!.state === "closed") return { closed: true, already: true };
  const problems = intoBooksOf(r, year).closeProblems;
  if (problems.length) refusePast(409, problems[0]!.reason, problems.length === 1 ? problems[0]!.message : `${year} is not ready to close.`, { problems });
  const now = new Date().toISOString();
  await guardBank(() => getTypedDirectus().request(updateItem("past_years", r.yearRow!.id, { state: "closed", closed_at: now, closed_by: r.data.viewer.userId })));
  const actor = actorOf(r);
  await writeAuditEntry(
    buildPastYearClosedEntry({ organizationId: r.ctx.orgId, organizationName: await orgName(r.ctx.orgId), year, actor, occurredAt: now }),
  ).catch((e) => console.error("[past-books] ledger write failed:", e));
  return { closed: true, already: false, closedAt: now };
}

export async function reopenYear(r: IntoBooksRead, year: number, reason: string) {
  if (!r.yearRow) refusePast(409, "no_worksheet", `${year} has no worksheet yet.`);
  if (r.yearRow!.state !== "closed") refusePast(409, "not_closed", `${year} is not closed.`);
  const why = reason.trim();
  if (!why) refusePast(422, "no_reason", "Say why it is reopened: the reason goes on the record.");
  const now = new Date().toISOString();
  await guardBank(() =>
    getTypedDirectus().request(updateItem("past_years", r.yearRow!.id, { state: "working", closed_at: null, closed_by: null, reopened_reason: why.slice(0, 2000) })),
  );
  await writeAuditEntry(
    buildPastYearReopenedEntry({ organizationId: r.ctx.orgId, organizationName: await orgName(r.ctx.orgId), year, reason: why, actor: actorOf(r), occurredAt: now }),
  ).catch((e) => console.error("[past-books] ledger write failed:", e));
  return { closed: false };
}
