/**
 * What the Past Years routes share (docs/spec-past-books.md §2, §11, §13).
 *
 *   - `pastBooksGate`: one batched read (memberships, the org gate, the
 *     QuickBooks lead and whatever the route adds), then, in order: the
 *     caller's right (`pastBooksAccess`), `requireAnyModule(payments, funds)`,
 *     and for a write the QuickBooks lock and the demo community's read only.
 *   - `readStatementUpload`: the multipart body of a statement upload.
 *   - `prepareStatement`: parse, check against the books' start, dedupe and
 *     prove (rule 3). A PDF comes as the assistant read it (`pdfStatement`,
 *     PB.8): the same checks and proof, and its rows in doubt named. The preview answers it; the import writes it, after the
 *     same checks again.
 *
 * Rows of the file are never written by the preview. Money in dollars at the
 * edges, cents inside.
 */
import type { H3Event } from "h3";
import { capabilitiesFor } from "#core/shared/permissions";
import { pastBooksAccess, type PastBooksAccess } from "#core/shared/bank/past-access";
import { activeHelperGrant, canGrantHelpers, HELPER_LEVELS, type HelperLevel } from "#core/shared/bank/past-helpers";
import {
  balanceJump, columnMapProblem, csvHeaders, dedupeImport, feedHorizon, jumpText, looksLikeOfx, readCsvStatement, readOfxStatement, proveImport,
  statementTitle, trimStatement, uploadExternalId, withKnownColumns, type BalanceJump, type ColumnMap, type IncomingRow, type ReadStatement, type StoredRow,
} from "#core/shared/bank/statement-import";
import { dayAfter } from "#core/shared/bank/past-summary";
import { last4sFromFileName, layoutFor } from "#core/shared/bank/bank-layouts";
import { daysInDoubt, pdfStatementFrom, readPdfStatement, rowsInDoubt, type DayInDoubt, type PdfStatement, type RowInDoubt } from "#core/shared/bank/statement-pdf";
import { cents } from "#core/shared/money/charge-corrections";
import { orgHatsFrom, type OrgHats } from "#core/server/utils/money-access";
import { orgMembersSpec, seatsOfMembers } from "#core/server/utils/money-approvals";
import { ORG_GATE_KEY, orgGateSpecs, rememberOrgGate, requireAnyModule } from "#core/server/utils/addons";
import { readBatchWithOwners, refuseNotOurs } from "#core/server/utils/quickbooks";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createAs } from "#core/server/utils/create-as";
import { storeRecordUpload } from "#core/server/utils/private-uploads";
import { fiscalYearFor, startMonthOf } from "#core/server/utils/financial-reports";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { monthSharedText } from "#core/shared/bank/past-sharing";
import { lockedMonthsIn, yearRefusal, yearSpecs } from "#core/server/utils/past-year-rules";
import { deleteFiles } from "@directus/sdk";

/** The largest statement file read (a year of a busy account is well under it). */
export const STATEMENT_MAX_BYTES = 5 * 1024 * 1024;

export const refusePast = (statusCode: 400 | 403 | 404 | 409 | 413 | 422, reason: string, message: string, data: Record<string, unknown> = {}): never => {
  throw createError({ statusCode, statusMessage: message, message, data: { reason, ...data } });
};

// ── Who is asking ───────────────────────────────────────────────────────────

export interface PastBooksViewer {
  userId: string;
  isAdmin: boolean;
  access: PastBooksAccess;
  /** The caller's past books helper grant that holds now (PB.11), or null. */
  helper: { id: string; level: HelperLevel; expiresAt: string | null; memberId: string | null } | null;
}

const NEED_TEXT: Record<keyof PastBooksAccess, string> = {
  canRead: "the board, admins and the bookkeeper",
  canUpload: "admins, the Treasurer and the Secretary",
  canLabel: "the board, admins and the bookkeeper",
  canReopen: "admins",
  canNote: "the board, admins, the bookkeeper and past books helpers",
  canSuggest: "past books helpers who may suggest labels",
  canGrant: "admins, the President, the Treasurer and the Secretary",
  canConfirmHelper: "admins, the President, the Treasurer and the Secretary",
  canAsk: "admins, the President, the Treasurer and the Secretary",
};

/** What a helper grant's reads name (PB.11). */
export const HELPER_FIELDS = ["id", "member", "user", "level", "expires_at", "revoked_at", "granted_by", "renewed_at", "renewed_by", "revoked_by", "date_created"] as const;

/**
 * PB.11's collections are there (the layout knows `past_helpers`). Until Peter
 * applies `pnpm add:past-helpers`, nothing reads or writes a grant or a note.
 */
export const helpersReady = (): boolean => liveFieldsOf("past_helpers", ["id"]).length > 0 && liveFieldsOf("past_row_notes", ["id"]).length > 0;

/** `bank_row_lines.suggested_by`, once it exists. */
export const suggestedByFields = (): string[] => liveFieldsOf("bank_row_lines", ["suggested_by"]);

/**
 * What someone may do in Past Years, from their hats, their helper grant's
 * level and the community's switches: the gate's answer for the caller, and the
 * question routes' answer for the person asked.
 */
export function pastAccessFor(hats: Pick<OrgHats, "isAdmin" | "offices" | "managerGrants">, level: HelperLevel | null, modules: unknown): PastBooksAccess {
  const caps = capabilitiesFor(hats.offices);
  const who = { isAdmin: hats.isAdmin, offices: hats.offices, caps, modules };
  return pastBooksAccess({
    isAdmin: hats.isAdmin,
    caps,
    bookkeeper: hats.managerGrants?.bookkeeper === true,
    helper: level,
    canGrant: canGrantHelpers({ ...who, manager: hats.managerGrants !== null }),
    // Never through the board's switch for property managers (D10).
    canAsk: canGrantHelpers({ ...who, manager: false }),
  });
}

/** The level of a grant that holds, as stored. */
export const helperLevelOf = (grant: { level?: unknown } | null | undefined): HelperLevel | null =>
  grant ? ((HELPER_LEVELS as readonly string[]).includes(grant.level as string) ? (grant.level as HelperLevel) : "read_note") : null;

/**
 * Who is asking, then the module, then (for a write) the QuickBooks lock and
 * the demo's read only. `specs` are read in the same request.
 *
 * `helper`: a read route that a past books helper may use (rows, summary,
 * compare). A helper is admitted to `canRead` only there; `canNote` and
 * `canSuggest` admit them wherever they are the need.
 */
export async function pastBooksGate(
  event: H3Event,
  orgId: string,
  need: keyof PastBooksAccess,
  doing: string,
  opts: { write: boolean; specs?: Record<string, any>; helper?: boolean },
): Promise<{ viewer: PastBooksViewer; read: Record<string, any[]> }> {
  const session = await requireUserSession(event);
  const sessionUser = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  const helperSpecs = helpersReady() && sessionUser
    ? {
        pastHelpersOwn: {
          collection: "past_helpers",
          fields: [...HELPER_FIELDS],
          filter: { organization: { _eq: orgId }, user: { _eq: sessionUser }, revoked_at: { _null: true } },
          limit: -1,
        },
      }
    : {};
  const specs = { members: orgMembersSpec(orgId), ...orgGateSpecs(orgId), ...helperSpecs, ...(opts.specs ?? {}) };
  const { read, owners } = await readBatchWithOwners((s) => guardBank(() => readItemsBatch(s)) as Promise<Record<string, any[]>>, specs, orgId);
  const org = rememberOrgGate(event, orgId, read as Record<string, any[]>);
  const members = (read.members ?? []) as any[];
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  const grant = activeHelperGrant((read.pastHelpersOwn ?? []) as any[], hats.userId, members, new Date());
  const level = helperLevelOf(grant);
  const access = pastAccessFor(hats, level, (read[ORG_GATE_KEY]?.[0] as any)?.modules);
  const admitted = access[need] || (need === "canRead" && opts.helper === true && !!level);
  if (!admitted) throw createError({ statusCode: 403, statusMessage: `${doing} is for ${NEED_TEXT[need]}.` });
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  if (opts.write) {
    refuseNotOurs(owners.charge, "charge");
    if (org?.is_demo) refusePast(403, "demo_read_only", "The demo community's books are read only.");
  }
  const helper = grant && level ? { id: String(grant.id), level, expiresAt: (grant.expires_at ?? null) as string | null, memberId: bankRefId(grant.member) } : null;
  return { viewer: { userId: hats.userId, isAdmin: hats.isAdmin, access, helper }, read: read as Record<string, any[]> };
}

// ── The upload ──────────────────────────────────────────────────────────────

export interface StatementUpload {
  orgId: string;
  accountId: string;
  clientKey: string | null;
  text: string;
  /** The file as sent, kept with the statement. */
  bytes: Buffer;
  filename: string | null;
  columnMap: ColumnMap | null;
  /** Typed balances (dollars → cents), for a file without them. */
  openingCents: number | null;
  closingCents: number | null;
  /** Lines (`n`) of "Not in the bank feed" rows a person ticked. */
  includeNotInFeed: number[];
  /** Keep the stray days of an earlier year (left out otherwise). */
  keepEarlier: boolean;
  /** Upload only the rows before the books' start. */
  onlyBeforeStart: boolean;
  /** The file is a PDF (sniffed, not by its name). */
  isPdf: boolean;
  /** A PDF's rows and balances: what the assistant read, as the board corrected them. Stripped. */
  pdf: PdfStatement | null;
}

/** A PDF by its first bytes. */
export const isPdfBytes = (bytes: Uint8Array): boolean => bytes.length > 4 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";

const jsonField = (v: string | undefined): unknown => {
  if (v == null || v === "") return null;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
};

const moneyField = (v: string | undefined, name: string): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) refusePast(400, "bad_balance", `The ${name} balance must be an amount in dollars.`);
  return cents(n);
};

/** The multipart body: `orgId`, `accountId`, `file`, and optionally `clientKey`, `columnMap`, `opening`, `closing`, `includeNotInFeed`, `keepEarlier`, `onlyBeforeStart`, `pdfStatement`. */
export async function readStatementUpload(event: H3Event): Promise<StatementUpload> {
  await requireUserSession(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => {
    const v = parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim();
    return v === "" ? undefined : v;
  };
  const orgId = field("orgId") ?? "";
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  const file = parts.find((p) => p.name === "file");
  if (!file?.data?.length) refusePast(400, "file_required", "Choose the statement file (CSV, OFX, QFX, QBO or PDF).");
  if (file!.data.length > STATEMENT_MAX_BYTES) refusePast(413, "file_too_big", "That file is over 5 MB. Upload one statement period at a time.");
  const map = jsonField(field("columnMap"));
  if (map === undefined) refusePast(400, "bad_column_map", "The column map could not be read.");
  const ticks = jsonField(field("includeNotInFeed"));
  if (ticks === undefined || (ticks != null && (!Array.isArray(ticks) || ticks.some((n) => !Number.isInteger(n))))) {
    refusePast(400, "bad_ticks", "includeNotInFeed is a list of line numbers.");
  }
  const isPdf = isPdfBytes(file!.data);
  const sentPdf = jsonField(field("pdfStatement"));
  // Stripped again here: a description a person typed is held to the same rule.
  const pdf = isPdf && sentPdf != null ? pdfStatementFrom(sentPdf) : null;
  if (isPdf && (sentPdf === undefined || (sentPdf != null && !pdf))) refusePast(400, "bad_pdf_statement", "The statement's rows could not be read. Read the PDF again.");
  return {
    orgId,
    accountId: field("accountId") ?? "",
    clientKey: field("clientKey") ?? null,
    text: file!.data.toString("utf8"),
    bytes: file!.data,
    filename: file!.filename ?? null,
    columnMap: (map as ColumnMap | null) ?? null,
    openingCents: moneyField(field("opening"), "opening"),
    closingCents: moneyField(field("closing"), "closing"),
    includeNotInFeed: (ticks as number[] | null) ?? [],
    keepEarlier: field("keepEarlier") === "1",
    onlyBeforeStart: field("onlyBeforeStart") === "1",
    isPdf,
    pdf,
  };
}

// ── Reads ───────────────────────────────────────────────────────────────────

export const IMPORT_FIELDS = [
  "id", "account", "format", "period_start", "period_end", "opening_balance", "closing_balance", "row_count", "already_here", "adds_up", "gap",
  "file", "report", "column_map", "state", "client_key", "removed_reason", "date_created",
] as const;

/** Rows a dedupe and a proof need: every stored row on the account, any source, not removed, not pending. */
const STORED_FIELDS = ["id", "date", "amount", "name", "source", "external_id", "statement_import", "date_created"] as const;

/** The reads a statement upload needs, beside the gate's. */
export function statementSpecs(orgId: string, accountId: string, clientKey?: string | null): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    // The start, the fiscal year and the years: what refuses a year.
    ...yearSpecs(orgId),
    account: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "connection", "fund"], filter: { ...org, id: { _eq: accountId } }, limit: 1 },
    stored: {
      collection: "bank_transactions",
      fields: [...STORED_FIELDS],
      filter: { ...org, account: { _eq: accountId }, removed_at: { _null: true }, pending: { _eq: false } },
      limit: -1,
    },
    imports: {
      collection: "bank_statement_imports",
      fields: [...IMPORT_FIELDS],
      filter: { ...org, account: { _eq: accountId }, state: { _neq: "removed" } },
      sort: ["-date_created"],
      limit: -1,
    },
    ...(clientKey
      ? { replay: { collection: "bank_statement_imports", fields: [...IMPORT_FIELDS], filter: { ...org, client_key: { _eq: importClientKey(orgId, clientKey) } }, limit: 1 } }
      : {}),
  };
}

/** `client_key` is unique table-wide: stored with the community in front. */
export const importClientKey = (orgId: string, clientKey: string) => `${orgId}:${clientKey}`;

// ── The file and its Financial reports entry (§2.6) ─────────────────────────

/**
 * Keep the uploaded statement: the file in Records › Financial reports, and a
 * `bank_statement` report naming it, for the board, a draft. The file goes in
 * first; if the report cannot be written the file is taken out again.
 */
export async function fileStatement(input: {
  orgId: string;
  userId: string;
  upload: StatementUpload;
  statement: ReadStatement;
  account: { name?: string | null; mask?: string | null };
  org: { fiscal_year_start_month?: unknown } | null | undefined;
}): Promise<{ file: string; report: string }> {
  const { orgId, userId, upload, statement, account } = input;
  const kind = statement.format;
  const file = await storeRecordUpload(
    orgId,
    userId,
    { name: "file", filename: upload.filename ?? undefined, data: upload.bytes },
    {
      record: "financialReport",
      accept: [kind],
      kindOf: () => kind,
      maxBytes: STATEMENT_MAX_BYTES,
      missing: "Choose the statement file (CSV, OFX, QFX, QBO or PDF).",
      wrongKind: "Choose a CSV, OFX, QFX, QBO or PDF statement.",
      tooBig: "That file is over 5 MB. Upload one statement period at a time.",
      fallbackName: "statement",
    },
  );
  await addOrgStorageUsage(orgId, upload.bytes.length);
  const start = statement.periodStart!;
  const end = statement.periodEnd!;
  try {
    const report = (await createAs(
      "hoa_financial_reports",
      {
        organization: orgId,
        title: statementTitle(account.name, account.mask, start, end),
        report_type: "bank_statement",
        period_start: start,
        period_end: end,
        fiscal_year: fiscalYearFor(end, input.org),
        file: file.id,
        source: "bank",
        status: "draft",
        audience: "board",
      },
      userId,
      { query: { fields: ["id"] } },
    )) as { id: string };
    return { file: file.id, report: String(report.id) };
  } catch (e) {
    // Nothing names the file; it would be served to no one, but do not leave it behind.
    await getTypedDirectus().request((deleteFiles as any)([file.id])).catch(() => undefined);
    await addOrgStorageUsage(orgId, -upload.bytes.length);
    throw e;
  }
}

// ── Prepare: parse, check, dedupe, prove ────────────────────────────────────

export type PrepareState = "ready" | "needs_reading" | "needs_map" | "needs_balances" | "unreadable" | "no_start" | "after_start" | "year_refused" | "does_not_add_up";

export interface Prepared {
  state: PrepareState;
  statement: ReadStatement | null;
  headers: string[];
  columnMap: ColumnMap | null;
  mapProblem: string | null;
  /** The bank whose layout named the columns; null when the person or the account did. */
  bank: string | null;
  start: string | null;
  openingCents: number | null;
  closingCents: number | null;
  balancesFromFile: boolean;
  /** What the file held that is not uploaded. */
  leftOut: { pending: number; earlier: number; later: number };
  /** Rows of an earlier year's last days: how many, and the day history would start on instead. */
  stray: number;
  earlierFrom: string | null;
  /** The books' start, when rows from it on were left out. */
  laterFrom: string | null;
  /** The fiscal years of the rows to write that take no more. */
  years: Array<{ year: number; reason: "month_shared" | "closed" | "other_source"; message: string }>;
  incoming: IncomingRow[];
  afterStart: IncomingRow[];
  create: IncomingRow[];
  alreadyHere: IncomingRow[];
  notInFeed: IncomingRow[];
  notOnStatement: StoredRow[];
  /** create + the ticked "Not in the bank feed" rows. */
  toWrite: IncomingRow[];
  horizon: string | null;
  proof: { addsUp: boolean; gapCents: number } | null;
  jump: BalanceJump | null;
  /** A PDF that does not add up: every row where its running balance jumps (the fix screen). */
  doubt: RowInDoubt[];
  /** Named only when no row is: a statement with a table of daily balances and none beside its rows. */
  doubtDays: DayInDoubt[];
  warnings: string[];
}

/** The account's remembered column map: its latest import's. */
const rememberedMap = (imports: readonly any[]): ColumnMap | null => {
  const m = imports.find((i) => i.format === "csv" && i.column_map && typeof i.column_map === "object")?.column_map;
  return (m as ColumnMap | undefined) ?? null;
};

export function storedRowsOf(rows: readonly any[]): Array<StoredRow & { importId: string | null; name: string | null }> {
  return rows.map((r) => ({
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    cents: cents(r.amount),
    source: r.source ?? "plaid",
    externalId: r.external_id ?? null,
    dateCreated: r.date_created ?? null,
    importId: bankRefId(r.statement_import),
    name: r.name ?? null,
  }));
}

/** The most days of an earlier year that count as stray. */
const STRAY_DAYS = 7;

/**
 * A file that opens with a few days of an earlier fiscal year: the first day of
 * the next one, else null. Not when the account already holds rows before it.
 */
function strayDaysUpTo(rows: ReadStatement["rows"], startMonth: number, stored: readonly StoredRow[]): string | null {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return null;
  const year = fiscalYearOf(first.date, startMonth);
  if (fiscalYearOf(last.date, startMonth) <= year) return null;
  const next = fiscalYearRange(year + 1, startMonth).start;
  if ((Date.parse(next) - Date.parse(first.date)) / 86_400_000 > STRAY_DAYS) return null;
  return stored.some((s) => s.date < next) ? null : next;
}

/** Which fiscal years of the new rows take no more: a month of them is shared with owners, closed, or another source. */
function refusedYears(rows: readonly IncomingRow[], read: Record<string, any[]>, startMonth: number): Prepared["years"] {
  const out: Prepared["years"] = [];
  const locked = lockedMonthsIn(read);
  for (const year of [...new Set(rows.map((r) => fiscalYearOf(r.date, startMonth)))].sort()) {
    const shared = rows.filter((r) => fiscalYearOf(r.date, startMonth) === year).map((r) => r.date.slice(0, 7)).filter((m) => locked.has(m));
    if (shared.length) {
      out.push({ year, reason: "month_shared", message: monthSharedText(shared) });
      continue;
    }
    if ((read.years ?? []).some((y) => Number(y.year) === year && y.state === "closed")) {
      out.push({ year, reason: "closed", message: `${year} is closed, so nothing can be added to it. An admin can reopen it from Past Years.` });
      continue;
    }
    const reason = yearRefusal(year, read)?.reason;
    if (reason === "other_source") out.push({ year, reason, message: `${year} already holds earlier records loaded from another system.` });
  }
  return out;
}

export function prepareStatement(upload: StatementUpload, read: Record<string, any[]>): Prepared {
  const account = read.account?.[0];
  const start = booksStartFrom(read);
  const base: Prepared = {
    state: "ready", statement: null, headers: [], columnMap: null, mapProblem: null, bank: null, start, openingCents: null, closingCents: null, balancesFromFile: false, leftOut: { pending: 0, earlier: 0, later: 0 }, stray: 0, earlierFrom: null, laterFrom: null,
    years: [], incoming: [], afterStart: [],
    create: [], alreadyHere: [], notInFeed: [], notOnStatement: [], toWrite: [], horizon: null, proof: null, jump: null, doubt: [], doubtDays: [], warnings: [],
  };

  let statement: ReadStatement;
  if (upload.isPdf) {
    // Read by the assistant first (read-pdf); never parsed here.
    if (!upload.pdf) return { ...base, state: "needs_reading" };
    statement = readPdfStatement(upload.pdf);
  } else if (looksLikeOfx(upload.text)) statement = readOfxStatement(upload.text);
  else {
    const headers = csvHeaders(upload.text);
    const layout = upload.columnMap ? null : layoutFor(headers);
    const chosen = upload.columnMap ?? layout?.map ?? rememberedMap(read.imports ?? []);
    const map = chosen && typeof chosen === "object" ? withKnownColumns(chosen, headers) : chosen;
    const problem = columnMapProblem(map, headers);
    if (problem) return { ...base, state: "needs_map", headers, columnMap: map, mapProblem: problem };
    statement = readCsvStatement(upload.text, map!);
    base.headers = headers;
    base.columnMap = map;
    base.bank = layout?.bank ?? null;
  }
  base.statement = statement;
  // A month with no activity: a PDF with no rows, both days and the same balance at each end. It writes nothing and is kept.
  const quiet = statement.format === "pdf" && !statement.rows.length && !!statement.periodStart && !!statement.periodEnd && statement.openingCents != null && statement.openingCents === statement.closingCents;
  if (statement.problems.length || (!statement.rows.length && !quiet)) return { ...base, state: "unreadable" };

  // An OFX file names its account; Chase names it in a CSV's file name. A warning, never a refusal.
  const fileLast4 = statement.format === "ofx" ? statement.accountLast4 : statement.format === "csv" ? last4sFromFileName(upload.filename).named : null;
  if (fileLast4 && account?.mask && String(account.mask).slice(-4) !== fileLast4) {
    base.warnings.push("mask_differs");
  }

  base.leftOut.pending = statement.pending?.length ?? 0;
  // A balance from the file wins; a typed one fills a file without.
  const openingCents = statement.openingCents ?? upload.openingCents;
  const closingCents = statement.closingCents ?? upload.closingCents;
  base.balancesFromFile = statement.openingCents != null && statement.closingCents != null;
  base.openingCents = openingCents;
  base.closingCents = closingCents;

  const incomingOf = (rows: ReadStatement["rows"]): IncomingRow[] =>
    rows.map((r) => ({
      ...r,
      externalId: statement.format === "ofx" ? uploadExternalId({ format: "ofx", accountId: String(account?.id ?? upload.accountId), importId: "", n: r.n, fitid: r.fitid }) : null,
    }));
  base.incoming = incomingOf(statement.rows);
  if (!start) return { ...base, state: "no_start" };
  base.afterStart = base.incoming.filter((r) => r.date >= start);
  // Every row late: nothing to upload, whatever else the file lacks. A month with no rows is judged by its last day.
  if (quiet ? statement.periodEnd! >= start : base.afterStart.length === base.incoming.length) return { ...base, state: "after_start" };
  if (openingCents == null || closingCents == null) return { ...base, state: "needs_balances" };
  if (base.afterStart.length && !upload.onlyBeforeStart) return { ...base, state: "after_start" };

  const stored = storedRowsOf(read.stored ?? []);
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);
  const strayFrom = strayDaysUpTo(statement.rows, startMonth, stored);
  const late = base.afterStart.length > 0;
  const cut = trimStatement(
    { ...statement, openingCents, closingCents },
    { from: strayFrom && !upload.keepEarlier ? strayFrom : null, before: late ? start : null },
  );
  base.stray = strayFrom ? statement.rows.filter((r) => r.date < strayFrom).length : 0;
  base.earlierFrom = strayFrom;
  base.laterFrom = late ? start : null;
  base.leftOut = { pending: base.leftOut.pending, earlier: cut.leftOut.earlier.length, later: cut.leftOut.later.length };
  // What is left is what is proved, written and filed.
  const kept = cut.statement;
  base.statement = kept;
  base.openingCents = kept.openingCents;
  base.closingCents = kept.closingCents;
  const incoming = incomingOf(kept.rows);
  base.incoming = incoming;

  const horizon = feedHorizon(stored, !!bankRefId(account?.connection));
  const d = dedupeImport(incoming, stored, { horizon, periodStart: kept.periodStart, periodEnd: kept.periodEnd });
  const ticked = new Set(upload.includeNotInFeed);
  const toWrite = [...d.create, ...d.notInFeed.filter((r) => ticked.has(r.n))];

  // Rule 3: over stored rows in the period, plus what this import writes.
  // A bank that prints the last statement's date as this one's first day: that day's rows are the earlier statement's.
  const printedFrom = kept.periodStart!;
  const to = kept.periodEnd!;
  const day = (v: unknown) => String(v ?? "").slice(0, 10);
  const sharesFirstDay = printedFrom < to && (read.imports ?? []).some((i) => day(i.period_end) === printedFrom && day(i.period_start) < printedFrom);
  const from = sharesFirstDay ? dayAfter(printedFrom) : printedFrom;
  const inPeriod = stored.filter((s) => s.date >= from && s.date <= to).map((s) => s.cents);
  const proof = proveImport({ openingCents: kept.openingCents!, closingCents: kept.closingCents!, rowCents: [...inPeriod, ...toWrite.map((r) => r.cents)] });
  const jump = balanceJump(kept.rows, statement.openingCents == null ? null : kept.openingCents);
  const doubt = statement.format === "pdf" && !proof.addsUp ? rowsInDoubt(kept.rows, kept.openingCents, kept.closingCents) : [];
  // Over the statement as printed: the days and rows a person compares with the PDF.
  const doubtDays = statement.format === "pdf" && !proof.addsUp && !doubt.length ? daysInDoubt(statement.rows, statement.openingCents, upload.pdf?.daily) : [];
  const years = refusedYears(toWrite, read, startMonth);
  return {
    ...base,
    horizon,
    create: d.create,
    alreadyHere: d.alreadyHere,
    notInFeed: d.notInFeed,
    notOnStatement: d.notOnStatement,
    toWrite,
    proof,
    jump,
    doubt,
    doubtDays,
    years,
    state: years.length ? "year_refused" : proof.addsUp ? "ready" : "does_not_add_up",
  };
}

// ── Answers ─────────────────────────────────────────────────────────────────

const dollars = (c: number | null) => (c == null ? null : c / 100);
const rowOut = (r: IncomingRow) => ({ line: r.n, date: r.date, amount: r.cents / 100, name: r.name, balance: dollars(r.balanceCents) });

export function proofOut(p: Prepared) {
  if (!p.proof) return null;
  const gap = p.proof.gapCents;
  return {
    addsUp: p.proof.addsUp,
    gap: gap / 100,
    jump: p.jump ? { after: p.jump.after, date: p.jump.date, line: p.jump.line, amount: p.jump.jumpCents / 100, text: jumpText(p.jump) } : null,
  };
}

/** What the preview answers, and what a refused import names. */
export function preparedOut(p: Prepared) {
  const s = p.statement;
  return {
    state: p.state,
    format: s?.format ?? null,
    headers: p.headers,
    columnMap: p.columnMap,
    mapProblem: p.mapProblem,
    bank: p.bank,
    startDate: p.start,
    periodStart: s?.periodStart ?? null,
    periodEnd: s?.periodEnd ?? null,
    opening: dollars(p.openingCents),
    closing: dollars(p.closingCents),
    balancesFromFile: p.balancesFromFile,
    leftOut: p.leftOut,
    stray: p.stray,
    earlierFrom: p.earlierFrom,
    laterFrom: p.laterFrom,
    years: p.years,
    rowCount: s?.rows.length ?? 0,
    problems: s?.problems ?? [],
    skipped: s?.skipped ?? [],
    afterStart: p.afterStart.map(rowOut),
    create: p.create.length,
    alreadyHere: p.alreadyHere.length,
    notInFeed: p.notInFeed.map(rowOut),
    notOnStatement: p.notOnStatement.map((r) => ({ id: r.id, date: r.date, amount: r.cents / 100, name: (r as { name?: string | null }).name ?? null })),
    toWrite: p.toWrite.length,
    feedFrom: p.horizon,
    proof: proofOut(p),
    /** A PDF's rows in doubt: `line` is the row's place in the `pdfStatement` sent (1-based). */
    doubt: p.doubt.map((d) => ({ line: d.line, date: d.date, amount: d.jumpCents / 100 })),
    /** The days whose printed ending balance the rows do not explain, when no row can be named. */
    doubtDays: p.doubtDays.map((d) => ({ after: d.after, date: d.date, amount: d.offCents / 100 })),
    warnings: p.warnings,
  };
}

export function importOut(i: Record<string, any>) {
  return {
    id: String(i.id),
    account: bankRefId(i.account),
    format: i.format ?? null,
    periodStart: i.period_start ? String(i.period_start).slice(0, 10) : null,
    periodEnd: i.period_end ? String(i.period_end).slice(0, 10) : null,
    opening: i.opening_balance == null ? null : Number(i.opening_balance),
    closing: i.closing_balance == null ? null : Number(i.closing_balance),
    rowCount: Number(i.row_count ?? 0),
    alreadyHere: Number(i.already_here ?? 0),
    addsUp: i.adds_up === true,
    gap: Number(i.gap ?? 0),
    state: i.state ?? "draft",
    file: bankRefId(i.file),
    report: bankRefId(i.report),
  };
}
