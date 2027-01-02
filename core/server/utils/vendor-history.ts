/**
 * A vendor's people, papers and payments (docs/spec-vendor-history.md).
 *
 *   - Read by admins and board seats (money:read), written by admins. Never by
 *     members: the page says what was quoted, and by whom it was turned down.
 *   - Two exceptions (docs/plan-contract-to-project.md §3, choice 1): whoever
 *     may use the paper wizard on a project reads that project's proposals and
 *     contracts and their files, and the wizard saves the paper for them
 *     (`writeRecord`, called only behind requirePaperWizard).
 *   - Connecting a payment to a contract changes no figure and no label.
 *   - An invoice already on a past payment stays there (transaction_files) and
 *     shows here through its payment; it is not stored a second time.
 *   - Nothing runs until the schema is there (`vendorHistoryReady`).
 */
import type { H3Event } from "h3";
import { deleteFiles, deleteItem, deleteItems, readFiles, updateItem } from "@directus/sdk";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { bankRefId } from "#core/server/utils/bank";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import { storeRecordUpload, type UploadPart } from "#core/server/utils/private-uploads";
import { CONTRACT_FIELDS, contractAlertsReady, contractMembers, orgToday } from "#core/server/utils/contract-alerts";
import { filesReady } from "#core/server/utils/transaction-files";
import { requirePaperWizard } from "#core/server/utils/project-access";
import { fileKindLabel } from "#core/shared/bank/transaction-files";
import { vendorLabel } from "#core/shared/finance/vendors";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";
import { checkTerms, contractState, isHandledAs, isRenewal, type ContractTerms } from "#core/shared/vendors/contract-alerts";
import {
  RECORD_KINDS, REFERENCE, hasOutcome, isAmountPer, isOutcome, isRecordKind, standingOf, totalsOf,
  type ProjectRecord, type RecordKind, type Standing, type VendorContact, type VendorPayment, type VendorRecord,
} from "#core/shared/vendors/history";

const MAX_BYTES = 4 * 1024 * 1024;
export const MAX_RECORD_PAYMENTS = 200;

export const vendorHistoryReady = (): boolean =>
  ["vendor_contacts", "vendor_records", "vendor_record_payments"].every((c) => liveFieldsOf(c, ["id"]).length > 0) && liveFieldsOf("hoa_vendors", ["services"]).length > 0;

const refuse = (statusCode: number, reason: string, message: string): never => {
  throw createError({ statusCode, message, data: { reason } });
};
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const request = <T = any>(op: unknown): Promise<T> => getTypedDirectus().request(op as never) as Promise<T>;

const CONTACT_FIELDS = ["id", "name", "role", "email", "phone", "note"];
const RECORD_FIELDS = [
  "id", "kind", "title", "outcome", "amount", "amount_per", "dated_on", "starts_on", "ends_on", "summary",
  "file.id", "file.filename_download", "file.type", "project.id", "project.title",
];
const VENDOR_PROFILE_FIELDS = [
  "id", "company", "name", "email", "phone", "website", "address", "category", "category_other", "status", "services", "referred_by",
  "active_since", "active_until", "contract_end", "notes", "show_to_members",
];

const contactOut = (c: any): VendorContact => ({ id: String(c.id), name: String(c.name ?? ""), role: c.role || null, email: c.email || null, phone: c.phone || null, note: c.note || null });
const recordOut = (r: any, payments: string[]): VendorRecord => ({
  id: String(r.id),
  kind: isRecordKind(r.kind) ? r.kind : "other",
  title: String(r.title ?? ""),
  outcome: isOutcome(r.outcome) ? r.outcome : "unknown",
  amount: r.amount == null ? null : Number(r.amount),
  amountPer: isAmountPer(r.amount_per) ? r.amount_per : "once",
  datedOn: day(r.dated_on),
  startsOn: day(r.starts_on),
  endsOn: day(r.ends_on),
  summary: r.summary || null,
  file: r.file?.id ? { name: String(r.file.filename_download ?? "File") } : null,
  project: r.project?.id ? { id: String(r.project.id), title: String(r.project.title ?? "Project") } : null,
  renewal: isRenewal(r.renewal) ? r.renewal : "unknown",
  renewsMonths: r.renews_months ?? null,
  noticeByDays: r.notice_by_days ?? null,
  noticeFromDays: r.notice_from_days ?? null,
  handledTerm: day(r.handled_term),
  handledAs: isHandledAs(r.handled_as) ? r.handled_as : null,
  alsoTell: bankRefId(r.also_tell),
  payments,
});

async function readGate(event: H3Event, orgId: string) {
  await requireMoneyRead(event, orgId);
  await requireModule(event, orgId, "vendors");
}
async function writeGate(event: H3Event, orgId: string): Promise<string> {
  const { userId } = await requireAdminAccess(event, orgId);
  await requireModule(event, orgId, "vendors");
  if (!vendorHistoryReady()) refuse(409, "not_ready", "Vendor records are not switched on yet.");
  return String(userId);
}

// ── The list ────────────────────────────────────────────────────────────────

export interface VendorHistoryEntry {
  standing: Standing;
  people: string[];
  records: number;
}

/** Each vendor's standing, people and number of papers, by id, for the vendor list. */
export async function vendorStandings(event: H3Event, orgId: string): Promise<{ ready: boolean; vendors: Record<string, VendorHistoryEntry> }> {
  await readGate(event, orgId);
  if (!vendorHistoryReady()) return { ready: false, vendors: {} };
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    vendors: { collection: "hoa_vendors", fields: ["id", "status"], filter: org, limit: -1 },
    people: { collection: "vendor_contacts", fields: ["vendor", "name"], filter: org, sort: ["date_created"], limit: -1 },
    records: { collection: "vendor_records", fields: ["vendor", "kind", "outcome"], filter: org, limit: -1 },
    lines: { collection: "bank_row_lines", fields: ["vendor"], filter: { ...org, vendor: { status: { _eq: REFERENCE } }, confirmed_by: { _nnull: true } }, limit: -1 },
    expenses: { collection: "payment_expenses", fields: ["vendor_ref"], filter: { ...org, vendor_ref: { status: { _eq: REFERENCE } } }, limit: -1 },
  })) as Record<string, any[]>;
  const paid = new Set([...(read.lines ?? []).map((l) => bankRefId(l.vendor)), ...(read.expenses ?? []).map((e) => bankRefId(e.vendor_ref))]);
  const group = (rows: any[] | undefined) => {
    const by = new Map<string, any[]>();
    for (const r of rows ?? []) {
      const id = String(bankRefId(r.vendor));
      by.set(id, [...(by.get(id) ?? []), r]);
    }
    return by;
  };
  const people = group(read.people);
  const records = group(read.records);
  return {
    ready: true,
    vendors: Object.fromEntries(
      (read.vendors ?? []).map((v) => {
        const id = String(v.id);
        const mine = records.get(id) ?? [];
        return [id, { standing: standingOf({ status: v.status, paid: paid.has(id), records: mine }), people: (people.get(id) ?? []).map((p) => String(p.name)), records: mine.length }];
      }),
    ),
  };
}

// ── One vendor ──────────────────────────────────────────────────────────────

async function requireVendor(orgId: string, id: string): Promise<any> {
  const { vendor } = (await readItemsBatch({
    vendor: { collection: "hoa_vendors", fields: ["id", "company", "name", "status"], filter: { id: { _eq: id }, organization: { _eq: orgId } }, limit: 1 },
  })) as Record<string, any[]>;
  return vendor?.[0] ?? refuse(404, "not_found", "That vendor is not in this community.");
}

/** Every payment to or from this vendor: its labelled past bank rows, rows connected to its papers, and its expenses. */
async function paymentsOf(orgId: string, vendorId: string, links: readonly any[]): Promise<VendorPayment[]> {
  const org = { organization: { _eq: orgId } };
  const first = (await readItemsBatch({
    // A suggestion nobody confirmed is not a payment to them.
    lines: { collection: "bank_row_lines", fields: ["row", "amount"], filter: { ...org, vendor: { _eq: vendorId }, confirmed_by: { _nnull: true } }, limit: -1 },
    expenses: {
      collection: "payment_expenses",
      fields: ["id", "title", "amount", "paid_date", "expense_date", "date_created", "status"],
      filter: { ...org, vendor_ref: { _eq: vendorId }, status: { _eq: "paid" } },
      limit: -1,
    },
  })) as Record<string, any[]>;
  const ofLines = new Map<string, number>();
  for (const l of first.lines ?? []) {
    const row = String(bankRefId(l.row));
    ofLines.set(row, (ofLines.get(row) ?? 0) + Number(l.amount));
  }
  const rowIds = [...new Set([...ofLines.keys(), ...links.flatMap((l) => bankRefId(l.row) ?? [])])];
  const second = rowIds.length
    ? ((await readItemsBatch({
        rows: { collection: "bank_transactions", fields: ["id", "date", "amount", "name", "merchant", "removed_at"], filter: { ...org, id: { _in: rowIds } }, limit: -1 },
        ...(filesReady() ? { files: { collection: "transaction_file_rows", fields: ["row", "document.id", "document.kind"], filter: { ...org, row: { _in: rowIds } }, limit: -1 } } : {}),
      })) as Record<string, any[]>)
    : {};
  const out: VendorPayment[] = (second.rows ?? [])
    .filter((r) => !r.removed_at)
    .map((r) => ({
      id: `row:${r.id}`,
      date: day(r.date)!,
      amount: -Number((ofLines.get(String(r.id)) ?? Number(r.amount)).toFixed(2)),
      name: String(r.name || r.merchant || "Bank payment"),
      files: (second.files ?? []).filter((f) => bankRefId(f.row) === String(r.id) && f.document?.id).map((f) => ({ id: String(f.document.id), label: fileKindLabel(f.document.kind) })),
    }));
  for (const e of first.expenses ?? []) {
    out.push({ id: `expense:${e.id}`, date: day(e.paid_date ?? e.expense_date ?? e.date_created) ?? "", amount: Number(e.amount) || 0, name: String(e.title || "Expense"), files: [] });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

const paymentIdOf = (l: any): string | null => {
  const row = bankRefId(l.row);
  const expense = bankRefId(l.expense);
  return row ? `row:${row}` : expense ? `expense:${expense}` : null;
};

export async function vendorProfile(event: H3Event, orgId: string, id: string) {
  await readGate(event, orgId);
  const { isAdmin } = await checkAdminAccess(event, orgId);
  const ready = vendorHistoryReady();
  const alerts = ready && contractAlertsReady();
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    vendor: { collection: "hoa_vendors", fields: [...liveFieldsOf("hoa_vendors", VENDOR_PROFILE_FIELDS)], filter: { ...org, id: { _eq: id } }, limit: 1 },
    onProjects: { collection: "hoa_projects_vendors", fields: ["role", "hoa_projects_id.id", "hoa_projects_id.title", "hoa_projects_id.organization"], filter: { hoa_vendors_id: { _eq: id } }, limit: -1 },
    ...(isAdmin ? { projects: { collection: "hoa_projects", fields: ["id", "title"], filter: org, sort: ["title"], limit: -1 } } : {}),
    ...(isAdmin && alerts ? { members: { collection: "hoa_members", fields: ["user", "first_name", "last_name"], filter: { ...org, status: { _eq: "active" }, user: { _nnull: true } }, sort: ["first_name"], limit: -1 } } : {}),
    ...(ready
      ? {
          people: { collection: "vendor_contacts", fields: CONTACT_FIELDS, filter: { ...org, vendor: { _eq: id } }, sort: ["date_created", "name"], limit: -1 },
          records: { collection: "vendor_records", fields: [...RECORD_FIELDS, ...(alerts ? CONTRACT_FIELDS : [])], filter: { ...org, vendor: { _eq: id } }, sort: ["-dated_on", "title"], limit: -1 },
          links: { collection: "vendor_record_payments", fields: ["record", "row", "expense"], filter: { ...org, record: { vendor: { _eq: id } } }, limit: -1 },
        }
      : {}),
  })) as Record<string, any[]>;
  const v = read.vendor?.[0];
  if (!v) refuse(404, "not_found", "That vendor is not in this community.");
  const links = read.links ?? [];
  const payments = await paymentsOf(orgId, id, links);
  const here = new Set(payments.map((p) => p.id));
  const records = (read.records ?? []).map((r) =>
    recordOut(r, links.filter((l) => bankRefId(l.record) === String(r.id)).flatMap((l) => paymentIdOf(l) ?? []).filter((p) => here.has(p))),
  );
  return {
    ready,
    canEdit: isAdmin && ready,
    isAdmin,
    /** Renewal and notice days can be kept (docs/spec-contract-alerts.md). */
    contractAlerts: alerts,
    vendor: {
      id: String(v.id), label: vendorLabel(v), company: v.company || null, name: v.name || null, email: v.email || null, phone: v.phone || null,
      website: v.website || null, address: v.address || null, category: v.category || null, categoryOther: v.category_other || null, status: String(v.status ?? "active"),
      services: v.services || null, referredBy: v.referred_by || null, activeSince: day(v.active_since), activeUntil: day(v.active_until), contractEnd: day(v.contract_end), notes: v.notes || null,
    },
    standing: standingOf({ status: v.status, paid: payments.length > 0, records }),
    people: (read.people ?? []).map(contactOut),
    records,
    payments,
    totals: totalsOf(payments),
    projects: (read.onProjects ?? [])
      .filter((p) => p.hoa_projects_id?.id && bankRefId(p.hoa_projects_id.organization) === orgId)
      .map((p) => ({ id: String(p.hoa_projects_id.id), title: String(p.hoa_projects_id.title ?? "Project"), role: p.role || null })),
    /** The community's projects, for the record form. */
    projectChoices: (read.projects ?? []).map((p) => ({ id: String(p.id), title: String(p.title ?? "Project") })),
    /** Who can be named on a contract: members with a login. */
    tellChoices: contractMembers(read.members ?? []),
  };
}
export type VendorProfile = Awaited<ReturnType<typeof vendorProfile>>;

// ── One project ─────────────────────────────────────────────────────────────

const AGREEMENTS = RECORD_KINDS.filter(hasOutcome);

/** Whoever may use the paper wizard on this project; one answer, 403, for another community's or none. */
async function requireProjectPapers(event: H3Event, orgId: string, projectId: string): Promise<void> {
  const { project } = (await readItemsBatch({
    project: { collection: "hoa_projects", fields: ["id", "team"], filter: { id: { _eq: projectId }, organization: { _eq: orgId } }, limit: 1 },
  })) as Record<string, any[]>;
  if (!project?.length) throw createError({ statusCode: 403, message: "Board or admin access required" });
  await requirePaperWizard(event, orgId, { team: bankRefId(project[0].team) });
}

/**
 * The proposals and contracts kept for one project, what went ahead first, then
 * the newest. For the vendor page's readers, and for whoever may use the paper
 * wizard on this project, so they can see the paper they added. Nobody else:
 * the project page is open to people who may not see what was quoted.
 */
export async function projectRecords(event: H3Event, orgId: string, projectId: string): Promise<{ records: ProjectRecord[] }> {
  await requireUserSession(event);
  if (!(await canReadMoney(event, orgId))) await requireProjectPapers(event, orgId, projectId);
  await requireModule(event, orgId, "vendors");
  if (!vendorHistoryReady() || !projectId) return { records: [] };
  const { records } = (await readItemsBatch({
    records: {
      collection: "vendor_records",
      fields: [...RECORD_FIELDS, "file.filesize", "vendor.id", "vendor.company", "vendor.name"],
      filter: { organization: { _eq: orgId }, project: { _eq: projectId }, kind: { _in: AGREEMENTS } },
      limit: -1,
    },
  })) as Record<string, any[]>;
  const first = (r: ProjectRecord) => (r.outcome === "accepted" ? 0 : 1);
  return {
    records: (records ?? [])
      .map((r) => ({ ...recordOut(r, []), vendor: { id: String(bankRefId(r.vendor)), label: vendorLabel(r.vendor) }, fileSize: Number(r.file?.filesize) || null }))
      .sort((a, b) => first(a) - first(b) || (b.datedOn ?? "").localeCompare(a.datedOn ?? "") || a.title.localeCompare(b.title)),
  };
}

// ── Writing ─────────────────────────────────────────────────────────────────

const textIn = (v: unknown, max: number, what: string): string | null => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length > max) refuse(400, "too_long", `Keep ${what} under ${max} characters.`);
  return s || null;
};
const dateIn = (v: unknown, what: string): string | null => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) refuse(400, "bad_date", `Check the date ${what}.`);
  return s;
};

/** One row of this vendor, or a 404. */
async function ownRow(collection: "vendor_contacts" | "vendor_records", orgId: string, vendorId: string, id: string, fields: string[] = ["id"]): Promise<any> {
  const { row } = (await readItemsBatch({ row: { collection, fields, filter: { id: { _eq: id }, organization: { _eq: orgId }, vendor: { _eq: vendorId } }, limit: 1 } })) as Record<string, any[]>;
  return row?.[0] ?? refuse(404, "not_found", collection === "vendor_contacts" ? "That person is no longer here." : "That document is no longer here.");
}

/** Add a person, or change one (`contactId`). */
export async function saveContact(event: H3Event, orgId: string, vendorId: string, input: Record<string, unknown>): Promise<VendorContact> {
  const userId = await writeGate(event, orgId);
  await requireVendor(orgId, vendorId);
  const name = textIn(input.name, 120, "the name");
  if (!name) refuse(400, "name_required", "Enter their name.");
  const email = textIn(input.email, 200, "the email");
  if (email && !/^\S+@\S+\.\S+$/.test(email)) refuse(400, "bad_email", "Check the email address.");
  const data = { name, role: textIn(input.role, 120, "what they do"), email, phone: textIn(input.phone, 60, "the phone number"), note: textIn(input.note, 300, "the note") };
  if (input.contactId) {
    const id = String(input.contactId);
    await ownRow("vendor_contacts", orgId, vendorId, id);
    return contactOut(await request(updateItem("vendor_contacts" as never, id as never, { ...data, user_updated: userId } as never, { fields: CONTACT_FIELDS } as never)));
  }
  return contactOut(await createAs("vendor_contacts", { organization: orgId, vendor: vendorId, ...data }, userId, { query: { fields: CONTACT_FIELDS } }));
}

export async function removeContact(event: H3Event, orgId: string, vendorId: string, id: string): Promise<void> {
  await writeGate(event, orgId);
  await ownRow("vendor_contacts", orgId, vendorId, id);
  await request(deleteItem("vendor_contacts" as never, id as never));
}

async function dropFile(orgId: string, id: string | null): Promise<void> {
  if (!id) return;
  try {
    const [file] = await request<Array<{ id: string; filesize?: unknown }>>(readFiles({ filter: { id: { _eq: id }, description: { _eq: RECORD_FILE_MARKS.vendor } }, fields: ["id", "filesize"], limit: 1 } as never));
    if (!file) return;
    await request((deleteFiles as any)([file.id]));
    await addOrgStorageUsage(orgId, -(Number(file.filesize) || 0));
  } catch (e: any) {
    console.error("[vendor-history] file not deleted:", e?.message ?? e);
  }
}

/** Add a proposal, contract or other paper, or change one (`recordId`). A new file takes the old one's place. */
export async function saveRecord(event: H3Event, orgId: string, vendorId: string, input: Record<string, unknown>, part: UploadPart | undefined): Promise<{ id: string }> {
  const userId = await writeGate(event, orgId);
  const vendor = await requireVendor(orgId, vendorId);
  return writeRecord(userId, orgId, vendor, input, part);
}

/**
 * saveRecord after its gate. It decides nothing about who may: the caller has
 * (saveRecord, or the paper wizard's requirePaperWizard), and has confirmed
 * `vendor` is this community's. `opts.importKey` is kept on a new record, and
 * `opts.made` hears its id as soon as it exists, so a caller can take it back
 * if a later write fails.
 */
export async function writeRecord(
  userId: string,
  orgId: string,
  vendor: { id: string; status?: string | null },
  input: Record<string, unknown>,
  part: UploadPart | undefined,
  opts: { importKey?: string; made?: (id: string) => void } = {},
): Promise<{ id: string }> {
  const vendorId = String(vendor.id);
  const before = input.recordId ? await ownRow("vendor_records", orgId, vendorId, String(input.recordId), ["id", "file", ...(contractAlertsReady() ? CONTRACT_FIELDS : []), "ends_on"]) : null;
  if (!isRecordKind(input.kind)) refuse(400, "bad_kind", "Say what the document is.");
  const kind = input.kind as RecordKind;
  const title = textIn(input.title, 160, "what it is for");
  if (!title) refuse(400, "title_required", "Say what it is for.");
  const typed = String(input.amount ?? "").replace(/[$,\s]/g, "");
  const amount = typed ? Number(typed) : null;
  if (amount !== null && !(amount >= 0 && amount < 1e9)) refuse(400, "bad_amount", "Check the price.");
  const starts = dateIn(input.startsOn, "it starts");
  const ends = dateIn(input.endsOn, "it ends");
  if (starts && ends && ends < starts) refuse(400, "bad_dates", "It ends before it starts.");
  const summary = String(input.summary ?? "").trim().slice(0, 4000) || null;
  const project = input.projectId ? String(input.projectId) : null;
  if (project) {
    const { row } = (await readItemsBatch({ row: { collection: "hoa_projects", fields: ["id"], filter: { id: { _eq: project }, organization: { _eq: orgId } }, limit: 1 } })) as Record<string, any[]>;
    if (!row?.length) refuse(400, "no_project", "That project is not in this community.");
  }
  const outcome = hasOutcome(kind) && isOutcome(input.outcome) ? input.outcome : "unknown";
  const data: Record<string, unknown> = {
    kind, title, outcome, amount, amount_per: isAmountPer(input.amountPer) ? input.amountPer : "once",
    dated_on: dateIn(input.datedOn, "on it"), starts_on: starts, ends_on: ends, summary, project,
  };
  if (contractAlertsReady()) Object.assign(data, await contractTermsIn(orgId, kind, ends, input, before));
  let fileId: string | null = null;
  if (part?.data?.length) {
    const file = await storeRecordUpload(orgId, userId, part, {
      record: "vendor",
      accept: ["pdf", "jpeg", "png", "webp"],
      maxBytes: MAX_BYTES,
      missing: "Choose the file.",
      wrongKind: "Attach a PDF or a photo (JPEG, PNG or WebP).",
      tooBig: "That file is over 4 MB. Save a smaller copy and try again.",
      fallbackName: kind,
    });
    fileId = file.id;
    data.file = file.id;
    await addOrgStorageUsage(orgId, part.data.length);
  }
  let id: string;
  try {
    if (before) {
      id = String(before.id);
      await request(updateItem("vendor_records" as never, id as never, { ...data, user_updated: userId } as never));
    } else {
      id = String((await createAs<any>("vendor_records", { organization: orgId, vendor: vendorId, ...data, ...(opts.importKey ? { import_key: opts.importKey } : {}) }, userId, { query: { fields: ["id"] } })).id);
      opts.made?.(id);
    }
  } catch (e) {
    await dropFile(orgId, fileId);
    throw e;
  }
  if (fileId && before) await dropFile(orgId, bankRefId(before.file));
  if (outcome === "accepted" && vendor.status === REFERENCE) await request(updateItem("hoa_vendors" as never, vendorId as never, { status: "active" } as never));
  return { id };
}

const countIn = (v: unknown, what: string): number | null => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (!/^\d{1,4}$/.test(s)) refuse(400, "bad_number", `Enter ${what} as a whole number.`);
  return Number(s);
};

/** A contract's renewal and notice days, checked. New terms take back what was decided for the old ones. */
async function contractTermsIn(orgId: string, kind: RecordKind, ends: string | null, input: Record<string, unknown>, before: any): Promise<Record<string, unknown>> {
  const renewal = kind === "contract" && isRenewal(input.renewal) ? input.renewal : "unknown";
  const renews = renewal === "renews";
  const terms = {
    endsOn: ends,
    renewal,
    renewsMonths: renews ? countIn(input.renewsMonths, "how many months it renews for") : null,
    noticeByDays: renews ? countIn(input.noticeByDays, "the last day to give notice") : null,
    noticeFromDays: renews ? countIn(input.noticeFromDays, "the first day to give notice") : null,
  };
  const wrong = checkTerms(terms);
  if (wrong) refuse(400, "bad_terms", wrong);
  const tell = kind === "contract" && input.alsoTell ? String(input.alsoTell) : null;
  if (tell && tell !== bankRefId(before?.also_tell)) {
    const { row } = (await readItemsBatch({ row: { collection: "hoa_members", fields: ["id"], filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _eq: tell } }, limit: 1 } })) as Record<string, any[]>;
    if (!row?.length) refuse(400, "no_member", "That person is not a member of this community.");
  }
  const moved = !!before && (day(before.ends_on) !== ends || (before.renewal ?? "unknown") !== renewal || (before.renews_months ?? null) !== terms.renewsMonths);
  return {
    renewal, renews_months: terms.renewsMonths, notice_by_days: terms.noticeByDays, notice_from_days: terms.noticeFromDays, also_tell: tell,
    ...(moved ? { handled_term: null, handled_as: null, handled_by: null, handled_at: null } : {}),
  };
}

/** Say what was decided about a contract's current term, or take it back (`as` null). Alerts for the term stop. */
export async function setContractHandled(event: H3Event, orgId: string, vendorId: string, recordId: string, as: unknown): Promise<{ handledAs: string | null }> {
  const userId = await writeGate(event, orgId);
  if (!contractAlertsReady()) refuse(409, "not_ready", "Contract alerts are not switched on yet.");
  const row = await ownRow("vendor_records", orgId, vendorId, recordId, ["id", "kind", "ends_on", ...CONTRACT_FIELDS]);
  if (row.kind !== "contract") refuse(400, "not_contract", "Only a contract can be marked.");
  let data: Record<string, unknown> = { handled_term: null, handled_as: null, handled_by: null, handled_at: null };
  if (as) {
    const r = recordOut(row, []);
    if (!isHandledAs(as) || (as === "done") === (r.renewal === "renews")) refuse(400, "bad_choice", "Say what was decided.");
    const { today } = await orgToday(orgId);
    const state = contractState(r satisfies ContractTerms, today);
    if (!state) refuse(409, "over", "This contract is already over.");
    data = { handled_term: state!.termEnds, handled_as: as, handled_by: userId, handled_at: new Date().toISOString() };
  }
  await request(updateItem("vendor_records" as never, recordId as never, { ...data, user_updated: userId } as never));
  return { handledAs: as ? String(as) : null };
}

export async function removeRecord(event: H3Event, orgId: string, vendorId: string, id: string): Promise<void> {
  await writeGate(event, orgId);
  await dropRecord(orgId, vendorId, id);
}

/** removeRecord after its gate: the record, then its file. */
export async function dropRecord(orgId: string, vendorId: string, id: string): Promise<void> {
  const row = await ownRow("vendor_records", orgId, vendorId, id, ["id", "file"]);
  await request(deleteItem("vendor_records" as never, id as never));
  await dropFile(orgId, bankRefId(row.file));
}

/** Say which of this vendor's payments were made under a paper: the whole list, each time. */
export async function setRecordPayments(event: H3Event, orgId: string, vendorId: string, recordId: string, sent: unknown): Promise<{ payments: string[] }> {
  const userId = await writeGate(event, orgId);
  await ownRow("vendor_records", orgId, vendorId, recordId);
  const wanted = [...new Set((Array.isArray(sent) ? sent : []).map(String))];
  if (wanted.length > MAX_RECORD_PAYMENTS) refuse(400, "too_many", `Connect ${MAX_RECORD_PAYMENTS} payments or fewer.`);
  const org = { organization: { _eq: orgId } };
  const { links } = (await readItemsBatch({
    links: { collection: "vendor_record_payments", fields: ["id", "record", "row", "expense"], filter: { ...org, record: { vendor: { _eq: vendorId } } }, limit: -1 },
  })) as Record<string, any[]>;
  const payments = new Map((await paymentsOf(orgId, vendorId, links ?? [])).map((p) => [p.id, p]));
  if (wanted.some((p) => !payments.has(p))) refuse(404, "not_found", "One of those payments is not this vendor's.");
  const mine = (links ?? []).filter((l) => bankRefId(l.record) === recordId);
  const have = new Set(mine.map(paymentIdOf));
  const add = wanted.filter((p) => !have.has(p));
  // A link whose statement was removed names no payment: it goes once the list is set again.
  const gone = mine.filter((l) => !wanted.includes(paymentIdOf(l) ?? ""));
  if (add.length) {
    await createManyAs(
      "vendor_record_payments",
      add.map((p) => {
        const [type, id] = p.split(":");
        const pay = payments.get(p)!;
        return { organization: orgId, record: recordId, row: type === "row" ? id : null, expense: type === "expense" ? id : null, row_text: paymentText(pay) };
      }),
      userId,
      { query: { fields: ["id"] } },
    );
  }
  if (gone.length) await request(deleteItems("vendor_record_payments" as never, gone.map((l) => l.id) as never));
  return { payments: wanted };
}
/** The payment in words, kept in case its statement is removed. Signed as the bank signs it. */
export const paymentText = (p: Pick<VendorPayment, "date" | "name" | "amount">): string => `${p.date} · ${p.name.slice(0, 200)} · ${(-p.amount).toFixed(2)}`;

export async function streamRecordFile(event: H3Event, orgId: string, vendorId: string, recordId: string) {
  await requireUserSession(event);
  if (!(await canReadMoney(event, orgId))) {
    // Only a paper on the card of a project this person may use the wizard on.
    const row = vendorHistoryReady() ? await ownRow("vendor_records", orgId, vendorId, recordId, ["id", "kind", "project"]).catch(() => null) : null;
    const project = bankRefId(row?.project);
    if (!project || !AGREEMENTS.includes(row.kind)) throw createError({ statusCode: 403, message: "Board or admin access required" });
    await requireProjectPapers(event, orgId, project);
  }
  await requireModule(event, orgId, "vendors");
  if (!vendorHistoryReady()) refuse(404, "no_file", "That document is no longer here.");
  const row = await ownRow("vendor_records", orgId, vendorId, recordId, ["id", "file.id", "file.filename_download"]);
  if (!row.file?.id) refuse(404, "no_file", "There is no file on this document.");
  return streamDirectusFile(event, { id: String(row.file.id), filename_download: row.file.filename_download }, { transforms: false });
}
