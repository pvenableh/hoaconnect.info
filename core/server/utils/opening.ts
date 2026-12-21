/**
 * The opening routes' shared reads and guards (package 4.11,
 * docs/spec-payments-desk.md §21). Every route reads once (`openingSpecs`)
 * and answers who may do what from the same rows:
 *
 *   read   admin, every board seat (money:read), a manager with the
 *          `bookkeeper` grant (D-51, D-80: read only)
 *   write  admin, the Treasurer office (money:bill, D-74). An ask that came
 *          from the past-books worksheet (`past_year` set) may also be
 *          withdrawn, and its notices held, by the Secretary (records:keep,
 *          PB.9c)
 *
 * Guards, in order: role → `requireAnyModule(payments, funds)` → QuickBooks
 * (writes; D-79). Demo communities are read only.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import { adjustedSince, adjustmentOf, openingOf, openingPhraseOf, underReview, type AdjustmentRecord, type OpeningFund, type OpeningRecord } from "#core/shared/money/opening";
import { batchAmount, batchPhrase, openingBatchOf } from "#core/shared/money/paid-ahead";
import { readBatchWithOwners, refuseNotOurs } from "./quickbooks";
import type { Owner } from "#core/shared/quickbooks/owners";
import { keepsRecords, orgHatsFrom, requireMoneyBillFrom, requireRecordsKeepFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";
import { storeRecordUpload } from "./private-uploads";

export const OPENING_FIELDS = [
  "id", "state", "statement_lines", "statement_total", "fund_lines", "under_review_opening", "files", "note", "opened_at", "opened_by", "created_by", "date_created",
] as const;
export const ADJUSTMENT_FIELDS = [
  "id", "kind", "fund", "amount", "fees_amount", "member", "unit", "year", "reason", "document", "status", "approval", "requested_by", "posted_at", "posted_rows", "client_key", "date_created", "past_year",
] as const;
export const OPENING_FUND_FIELDS = ["id", "name", "kind", "status", "opening_balance", "opening_balance_date", "date_created"] as const;

/** The reads every opening route makes, in one batch. `extra` adds a route's own. */
export function openingSpecs(orgId: string, extra: Record<string, any> = {}): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    members: orgMembersSpec(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "name", "slug", "books_start_date", "fiscal_year_start_month", "timezone", "is_demo"],
      limit: 1,
    },
    opening: { collection: "books_openings", filter: org, fields: [...OPENING_FIELDS], limit: 1 },
    adjustments: { collection: "opening_adjustments", filter: org, fields: [...ADJUSTMENT_FIELDS], sort: ["date_created"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: [...OPENING_FUND_FIELDS], limit: -1 },
    ...extra,
  };
}

export interface OpeningContext {
  orgId: string;
  org: { id: string; name?: string | null; slug?: string | null; books_start_date?: string | null; fiscal_year_start_month?: number | null; timezone?: string | null; is_demo?: boolean | null } | null;
  opening: OpeningRecord | null;
  openingRow: Record<string, any> | null;
  adjustments: AdjustmentRecord[];
  funds: OpeningFund[];
  members: any[];
  lead: boolean;
  /** Who owns charges (spec-quickbooks-push.md §6). */
  chargeOwner: Owner;
  read: Record<string, any[]>;
}

export async function readOpening(orgId: string, extra: Record<string, any> = {}): Promise<OpeningContext> {
  const { read, lead, owners } = await readBatchWithOwners(readItemsBatch, openingSpecs(orgId, extra), orgId);
  const org = (read.org?.[0] ?? null) as OpeningContext["org"];
  const openingRow = (read.opening?.[0] ?? null) as Record<string, any> | null;
  return {
    orgId,
    org,
    openingRow,
    opening: openingOf(openingRow, org?.books_start_date ?? null),
    adjustments: (read.adjustments ?? []).map((r: any) => adjustmentOf(r)),
    funds: (read.funds ?? []) as OpeningFund[],
    members: read.members ?? [],
    lead,
    chargeOwner: owners.charge,
    read,
  };
}

export interface OpeningAccess {
  userId: string;
  isAdmin: boolean;
  canWrite: boolean;
  /** Admin, the Treasurer or the Secretary: may manage a worksheet's asks. */
  canKeep?: boolean;
}

/** 403 unless the caller reads the books or holds the bookkeeper grant. */
export async function requireOpeningRead(event: H3Event, ctx: OpeningContext): Promise<OpeningAccess> {
  const hats = await orgHatsFrom(event, ctx.members, seatsOfMembers(ctx.members, ctx.orgId));
  const caps = capabilitiesFor(hats.offices);
  const canRead = hats.isAdmin || caps.includes("money:read") || hats.managerGrants?.bookkeeper === true;
  if (!canRead) throw createError({ statusCode: 403, message: "Board or admin access required" });
  await requireAnyModule(event, ctx.orgId, ["payments", "funds"]);
  return { userId: hats.userId, isAdmin: hats.isAdmin, canWrite: hats.isAdmin || caps.includes("money:bill"), canKeep: hats.isAdmin || keepsRecords(caps) };
}

/** Every line came from the past-books worksheet (and there is at least one). */
export const fromWorksheet = (lines: readonly (Pick<AdjustmentRecord, "pastYearId"> | undefined)[]): boolean => lines.length > 0 && lines.every((a) => !!a?.pastYearId);

/**
 * 403 unless admin or the Treasurer office; then the module, QuickBooks (409)
 * and demo (403). `worksheet`: the ask at hand came from the past-books
 * worksheet, so the Secretary passes too. Never set it for the live opening's
 * own writes.
 */
export async function requireOpeningWrite(event: H3Event, ctx: OpeningContext, opts: { worksheet?: boolean } = {}): Promise<OpeningAccess> {
  const require = opts.worksheet ? requireRecordsKeepFrom : requireMoneyBillFrom;
  const who = await require(event, ctx.members, seatsOfMembers(ctx.members, ctx.orgId));
  await requireAnyModule(event, ctx.orgId, ["payments", "funds"]);
  refuseNotOurs(ctx.chargeOwner, "charge");
  if (ctx.org?.is_demo) throw createError({ statusCode: 403, message: "The demo community's books are read only." });
  return { ...who, canWrite: true };
}

/** A 409/422 with a reason the screen can read. */
export function refuseOpening(statusCode: number, message: string, reason?: string, extra: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: message, message, data: { reason: reason ?? null, ...extra } });
}

/** True once the books are open: the start date is set and the record says so. */
export const booksOpen = (ctx: Pick<OpeningContext, "org" | "opening">): boolean => !!ctx.org?.books_start_date && ctx.opening?.state === "open";

/** A file named by the community's opening or one of its adjustments. */
export function openingFileIds(ctx: Pick<OpeningContext, "opening" | "adjustments">): Set<string> {
  return new Set([...(ctx.opening?.fileIds ?? []), ...ctx.adjustments.map((a) => a.documentId).filter((x): x is string => !!x)]);
}

/** The household's name from the members read. */
export function householdName(members: readonly any[], memberId: string | null): string | null {
  const m = members.find((x) => String(x.id) === memberId);
  return m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "A household" : null;
}

/** A statement or document upload: PDF or photo, 4 MB, Records › Opening balances (D-71). */
export async function storeOpeningFile(orgId: string, userId: string, part: Parameters<typeof storeRecordUpload>[2]) {
  return storeRecordUpload(orgId, userId, part, {
    record: "opening",
    accept: ["pdf", "jpeg", "png", "webp"],
    maxBytes: 4 * 1024 * 1024,
    missing: "Attach the statement or the accountant's document.",
    wrongKind: "Attach a PDF or a photo (JPEG, PNG or WebP).",
    tooBig: "That file is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "opening",
  });
}

/** An opening approval's subject for the decide route and its notices: the adjustment's phrase. */
export async function openingSubjectOf(orgId: string, adjustmentId: string | null, lines?: unknown): Promise<{ id: string; status: string; phrase: string; amount: number } | null> {
  if (!adjustmentId) return null;
  // A batch reads as the whole list: "Post paid-ahead credits for 34 homes, …", "Bring forward balances for 5 homes, …".
  const batch = openingBatchOf(lines);
  if (batch) {
    const read = await readItemsBatch({
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "books_start_date"], limit: 1 },
      adjustment: { collection: "opening_adjustments", filter: { id: { _eq: adjustmentId }, organization: { _eq: orgId } }, fields: ["id", "status"], limit: 1 },
    });
    const row = read.adjustment?.[0];
    if (!row) return null;
    const start = read.org?.[0]?.books_start_date ? String(read.org[0].books_start_date).slice(0, 10) : null;
    return { id: String(row.id), status: String(row.status), phrase: batchPhrase(batch, start), amount: batchAmount(batch) / 100 };
  }
  const read = await readItemsBatch({
    adjustment: { collection: "opening_adjustments", filter: { id: { _eq: adjustmentId }, organization: { _eq: orgId } }, fields: [...ADJUSTMENT_FIELDS], limit: 1 },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "name"], limit: -1 },
    members: { collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: ["id", "first_name", "last_name", "email"], limit: -1 },
  });
  const row = read.adjustment?.[0];
  if (!row) return null;
  const a = adjustmentOf(row);
  const fund = (read.funds ?? []).find((f: any) => String(f.id) === a.fundId)?.name ?? null;
  return { id: a.id, status: a.status, phrase: openingPhraseOf(a, { fund, household: householdName(read.members ?? [], a.memberId) }), amount: (a.amountCents + a.feesCents) / 100 };
}

/**
 * The reads a screen adds to its own batch to show the line under review
 * (the Money hub, the Reports tab, the funds list, §21.6). Keys are prefixed
 * so they ride along with any route's batch.
 */
export function openingLineSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    booksOrg: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "books_start_date"], limit: 1 },
    booksOpening: { collection: "books_openings", filter: org, fields: ["id", "state", "statement_total", "fund_lines", "under_review_opening"], limit: 1 },
    booksAdjustments: { collection: "opening_adjustments", filter: { ...org, status: { _eq: "posted" } }, fields: ["id", "kind", "fund", "amount", "status", "posted_at"], limit: -1 },
  };
}

export interface OpeningLine {
  startDate: string;
  underReviewCents: number;
  underReviewOpenedCents: number;
  adjustedSince: Array<{ id: string; fundId: string | null; cents: number; postedAt: string | null }>;
}

/** The line from `openingLineSpecs`' rows; null while the books are not open (or QuickBooks leads, D-79). */
export function openingLineFrom(read: Record<string, any[] | undefined>, opts: { lead?: boolean } = {}): OpeningLine | null {
  const start = read.booksOrg?.[0]?.books_start_date ?? null;
  const opening = openingOf(read.booksOpening?.[0] ?? null, start);
  if (opts.lead || !start || opening?.state !== "open") return null;
  const adjustments = (read.booksAdjustments ?? []).map((r: any) => adjustmentOf(r));
  return {
    startDate: String(start).slice(0, 10),
    underReviewCents: underReview(opening, adjustments),
    underReviewOpenedCents: opening.underReviewOpeningCents,
    adjustedSince: adjustedSince(adjustments),
  };
}
