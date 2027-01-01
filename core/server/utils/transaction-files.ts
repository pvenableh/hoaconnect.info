/**
 * Documents on past bank rows: attach, describe, show to owners, take off,
 * open (docs/spec-transaction-files.md §4).
 *
 *   - Read by whoever reads Past Years, never a past books helper. Written by
 *     whoever labels. A closed or shared year takes them: no figure changes.
 *   - A document may be for several rows, and a row may have several.
 *   - Owners read only `ownersPaymentFiles` and `streamForOwners`, both by
 *     `ownersMaySee`, and never the file's own name or the bank's text.
 *   - Nothing runs until the schema is there (`filesReady`): reads answer
 *     `ready: false`, writes 409 `not_ready`.
 */
import type { H3Event } from "h3";
import { deleteFiles, deleteItem, deleteItems, readFiles, updateItem } from "@directus/sdk";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import { memberNamesOf, requireFinancesModule, requireFinancesViewer } from "#core/server/utils/finances-viewer";
import { orgMembersSpec } from "#core/server/utils/money-approvals";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { memberNameByUser } from "#core/server/utils/past-helpers";
import { lockedMonthsIn, yearSpecs } from "#core/server/utils/past-year-rules";
import { partyVendorLabel } from "#core/server/utils/payment-names";
import { storeRecordUpload, type UploadPart } from "#core/server/utils/private-uploads";
import { accountFundOf, isPastRow } from "#core/shared/bank/row-lines";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { startMonthOf } from "#core/server/utils/financial-reports";
import {
  fileKindLabel, isFileKind, ownersMaySee, ownersSeeDefault, paymentWords,
  type FileKind, type FileRowFacts, type PaymentWithFiles, type TransactionFile,
} from "#core/shared/bank/transaction-files";
import { RESIDENCY_UNIT_FIELDS } from "#core/shared/members/residency";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";

const MAX_BYTES = 4 * 1024 * 1024;
/** Rows one document may be for. */
export const MAX_FILE_ROWS = 24;

export const filesReady = (): boolean => liveFieldsOf("transaction_files", ["id"]).length > 0 && liveFieldsOf("transaction_file_rows", ["id"]).length > 0;
const needReady = () => {
  if (!filesReady()) refusePast(409, "not_ready", "Attaching files is not switched on yet.");
};

const DOC_FIELDS = ["id", "file.id", "file.filename_download", "file.type", "kind", "owners_see", "user_created", "date_created"];
const LINK_FIELDS = ["id", "document", "row", "row_text"];
const ROW_FIELDS = ["id", "date", "amount", "name", "merchant", "source", "account", "unit", "removed_at"];
const LINE_FIELDS = ["row", "kind", "unit", "category", "vendor", "fund", "confirmed_by"];

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const rowText = (r: any) => `${day(r.date)} · ${String(r.name || r.merchant || "Bank row").slice(0, 200)} · ${Number(r.amount).toFixed(2)}`;
const request = <T = any>(op: unknown): Promise<T> => guardBank(() => getTypedDirectus().request(op as never)) as Promise<T>;
const batch = (specs: Record<string, any>) => guardBank(() => readItemsBatch(specs)) as Promise<Record<string, any[]>>;

const docSpecs = (orgId: string, id?: string) => ({
  docs: { collection: "transaction_files", fields: DOC_FIELDS, filter: { organization: { _eq: orgId }, ...(id ? { id: { _eq: id } } : {}) }, limit: -1 },
  links: { collection: "transaction_file_rows", fields: LINK_FIELDS, filter: { organization: { _eq: orgId }, ...(id ? { document: { _eq: id } } : {}) }, limit: -1 },
});

function docOut(d: any, links: readonly any[], nameOf: (id: string | null) => string | null): TransactionFile {
  const mine = links.filter((l) => bankRefId(l.document) === String(d.id));
  return {
    id: String(d.id),
    kind: isFileKind(d.kind) ? d.kind : "other",
    name: String(d.file?.filename_download ?? "File"),
    image: String(d.file?.type ?? "").startsWith("image/"),
    ownersSee: d.owners_see === true,
    rowIds: mine.flatMap((l) => bankRefId(l.row) ?? []),
    rowTexts: mine.map((l) => String(l.row_text ?? "")).filter(Boolean),
    by: nameOf(bankRefId(d.user_created)),
    at: d.date_created ?? null,
  };
}

// ── The board ───────────────────────────────────────────────────────────────

/** Every document of the community, for Past Years. */
export async function listFiles(event: H3Event, orgId: string) {
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Files on past payments", { write: false, specs: filesReady() ? docSpecs(orgId) : {} });
  const nameOf = memberNameByUser(read.members ?? []);
  return {
    ready: filesReady(),
    canAttach: viewer.access.canLabel && filesReady(),
    /** Whom the form's default checks a payee against. */
    memberNames: viewer.access.canLabel ? [...memberNamesOf(read.members ?? [])] : [],
    files: (read.docs ?? []).map((d) => docOut(d, read.links ?? [], nameOf)),
  };
}

const idsOf = (raw: unknown): string[] => {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map((v) => String(v ?? "").trim()).filter(Boolean))];
  if (!ids.length) refusePast(400, "rows_required", "Choose the payment this is for.");
  if (ids.length > MAX_FILE_ROWS) refusePast(400, "too_many_rows", `One file can be for ${MAX_FILE_ROWS} payments or fewer.`);
  return ids;
};

/** The gate for a write, with the rows named, each checked to be a past row here. */
async function forRows(event: H3Event, orgId: string, rowIds: string[], specs: Record<string, any> = {}) {
  needReady();
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canLabel", "Attaching files to past payments", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      ...specs,
      rows: { collection: "bank_transactions", fields: ROW_FIELDS, filter: { ...org, id: { _in: rowIds } }, limit: -1 },
      lines: { collection: "bank_row_lines", fields: LINE_FIELDS, filter: { ...org, row: { _in: rowIds } }, limit: -1 },
    },
  });
  const rows = (read.rows ?? []).filter((r) => !r.removed_at);
  if (rows.length !== rowIds.length) refusePast(404, "not_found", "That row is not in this community's past bank rows.");
  const start = booksStartFrom(read);
  if (rows.some((r) => !isPastRow({ date: String(r.date), source: r.source }, start))) refusePast(409, "after_start", "That row is not before your books start.");
  const facts: FileRowFacts[] = rows.map((r) => ({
    amount: Number(r.amount),
    name: [r.name, r.merchant].filter(Boolean).join(" "),
    unit: bankRefId(r.unit),
    lines: (read.lines ?? []).filter((l) => bankRefId(l.row) === String(r.id)).map((l) => ({ kind: l.kind ?? null, unit: bankRefId(l.unit), category: l.category ?? null, vendor: bankRefId(l.vendor) })),
  }));
  return { viewer, read, rows, facts };
}

const linkRow = (orgId: string, document: string, r: any) => ({ organization: orgId, document, row: String(r.id), row_text: rowText(r) });

async function dropFile(orgId: string, id: string): Promise<void> {
  try {
    const [file] = await request<Array<{ id: string; filesize?: unknown }>>(
      readFiles({ filter: { id: { _eq: id }, description: { _eq: RECORD_FILE_MARKS.transaction } }, fields: ["id", "filesize"], limit: 1 } as never),
    );
    if (!file) return;
    await request((deleteFiles as any)([file.id]));
    await addOrgStorageUsage(orgId, -(Number(file.filesize) || 0));
  } catch (e: any) {
    console.error("[transaction-files] file not deleted:", e?.message ?? e);
  }
}

/** Store a file and put it on these rows. `ownersSee` absent: the default for what it is. */
export async function attachFile(event: H3Event, orgId: string, input: { kind: unknown; rowIds: unknown; ownersSee?: boolean; part: UploadPart | undefined }) {
  if (!isFileKind(input.kind)) refusePast(400, "bad_kind", "Say what the file is.");
  const kind = input.kind as FileKind;
  const { viewer, read, rows, facts } = await forRows(event, orgId, idsOf(input.rowIds));
  const members = (read.members ?? []) as any[];
  const ownersSee = input.ownersSee ?? ownersSeeDefault(kind, facts, memberNamesOf(members)).on;
  const file = await storeRecordUpload(orgId, viewer.userId, input.part, {
    record: "transaction",
    accept: ["jpeg", "png", "webp", "pdf"],
    maxBytes: MAX_BYTES,
    missing: "Choose the file.",
    wrongKind: "Attach a photo (JPEG, PNG or WebP) or a PDF.",
    tooBig: "That file is over 4 MB. Save a smaller copy and try again.",
    fallbackName: kind,
  });
  await addOrgStorageUsage(orgId, input.part!.data.length);
  let doc: any = null;
  try {
    doc = await guardBank(() =>
      createAs<any>("transaction_files", { organization: orgId, file: file.id, kind, owners_see: ownersSee, owners_see_by: viewer.userId, owners_see_at: new Date().toISOString() }, viewer.userId, { query: { fields: ["id"] } }),
    );
    await guardBank(() => createManyAs("transaction_file_rows", rows.map((r) => linkRow(orgId, String(doc.id), r)), viewer.userId, { query: { fields: ["id"] } }));
  } catch (e) {
    if (doc?.id) await request(deleteItem("transaction_files" as never, doc.id)).catch(() => undefined);
    await dropFile(orgId, file.id);
    throw e;
  }
  return { file: await oneFile(orgId, String(doc.id), members) };
}

async function oneFile(orgId: string, id: string, members: readonly any[]): Promise<TransactionFile> {
  const read = await batch(docSpecs(orgId, id));
  if (!read.docs?.[0]) refusePast(404, "no_file", "That file is no longer here.");
  return docOut(read.docs![0], read.links ?? [], memberNameByUser(members));
}

/** The gate for a change to a document already there. */
async function forDoc(event: H3Event, orgId: string, id: string) {
  needReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canLabel", "Changing files on past payments", { write: true, specs: docSpecs(orgId, id) });
  const doc = read.docs?.[0];
  if (!doc) refusePast(404, "no_file", "That file is no longer here.");
  return { viewer, doc: doc!, links: read.links ?? [], members: (read.members ?? []) as any[] };
}

/** Say what it is, or whether owners see it. A kind that should start hidden turns the switch off unless it was sent too. */
export async function changeFile(event: H3Event, orgId: string, id: string, input: { kind?: unknown; ownersSee?: unknown }) {
  const { viewer, doc, members } = await forDoc(event, orgId, id);
  const data: Record<string, unknown> = {};
  if (input.kind !== undefined) {
    if (!isFileKind(input.kind)) refusePast(400, "bad_kind", "Say what the file is.");
    data.kind = input.kind;
  }
  let see: boolean | undefined;
  if (input.ownersSee !== undefined) {
    if (typeof input.ownersSee !== "boolean") refusePast(400, "bad_switch", "Say whether owners can see it.");
    see = input.ownersSee as boolean;
  } else if (doc.owners_see === true && (data.kind === "check" || data.kind === "other") && data.kind !== doc.kind) see = false;
  if (see !== undefined) Object.assign(data, { owners_see: see, owners_see_by: viewer.userId, owners_see_at: new Date().toISOString() });
  if (!Object.keys(data).length) refusePast(400, "nothing_to_change", "Nothing was changed.");
  await request(updateItem("transaction_files" as never, id, { ...data, user_updated: viewer.userId } as never));
  return { file: await oneFile(orgId, id, members) };
}

/**
 * Put a document already here on another row too. If that row's kind of money
 * starts hidden, the document is hidden from owners until someone looks.
 */
export async function addToRow(event: H3Event, orgId: string, id: string, rowId: unknown) {
  const { viewer, read, rows, facts } = await forRows(event, orgId, idsOf([rowId]), docSpecs(orgId, id));
  const doc = read.docs?.[0];
  if (!doc) refusePast(404, "no_file", "That file is no longer here.");
  const links = read.links ?? [];
  const members = (read.members ?? []) as any[];
  if (!links.some((l) => bankRefId(l.row) === String(rows[0].id))) {
    if (links.filter((l) => bankRefId(l.row)).length >= MAX_FILE_ROWS) refusePast(400, "too_many_rows", `One file can be for ${MAX_FILE_ROWS} payments or fewer.`);
    // Hidden before the link is made, so it is never open in between.
    if (doc!.owners_see === true && !ownersSeeDefault(isFileKind(doc!.kind) ? doc!.kind : "other", facts, memberNamesOf(members)).on) {
      await request(updateItem("transaction_files" as never, id, { owners_see: false, owners_see_by: viewer.userId, owners_see_at: new Date().toISOString() } as never));
    }
    await guardBank(() => createManyAs("transaction_file_rows", [linkRow(orgId, id, rows[0])], viewer.userId, { query: { fields: ["id"] } }));
    // Its links to rows removed with a statement are done with, now that it has a row again.
    const dead = links.filter((l) => !bankRefId(l.row)).map((l) => l.id);
    if (dead.length) await request(deleteItems("transaction_file_rows" as never, dead as never));
  }
  return { file: await oneFile(orgId, id, members) };
}

/** Take a document off one row; off its last row, the file is deleted. */
export async function takeOffRow(event: H3Event, orgId: string, id: string, rowId: unknown) {
  const { doc, links, members } = await forDoc(event, orgId, id);
  const here = links.filter((l) => bankRefId(l.row) === String(rowId ?? ""));
  if (!here.length) refusePast(404, "not_found", "That file is not on this payment.");
  if (links.length > here.length) {
    await request(deleteItems("transaction_file_rows" as never, here.map((l) => l.id) as never));
    return { file: await oneFile(orgId, id, members) };
  }
  await request(deleteItem("transaction_files" as never, id));
  await request(deleteItems("transaction_file_rows" as never, here.map((l) => l.id) as never)).catch(() => undefined);
  await dropFile(orgId, String(doc.file?.id ?? bankRefId(doc.file)));
  return { file: null };
}

const stream = (event: H3Event, doc: any, name: string) => {
  const id = doc.file?.id ?? bankRefId(doc.file);
  if (!id) refusePast(404, "no_file", "The file is missing.");
  return streamDirectusFile(event, { id: String(id), filename_download: name }, { transforms: false });
};

export async function streamForBoard(event: H3Event, orgId: string, id: string) {
  needReady();
  const { read } = await pastBooksGate(event, orgId, "canRead", "Opening a file on a past payment", { write: false, specs: docSpecs(orgId, id) });
  const doc = read.docs?.[0];
  if (!doc) refusePast(404, "no_file", "That file is no longer here.");
  return stream(event, doc, String(doc!.file?.filename_download ?? "file"));
}

// ── Owners ──────────────────────────────────────────────────────────────────

/** Who is asking, and every document switched on with its rows; `open` is what owners may open now. */
async function ownersRead(event: H3Event, orgId: string, id?: string) {
  const org = { organization: { _eq: orgId } };
  const members = orgMembersSpec(orgId);
  const specs = docSpecs(orgId, id);
  const read = await batch({
    members: { ...members, fields: [...members.fields!, "member_type", ...RESIDENCY_UNIT_FIELDS] },
    org: { collection: "hoa_organizations", fields: ["id", "owners_see_finances", "owners_see_vendors", "month_totals_on"], filter: { id: { _eq: orgId } }, limit: 1 },
    ...yearSpecs(orgId),
    funds: { collection: "finance_funds", fields: ["id", "kind", "owner_visible"], filter: org, limit: -1 },
    accounts: { collection: "bank_accounts", fields: ["id", "fund"], filter: org, limit: -1 },
    ...(filesReady() ? { docs: { ...specs.docs, filter: { ...specs.docs.filter, owners_see: { _eq: true } } }, links: specs.links } : {}),
  });
  const settings = (read.org?.[0] ?? null) as Record<string, any> | null;
  const viewer = await requireFinancesViewer(event, orgId, read.members ?? [], settings);
  await requireFinancesModule(event, orgId, viewer, settings);
  const docs = read.docs ?? [];
  const docIds = new Set(docs.map((d) => String(d.id)));
  const links = (read.links ?? []).filter((l) => docIds.has(String(bankRefId(l.document))) && bankRefId(l.row));
  const rowIds = [...new Set(links.map((l) => String(bankRefId(l.row))))];
  const more = rowIds.length
    ? await batch({
        rows: { collection: "bank_transactions", fields: ROW_FIELDS, filter: { ...org, id: { _in: rowIds } }, limit: -1 },
        lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS, "vendor.name", "vendor.company"].filter((f) => f !== "vendor"), filter: { ...org, row: { _in: rowIds }, confirmed_by: { _nnull: true } }, limit: -1 },
      })
    : {};
  const funds = (read.funds ?? []).map((f) => ({ id: String(f.id), kind: (f.kind ?? null) as string | null }));
  const hidden = new Set((read.funds ?? []).filter((f) => !f.owner_visible).map((f) => String(f.id)));
  const accounts = new Map((read.accounts ?? []).map((a) => [String(a.id), { fund: bankRefId(a.fund) }]));
  const shared = lockedMonthsIn(read);
  const rows = new Map(
    (more.rows ?? []).filter((r) => !r.removed_at).map((r) => {
      const lines = (more.lines ?? []).filter((l) => bankRefId(l.row) === String(r.id));
      const own = accountFundOf(accounts.get(String(bankRefId(r.account))), funds);
      const in_ = lines.length ? lines.map((l) => bankRefId(l.fund) ?? own) : [own];
      return [String(r.id), { row: r, lines, month: day(r.date).slice(0, 7), funds: [...new Set(in_)] }] as const;
    }),
  );
  const rowsOf = (docId: string) => links.filter((l) => bankRefId(l.document) === docId).map((l) => rows.get(String(bankRefId(l.row))));
  const open = new Set(
    docs.filter((d) => {
      const mine = rowsOf(String(d.id));
      // A row that cannot be read hides the document.
      return mine.every(Boolean) && ownersMaySee(d.owners_see, mine as never, shared, hidden);
    }).map((d) => String(d.id)),
  );
  return { viewer, read, docs, links, rows, open, seesVendors: settings?.owners_see_vendors === true };
}

/**
 * The payments of a fiscal year with a document owners may open. The board gets
 * the same list, with what is switched on and not shared yet marked `waiting`.
 */
export async function ownersPaymentFiles(event: H3Event, orgId: string, year: number): Promise<{ payments: PaymentWithFiles[] }> {
  const { viewer, read, docs, links, rows, open, seesVendors } = await ownersRead(event, orgId);
  const { start, end } = fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0]));
  const payments: PaymentWithFiles[] = [];
  for (const [id, { row, lines, funds }] of rows) {
    const date = day(row.date);
    if (date < start || date > end) continue;
    const mine = docs.filter((d) => links.some((l) => bankRefId(l.document) === String(d.id) && String(bankRefId(l.row)) === id) && (viewer === "board" || open.has(String(d.id))));
    if (!mine.length) continue;
    const vendors = [...new Set(lines.flatMap((l) => (l.vendor && typeof l.vendor === "object" ? [partyVendorLabel(l.vendor)] : [])))];
    payments.push({
      id,
      date,
      amount: Number(row.amount),
      words: paymentWords(lines),
      vendor: (viewer === "board" || seesVendors) && vendors.length ? vendors.join(", ") : null,
      fundIds: funds.filter((f): f is string => !!f),
      ...(viewer === "board" && mine.some((d) => !open.has(String(d.id))) ? { waiting: true } : {}),
      files: mine.map((d) => ({ id: String(d.id), label: fileKindLabel(d.kind) })),
    });
  }
  return { payments: payments.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)) };
}

/** A document, for an owner who may open it now. Named by what it is: its own name may hold a person's. */
export async function streamForOwners(event: H3Event, orgId: string, id: string) {
  const { viewer, docs, open } = await ownersRead(event, orgId, id);
  const doc = docs[0];
  if (!doc || (viewer === "owner" && !open.has(String(doc.id)))) refusePast(404, "no_file", "That file is not shared with owners.");
  const ext = { "application/pdf": "pdf", "image/png": "png", "image/webp": "webp", "image/jpeg": "jpg" }[String(doc!.file?.type ?? "")];
  return stream(event, doc, `${fileKindLabel(doc!.kind)}${ext ? `.${ext}` : ""}`);
}
