/**
 * Import homes and owners, the server side (package 5.1,
 * docs/spec-payments-onboarding.md §2): read the file, read the community in
 * one batch, write a planned job, and undo it.
 *
 * Nothing here invites or mails anyone (rule 1): no `hoa_invitations` row, no
 * mail function. An import makes `hoa_units`, `hoa_members` (no login) and
 * `hoa_member_units` rows.
 *
 * A retry is safe: the job is kept in the `setup_imports` row before anything
 * is written, and each step skips what is there (a unit by its number, a
 * member by `import_ref`, a link by member and unit).
 */
import { createHash } from "node:crypto";
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { parseCsv } from "#core/shared/bank/statement-import";
import { homeKey } from "#core/shared/money/paid-ahead";
import { buildHomesImportEntry } from "#core/shared/ledger/entries";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { isClientKey } from "#core/shared/receivables/record";
import {
  MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, balancesKey, guessMap, planHomeImport,
  type ColumnMap, type ExistingHome, type ExistingMember, type ImportExisting, type ImportFile, type ImportJob, type ImportOptions, type ImportPlan,
} from "#core/shared/units/home-import";
import { createManyAs } from "#core/server/utils/create-as";
import { orgName } from "#core/server/utils/org-name";
import { orgToday, writeOwnedSince } from "#core/server/utils/owned-since";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { XlsxError, readXlsx } from "#core/server/utils/xlsx-read";

// Looked up at call time, so a test's partial mock of the SDK still loads this file.
const op = (name: string, ...a: unknown[]) => (sdk as any)[name](...a);
const request = (o: unknown) => getTypedDirectus().request(o as never) as Promise<any>;

const refuse = (statusCode: number, reason: string, message: string, data: Record<string, unknown> = {}) =>
  createError({ statusCode, message, statusMessage: message, data: { reason, ...data } });

const refOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

// ── The file ────────────────────────────────────────────────────────────────

const SAVE_AS = "Save it as .xlsx or .csv and try again.";

export interface ReadFile extends ImportFile {
  format: "xlsx" | "csv";
}

/** The first non-empty row is the header; the rest are the homes. */
export function readImportFile(bytes: Buffer, filename: string): ReadFile {
  if (!bytes.length) throw refuse(400, "empty", "That file is empty.");
  if (bytes.length > MAX_IMPORT_BYTES) throw refuse(413, "too_big", "That file is over 4 MB. Split it and import each part.");
  if (/\.(xls|numbers|gsheet)$/i.test(filename)) throw refuse(400, "unreadable", SAVE_AS);
  let table: string[][];
  let format: ReadFile["format"] = "csv";
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    format = "xlsx";
    try {
      table = readXlsx(bytes);
    } catch (e) {
      if (!(e instanceof XlsxError)) throw e;
      throw refuse(400, "unreadable", SAVE_AS);
    }
  } else {
    // An old .xls (or any binary) is not a CSV.
    if (bytes.subarray(0, 8000).includes(0) || bytes.readUInt32BE(0) === 0xd0cf11e0) throw refuse(400, "unreadable", SAVE_AS);
    table = parseCsv(bytes.toString("utf8"));
  }
  const at = table.findIndex((r) => r.some((c) => c.trim()));
  if (at < 0) throw refuse(400, "empty", "That file has no rows.");
  const headers = table[at]!.map((h) => h.trim());
  const rows = table.slice(at + 1);
  const filled = rows.filter((r) => r.some((c) => c.trim())).length;
  if (!filled) throw refuse(400, "empty", "That file has headers but no homes.");
  if (filled > MAX_IMPORT_ROWS) throw refuse(413, "too_many", `That file has ${filled} rows. Import at most ${MAX_IMPORT_ROWS} at a time.`);
  return { headers, rows, headerLine: at + 1, format };
}

export interface ImportUpload {
  orgId: string;
  filename: string;
  bytes: Buffer;
  columnMap: ColumnMap | null;
  clientKey: string | null;
  fingerprint: string;
  apply: Set<string>;
}

export async function readImportUpload(event: H3Event): Promise<ImportUpload> {
  const parts = (await readMultipartFormData(event)) ?? [];
  const text = (name: string) => parts.find((p) => p.name === name)?.data?.toString("utf8") ?? "";
  const json = (name: string): any => {
    const raw = text(name);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      throw refuse(400, "bad_form", "Check the form.");
    }
  };
  const file = parts.find((p) => p.name === "file");
  const orgId = text("orgId");
  if (!orgId) throw refuse(400, "org_required", "orgId is required");
  if (!file?.data) throw refuse(400, "no_file", "Choose the file of homes and owners.");
  const map = json("columnMap");
  const apply = json("apply");
  return {
    orgId,
    filename: (file.filename || "homes-and-owners.csv").replace(/[\\/]/g, "_").slice(0, 200),
    bytes: file.data,
    columnMap: map && typeof map === "object" && !Array.isArray(map) ? (map as ColumnMap) : null,
    clientKey: isClientKey(text("clientKey")) ? text("clientKey") : null,
    fingerprint: text("fingerprint"),
    apply: new Set(Array.isArray(apply) ? apply.map(String) : []),
  };
}

// ── The community as it is ──────────────────────────────────────────────────

export const IMPORT_RECORD_FIELDS = [
  "id", "status", "file", "file_name", "file_sha256", "column_map", "client_key", "fingerprint", "counts", "made", "changes", "balances", "date_created",
];
const MEMBER_FIELDS = ["id", "first_name", "last_name", "company", "email", "phone", "mailing_address", "status", "user", "member_type"];
const LINK_FIELDS = ["id", "unit_id", "member_id", "member_type", "is_primary_unit", "start_date", "end_date"];

/** Admins only (D-151), never on the demo community; answers who. */
export async function requireImporter(event: H3Event, orgId: string, opts: { write?: boolean } = {}): Promise<string> {
  await requireUserSession(event);
  const { userId } = await requireAdminAccess(event, orgId);
  if (opts.write && (await isDemoOrg(orgId))) throw refuse(403, "demo_read_only", "The demo community can't be imported into.");
  return userId!;
}

export interface Community {
  existing: ImportExisting;
  options: ImportOptions;
  /** The newest import's column map. */
  remembered: ColumnMap | null;
  /** Every import row, newest first. */
  records: any[];
}

export async function loadCommunity(orgId: string): Promise<Community> {
  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "books_start_date"], limit: 1 },
      units: {
        collection: "hoa_units",
        filter: { organization: { _eq: orgId } },
        fields: ["id", "unit_number", "status", "account_number", "address", "dues_rate", "voting_weight"],
        limit: -1,
      },
      members: { collection: "hoa_members", filter: { organization: { _eq: orgId } }, fields: MEMBER_FIELDS, limit: -1 },
      links: { collection: "hoa_member_units", filter: { unit_id: { organization: { _eq: orgId } } }, fields: LINK_FIELDS, limit: -1 },
      funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "name", "kind", "status"], limit: -1 },
      records: { collection: "setup_imports", filter: { organization: { _eq: orgId } }, fields: IMPORT_RECORD_FIELDS, sort: ["-date_created"], limit: 100 },
      pastYears: { collection: "past_years", filter: { organization: { _eq: orgId } }, fields: ["id"], limit: 1 },
    },
    orgId,
  );

  const members = new Map<string, ExistingMember & { type: string | null }>(
    (read.members as any[]).map((m) => [
      String(m.id),
      {
        memberId: String(m.id),
        first: m.first_name ?? "",
        last: m.last_name ?? "",
        company: m.company ?? "",
        email: m.email ?? null,
        phone: m.phone ?? null,
        mailing: m.mailing_address ?? null,
        status: m.status ?? "active",
        hasLogin: !!refOf(m.user),
        type: m.member_type ?? null,
      },
    ]),
  );
  const homes = new Map<string, ExistingHome>(
    (read.units as any[]).map((u) => [
      String(u.id),
      {
        unitId: String(u.id),
        unitNumber: String(u.unit_number ?? ""),
        accountNumber: u.account_number ?? null,
        address: u.address ?? null,
        duesRate: num(u.dues_rate),
        votingWeight: num(u.voting_weight),
        status: u.status ?? "active",
        owners: [],
      },
    ]),
  );
  for (const link of read.links as any[]) {
    const home = homes.get(refOf(link.unit_id) ?? "");
    const m = members.get(refOf(link.member_id) ?? "");
    if (!home || !m) continue;
    const kind = link.member_type ?? m.type ?? "owner";
    home.owners.push({
      linkId: String(link.id),
      memberId: m.memberId,
      first: m.first,
      last: m.last,
      company: m.company,
      email: m.email,
      phone: m.phone,
      mailing: m.mailing,
      startDate: day(link.start_date),
      endDate: day(link.end_date),
      primary: !!link.is_primary_unit,
      hasLogin: m.hasLogin,
      type: kind === "tenant" || kind === "representative" ? kind : "owner",
    });
  }

  const org = (read.org as any[])[0];
  const records = read.records as any[];
  const done = records.find((r) => r.status === "imported" && r.counts?.state === "done");
  return {
    existing: { homes: [...homes.values()], members: [...members.values()] },
    options: {
      today: orgToday(org),
      startDate: day(org?.books_start_date),
      funds: (read.funds as any[]).map((f) => ({ id: String(f.id), name: String(f.name ?? ""), operating: f.kind === "operating", closed: f.status === "closed" })),
      hasPastYears: (read.pastYears as any[]).length > 0,
      duesLocked: lead,
      knownBalances: done ? balancesKey(groupBalances(done.balances)) : null,
    },
    remembered: records[0]?.column_map ?? null,
    records,
  };
}

const groupBalances = (lines: any) =>
  (Array.isArray(lines) ? lines : []).map((b) => ({ unitNumber: String(b.unitNumber), balances: [b] }));

/** The plan of a file as the community is now, with the hash the write checks. */
export function planFile(file: ImportFile, given: ColumnMap | null, community: Community) {
  const guessed = guessMap(file.headers, given ?? community.remembered);
  if (guessed.missing.length) return { map: guessed.map, missing: guessed.missing, plan: null };
  const plan: ImportPlan = planHomeImport(file, guessed.map, community.existing, community.options);
  plan.fingerprint = createHash("sha256").update(JSON.stringify({ map: guessed.map, plan })).digest("hex");
  return { map: guessed.map, missing: guessed.missing, plan };
}

/** An import that stopped part way, if there is one: it is finished or undone before another. */
export const unfinishedImport = (records: any[]) => records.find((r) => r.status === "imported" && r.counts?.state !== "done") ?? null;

/** Still being written: a row that is young and not marked as failed. */
export const stillWriting = (record: any, now = Date.now()) =>
  record.counts?.state === "writing" && now - Date.parse(String(record.date_created ?? "")) < 2 * 60_000;

// ── Writing ─────────────────────────────────────────────────────────────────

const refPrefix = (importId: string) => `${importId}:`;

/** The unit, member and link ids a job has made so far. */
async function madeSoFar(orgId: string, importId: string) {
  const read = await readItemsBatch({
    units: { collection: "hoa_units", filter: { organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: -1 },
    members: { collection: "hoa_members", filter: { organization: { _eq: orgId }, import_ref: { _starts_with: refPrefix(importId) } }, fields: ["id", "import_ref"], limit: -1 },
    links: { collection: "hoa_member_units", filter: { unit_id: { organization: { _eq: orgId } } }, fields: LINK_FIELDS, limit: -1 },
  });
  const unitByNumber = new Map((read.units as any[]).map((u) => [homeKey(u.unit_number ?? ""), String(u.id)]));
  const memberByKey = new Map((read.members as any[]).map((m) => [String(m.import_ref).slice(refPrefix(importId).length), String(m.id)]));
  const links = new Map((read.links as any[]).map((l) => [`${refOf(l.member_id)}|${refOf(l.unit_id)}`, l]));
  const unitIdOf = (u: ImportJob["links"][number]["unit"]) => ("unitId" in u ? u.unitId : unitByNumber.get(homeKey(u.unitNumber)));
  const memberIdOf = (m: ImportJob["links"][number]["member"]) => ("memberId" in m ? m.memberId : memberByKey.get(m.key));
  return { read, unitByNumber, memberByKey, links, unitIdOf, memberIdOf };
}

/** The ids of everything the job made, for Undo. */
export async function madeIds(orgId: string, importId: string, job: ImportJob) {
  const s = await madeSoFar(orgId, importId);
  return {
    units: job.units.map((u) => s.unitByNumber.get(homeKey(u.unit_number))).filter((id): id is string => !!id),
    members: [...s.memberByKey.values()],
    links: job.links.map((l) => s.links.get(`${s.memberIdOf(l.member)}|${s.unitIdOf(l.unit)}`)?.id).filter((id) => id != null),
  };
}

/** Write a job. Safe to run again after it stopped anywhere. */
export async function writeJob(orgId: string, importId: string, userId: string, job: ImportJob, actor: LedgerActor): Promise<void> {
  let s = await madeSoFar(orgId, importId);

  // 1. Units.
  const units = job.units.filter((u) => !s.unitByNumber.has(homeKey(u.unit_number)));
  const createdUnits = await createManyAs("hoa_units", units.map((u) => ({ organization: orgId, status: "active", sort: 0, ...u })), userId, {
    query: { fields: ["id", "unit_number"] },
  });
  for (const u of createdUnits as any[]) s.unitByNumber.set(homeKey(u.unit_number ?? ""), String(u.id));
  if (job.unitUpdates.length) await request(op("updateItemsBatch", "hoa_units", job.unitUpdates.map((u) => ({ id: u.id, ...u.data }))));

  // 2. Members: no login, no invitation; the Member role, so a later invitation finds the row.
  const role = (useRuntimeConfig().public as Record<string, unknown>).directusRoleMember || null;
  const members = job.members.filter((m) => !s.memberByKey.has(m.key));
  const createdMembers = await createManyAs(
    "hoa_members",
    members.map((m) => ({
      organization: orgId,
      ...m.data,
      member_type: "owner",
      status: "active",
      user: null,
      role,
      import_ref: `${refPrefix(importId)}${m.key}`,
    })),
    userId,
    { query: { fields: ["id", "import_ref"] } },
  );
  for (const m of createdMembers as any[]) s.memberByKey.set(String(m.import_ref).slice(refPrefix(importId).length), String(m.id));
  if (job.memberUpdates.length) await request(op("updateItemsBatch", "hoa_members", job.memberUpdates.map((m) => ({ id: m.id, ...m.data }))));

  // 3. Owner links.
  const links = job.links.flatMap((l) => {
    const member = s.memberIdOf(l.member);
    const unit = s.unitIdOf(l.unit);
    if (!member || !unit) throw new Error(`[home-import] ${importId}: a link's home or owner is missing`);
    if (s.links.has(`${member}|${unit}`)) return [];
    return [{ member_id: member, unit_id: unit, member_type: "owner", is_primary_unit: l.primary, start_date: l.startDate, status: "published" }];
  });
  await createManyAs("hoa_member_units", links, userId, { query: { fields: ["id"] } });

  // Owned since on links that were already there (PB.9b's writer and its ledger line).
  if (job.startDates.length) {
    s = await madeSoFar(orgId, importId);
    const current = new Map((s.read.links as any[]).map((l) => [String(l.id), day(l.start_date)]));
    for (const d of job.startDates) {
      if (current.get(d.linkId) === d.startDate) continue;
      await writeOwnedSince({
        orgId,
        link: { id: d.linkId, unitId: d.unitId, unitLabel: `Unit ${d.unitNumber}`, ownerName: d.ownerName, previous: d.previous },
        startDate: d.startDate,
        actor,
        beforeYear: null,
      });
    }
  }
}

/** Who is acting, as the ledger names them. */
export async function actorFor(orgId: string, userId: string): Promise<LedgerActor> {
  const [me] = ((await request(
    op("readItems", "hoa_members", { filter: { user: { _eq: userId }, organization: { _eq: orgId } }, fields: ["first_name", "last_name", "email"], limit: 1 }),
  )) ?? []) as any[];
  return { userId, name: [me?.first_name, me?.last_name].filter(Boolean).join(" ") || "An admin", email: me?.email ?? null };
}

export async function logImport(orgId: string, importId: string, fileName: string, made: { units: unknown[]; members: unknown[] }, actor: LedgerActor, undone: boolean) {
  await writeAuditEntry(
    buildHomesImportEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      importId,
      fileName,
      homes: made.units.length,
      owners: made.members.length,
      undone,
      actor,
      occurredAt: new Date().toISOString(),
    }),
  ).catch((e) => console.error("[home-import] ledger write failed:", e));
}

const setRecord = (id: string, data: Record<string, unknown>) => request(op("updateItem", "setup_imports", id, data));

/** Run a recorded import to the end, then mark it done. Marks it failed if it stops. */
export async function runImport(orgId: string, userId: string, record: any) {
  const id = String(record.id);
  const job = record.made?.job as ImportJob;
  const counts = record.counts ?? {};
  try {
    const actor = await actorFor(orgId, userId);
    await writeJob(orgId, id, userId, job, actor);
    const made = await madeIds(orgId, id, job);
    await recomputeMemberCount(orgId);
    await logImport(orgId, id, record.file_name, made, actor, false);
    const done = { ...counts, state: "done", homes: made.units.length, owners: made.members.length };
    await setRecord(id, { made: { ...made, job }, counts: done });
    return { id, fileName: record.file_name, counts: done, balances: job.balances };
  } catch (e) {
    await setRecord(id, { counts: { ...counts, state: "failed" } }).catch(() => undefined);
    throw e;
  }
}

/** What an already-finished import answers to its own retry. */
export const importAnswer = (record: any) => ({
  id: String(record.id),
  fileName: record.file_name,
  counts: record.counts,
  balances: record.balances ?? [],
});

// ── Undo ────────────────────────────────────────────────────────────────────

const NONE = "00000000-0000-0000-0000-000000000000";
const any = (ids: string[]) => (ids.length ? ids : [NONE]);

/** What uses anything this import made, in words; empty when it can be undone. */
export async function undoBlockers(
  orgId: string,
  record: any,
  made: { units: string[]; members: string[]; links: unknown[] },
  records: any[],
): Promise<string[]> {
  const units = any(made.units);
  const members = any(made.members);
  const either = (member: string, unit: string) => ({ _or: [{ [member]: { _in: members } }, { [unit]: { _in: units } }] });
  const one = (collection: string, filter: Record<string, unknown>) => ({ collection, filter, fields: ["id"], limit: 1 });
  const read = await readItemsBatch({
    charges: one("payment_requests", either("member", "unit")),
    payments: one("payment_transactions", either("member", "unit")),
    schedules: one("payment_schedules", { member: { _in: members } }),
    openings: one("opening_adjustments", either("member", "unit")),
    autopay: one("autopay_authorizations", { member: { _in: members } }),
    vehicles: one("hoa_vehicles", either("member_id", "unit_id")),
    pets: one("hoa_pets", either("member_id", "unit_id")),
    leases: one("hoa_leases", { _or: [{ unit: { _in: units } }, { tenant: { _in: members } }, { owner: { _in: members } }] }),
    terms: one("hoa_board_members", { hoa_member: { _in: members } }),
    requests: one("hoa_requests", either("member", "unit")),
    // A launch kit made their pay links: a printed or mailed code would stop working (cascade).
    payLinks: one("pay_links", { member: { _in: members }, revoked_at: { _null: true } }),
    people: { collection: "hoa_members", filter: { organization: { _eq: orgId }, id: { _in: members } }, fields: ["id", "user", "email"], limit: -1 },
    invitations: { collection: "hoa_invitations", filter: { organization: { _eq: orgId } }, fields: ["id", "email", "unit"], limit: -1 },
    links: { collection: "hoa_member_units", filter: either("member_id", "unit_id"), fields: ["id", "member_id", "unit_id"], limit: -1 },
  });

  const out: string[] = [];
  const say = (rows: unknown[] | undefined, words: string) => {
    if (rows?.length) out.push(words);
  };
  say(read.charges, "a charge");
  say(read.payments, "a payment");
  say(read.schedules, "a billing schedule");
  say(read.openings, "a balance brought forward");
  say(read.autopay, "autopay");
  say(read.vehicles, "a vehicle");
  say(read.pets, "a pet");
  say(read.leases, "a lease");
  say(read.terms, "a board term");
  say(read.requests, "a request");
  say(read.payLinks, "a pay link from the launch letter");
  if ((read.people as any[]).some((m) => refOf(m.user))) out.push("an owner who has signed in");
  const emails = new Set((read.people as any[]).map((m) => String(m.email ?? "").toLowerCase()).filter(Boolean));
  if ((read.invitations as any[]).some((i) => emails.has(String(i.email ?? "").toLowerCase()) || made.units.includes(refOf(i.unit) ?? ""))) out.push("an invitation");
  const ours = new Set(made.links.map(String));
  if ((read.links as any[]).some((l) => !ours.has(String(l.id)))) out.push("an owner or home assigned since");

  // A later import that matched them.
  const mine = new Set([...made.units, ...made.members]);
  const later = records.some((r) => {
    if (r.status !== "imported" || String(r.id) === String(record.id) || String(r.date_created) <= String(record.date_created)) return false;
    const job = r.made?.job as ImportJob | undefined;
    const touched = [
      ...(job?.links ?? []).flatMap((l) => [(l.unit as any).unitId, (l.member as any).memberId]),
      ...(job?.unitUpdates ?? []).map((u) => u.id),
      ...(job?.memberUpdates ?? []).map((m) => m.id),
    ];
    return touched.some((id) => id && mine.has(id));
  });
  if (later) out.push("a later import");
  return out;
}

export async function deleteMade(made: { units: string[]; members: string[]; links: unknown[] }) {
  if (made.links.length) await request(op("deleteItems", "hoa_member_units", made.links));
  if (made.members.length) await request(op("deleteItems", "hoa_members", made.members));
  if (made.units.length) await request(op("deleteItems", "hoa_units", made.units));
}

/** One import of this community, or 404. */
export async function readImportRecord(orgId: string, id: string): Promise<any> {
  const [record] = ((await request(
    op("readItems", "setup_imports", { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: IMPORT_RECORD_FIELDS, limit: 1 }),
  )) ?? []) as any[];
  if (!record) throw refuse(404, "not_found", "Not found");
  return record;
}
