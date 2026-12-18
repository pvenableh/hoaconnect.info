/**
 * Reference reports, server side (docs/spec-finance-levels.md §3, §4): who may
 * read and write them, the PDF store, the bodies the routes take, and who may
 * open a report's file through the asset proxy.
 *
 * No Directus policy covers `hoa_financial_reports`: every read and write is a
 * route on the app token, and every read here carries the org filter.
 *
 * Who (spec §3, Decided 4):
 *   - every active member reads a PUBLISHED report whose audience is `owners`;
 *   - drafts, withdrawn reports and `board` reports are for the books: an
 *     admin, a board seat (money:read) and a manager with the `documents` grant;
 *   - upload, edit, publish and withdraw: an admin, a board seat (money:enter)
 *     and a manager with the `documents` grant; deleting a draft is its
 *     uploader's or an admin's.
 *
 * The level gate is `requireModule(event, orgId, "financial_reports")`
 * (addons.ts, which reads `featureOn`), called after the role is decided.
 */
import type { H3Event } from "h3";
import { z } from "zod";
import { capabilitiesFor } from "#core/shared/permissions";
import { storeRecordUpload, type UploadPart } from "./private-uploads";
import { ORG_GATE_KEY, rememberOrgGate, requireModule } from "./addons";
import { orgHatsFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";
import { fiscalYearOf, type ReportType } from "#core/shared/finance/reports";

export const REPORT_TYPES = [
  "balance_sheet", "income_statement", "budget", "budget_vs_actual", "reserve_study", "audit", "tax_return", "bank_statement", "other",
] as const satisfies readonly ReportType[];
export const REPORT_SOURCES = ["manager", "bookkeeper", "board", "bank"] as const;
export const REPORT_AUDIENCES = ["owners", "board"] as const;

export const REPORT_FIELDS = [
  "id", "organization", "title", "report_type", "period_start", "period_end", "fiscal_year", "file", "source", "status", "audience",
  "fund", "notes", "published_at", "published_by", "user_created", "date_created", "date_updated",
] as const;

/** One PDF per request, under the host's 4.5 MB body limit (as a receipt). */
export const REPORT_MAX_BYTES = 4 * 1024 * 1024;

/** PDF only in Phase 2 (Decided 7). */
export async function storeFinancialReportFile(orgId: string, userId: string, part: UploadPart | undefined) {
  return storeRecordUpload(orgId, userId, part, {
    record: "financialReport",
    accept: ["pdf"],
    maxBytes: REPORT_MAX_BYTES,
    missing: "Attach the report as a PDF.",
    wrongKind: "A report has to be a PDF.",
    tooBig: "That PDF is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "report",
  });
}

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : ((v as { id?: unknown } | null)?.id as string | undefined) ?? null;

export interface ReportViewer {
  userId: string;
  isAdmin: boolean;
  /** An active member, or an admin. */
  isMember: boolean;
  /** Drafts, withdrawn and board reports (spec §3). */
  readsBooks: boolean;
  /** Upload, edit, publish, withdraw. */
  writes: boolean;
  /** An admin or the Treasurer (money:bill): who opens a typed month's statement. */
  bills: boolean;
}

/**
 * The caller's rights from the memberships a route already read
 * (`orgMembersSpec`): admin; a board seat by money:read / money:enter; a
 * property manager by the `documents` or `bookkeeper` grant. 403 unless a member or admin.
 */
export async function reportViewerFrom(event: H3Event, members: readonly any[], orgId: string): Promise<ReportViewer> {
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  if (!hats.isAdmin && !hats.isMember) throw createError({ statusCode: 403, message: "Members of this community only." });
  const caps = capabilitiesFor(hats.offices);
  const documents = hats.managerGrants?.documents === true;
  // An outside firm's `bookkeeper` grant reads and posts reports too (D-51).
  const bookkeeper = hats.managerGrants?.bookkeeper === true;
  return {
    userId: hats.userId,
    isAdmin: hats.isAdmin,
    isMember: true,
    readsBooks: hats.isAdmin || caps.includes("money:read") || documents || bookkeeper,
    writes: hats.isAdmin || caps.includes("money:enter") || documents || bookkeeper,
    bills: hats.isAdmin || caps.includes("money:bill"),
  };
}

export function requireReportWriter(viewer: ReportViewer): void {
  if (!viewer.writes) throw createError({ statusCode: 403, message: "Only the board, an admin, a manager with Documents or the bookkeeper can post reports." });
}

/** Whether the caller may read this report (the owner shape's rule, or the books'). */
export function mayReadReport(viewer: ReportViewer, report: { status?: string | null; audience?: string | null }): boolean {
  if (viewer.readsBooks) return true;
  return report.status === "published" && (report.audience ?? "owners") === "owners";
}

/** The org row's fields the report routes read, beside the gate's. */
export const REPORT_ORG_FIELDS = ["id", "name", "modules", "feature_locks", "active_addons", "is_demo", "fiscal_year_start_month"] as const;

export const startMonthOf = (org: { fiscal_year_start_month?: unknown } | null | undefined): number => {
  const n = Math.trunc(Number(org?.fiscal_year_start_month));
  return n >= 1 && n <= 12 ? n : 1;
};

export const fiscalYearFor = (periodEnd: string, org: { fiscal_year_start_month?: unknown } | null | undefined): number =>
  fiscalYearOf(periodEnd, startMonthOf(org));

// ── Bodies ──────────────────────────────────────────────────────────────────

const day = z.string().date("Use a date like 2026-06-30.");
const text = (max: number) => z.string().trim().max(max);

/** The multipart fields of POST (strings; "" reads as not given). */
export const createReportFields = z.object({
  report_type: z.enum(REPORT_TYPES, { message: "Pick a report type." }),
  period_start: day.nullable().optional(),
  period_end: day,
  title: text(160).optional(),
  source: z.enum(REPORT_SOURCES).optional(),
  audience: z.enum(REPORT_AUDIENCES).optional(),
  notes: text(5000).nullable().optional(),
  publish: z.boolean().optional(),
});

export const patchReportBody = z.object({
  orgId: z.string().min(1, "orgId is required"),
  report: z
    .object({
      title: text(160).min(1, "Give the report a title.").optional(),
      report_type: z.enum(REPORT_TYPES).optional(),
      period_start: day.nullable().optional(),
      period_end: day.optional(),
      source: z.enum(REPORT_SOURCES).optional(),
      audience: z.enum(REPORT_AUDIENCES).optional(),
      notes: text(5000).nullable().optional(),
      status: z.enum(["published", "withdrawn"]).optional(),
      reason: text(300).optional(),
    })
    .strict(),
});

export const reportBodyError = (parsed: { error?: { issues: Array<{ message: string }> } | null }) =>
  createError({ statusCode: 400, message: parsed.error?.issues[0]?.message ?? "Check the report and try again." });

// ── The asset proxy's rule ──────────────────────────────────────────────────

/**
 * True or false when a report names this file; null when none does (then it is
 * served to no one). A published `owners` report opens to every member of its
 * community; a draft, a withdrawn report and a `board` report open to the
 * books' readers only (spec §3). A file two communities name opens only if the
 * caller may open it in one.
 */
export async function mayOpenFinancialReportFile(event: H3Event, fileId: string): Promise<boolean | null> {
  let reports: Array<{ organization?: unknown; status?: string | null; audience?: string | null }>;
  try {
    reports = (await readItemsBatch({
      named: { collection: "hoa_financial_reports", filter: { file: { _eq: fileId } }, fields: ["id", "organization", "status", "audience"], limit: 20 },
    })).named;
  } catch {
    return null;
  }
  if (!reports.length) return null;
  for (const orgId of new Set(reports.map((r) => idOf(r.organization)).filter((v): v is string => !!v))) {
    const { members } = await readItemsBatch({ members: orgMembersSpec(orgId) });
    let viewer: ReportViewer;
    try {
      viewer = await reportViewerFrom(event, members, orgId);
    } catch {
      continue;
    }
    if (reports.some((r) => idOf(r.organization) === orgId && mayReadReport(viewer, r))) return true;
  }
  return false;
}

// ── The routes' shared read and ledger write ────────────────────────────────

/**
 * One batch: the community's memberships (the caller's hats), its org row (the
 * level gate and the fiscal year) and the route's own `extra` specs. The role
 * is decided first, then the module (addons.ts: a member never learns what a
 * community lacks).
 */
export async function readReportContext(
  event: H3Event,
  orgId: string,
  extra: Record<string, any> = {}
): Promise<{ rows: Record<string, any[]>; viewer: ReportViewer; org: any }> {
  const rows = (await readItemsBatch({
    ...extra,
    members: orgMembersSpec(orgId),
    [ORG_GATE_KEY]: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: REPORT_ORG_FIELDS, limit: 1 },
  } as any)) as Record<string, any[]>;
  const org = rememberOrgGate(event, orgId, rows);
  const viewer = await reportViewerFrom(event, rows.members ?? [], orgId);
  await requireModule(event, orgId, "financial_reports");
  return { rows, viewer, org };
}

/** Write a ledger entry; a failure is logged, never thrown (the report is saved). */
export async function recordReportEntry(entry: Parameters<typeof writeAuditEntry>[0]): Promise<boolean> {
  try {
    await writeAuditEntry(entry);
    return true;
  } catch (e) {
    console.error("[financial-reports] ledger write failed:", e);
    return false;
  }
}

/** What an entry needs of a report row. */
export const subjectOf = (r: any) => ({
  reportId: String(r.id),
  title: String(r.title),
  reportType: String(r.report_type),
  periodStart: (r.period_start ?? null) as string | null,
  periodEnd: String(r.period_end),
  audience: (r.audience === "board" ? "board" : "owners") as "owners" | "board",
});

/** The row as the books see it; `fund` only where funds are on. */
export function reportOut(r: any, fundsOn: boolean) {
  const { fund, user_created, ...rest } = r;
  return { ...rest, file: idOf(r.file), organization: idOf(r.organization), published_by: idOf(r.published_by), ...(fundsOn ? { fund: idOf(fund) } : {}), uploaded_by: idOf(user_created) };
}

/** The row as an owner sees it: published, for owners, nothing of the books. */
export function ownerReportOut(r: any) {
  return {
    id: r.id, title: r.title, report_type: r.report_type, period_start: r.period_start ?? null, period_end: r.period_end,
    fiscal_year: r.fiscal_year, file: idOf(r.file), source: r.source ?? null, published_at: r.published_at ?? null,
  };
}
