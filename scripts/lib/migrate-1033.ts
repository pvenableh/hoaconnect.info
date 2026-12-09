/**
 * Shared library for the 1033 Lenox second-pass migration
 * (docs/plan-1033-legacy-migration.md). Every phase script in
 * `scripts/migrate-1033/` builds on this file; read "Rules for every phase" in
 * the plan before adding to it.
 *
 *   Source (legacy 1033): 1033_DIRECTUS_URL + 1033_DIRECTUS_SERVER_TOKEN
 *   Target (HOA Connect): DIRECTUS_URL + DIRECTUS_STATIC_TOKEN
 *
 * The source names start with a digit, so they are read as `process.env["1033_…"]`
 * (a shell cannot export them as plain identifiers).
 *
 * WHAT IT GIVES A PHASE
 * ---------------------
 *   DRY, ORG_SLUG, ORG_ID       `--dry` (or `--dry-run`) on the command line; the target org.
 *   src(), tgt()                raw requests to the source / target, JSON in and out.
 *   readSource(), readTarget()  every row of a collection, paginated.
 *   getOrg()                    checks the target org is there and is the one expected.
 *   createOrFill()              the only write helper for rows: see below.
 *   loadUnitMap(), loadMemberMap()  legacy id → target id, matched read-only.
 *   orgFolder(), copyFile()     files into the org's library, keeping the legacy UUID.
 *   tally(), printTallies(), appendLog()  created / filled / skipped per bucket.
 *   clean(), normTs(), normName(), parseAddress(), dryUuid()  small helpers.
 *
 * CREATE-OR-FILL (rule 1, "never clobber the target")
 * ---------------------------------------------------
 * The org has been edited in the app since the August import (56 members set to
 * `inactive`, logins linked, …). A matched row is therefore never overwritten:
 * createOrFill writes only the fields that are empty on the target (null,
 * undefined, "", [] or {}) and non-empty in the data, and leaves every other
 * field as it is. Outcomes:
 *   created   no target row matched; one was created (or would be, on --dry).
 *   filled    a row matched and at least one empty field was (or would be) written.
 *   skipped   a row matched and had nothing empty to fill, or the caller skipped it.
 *
 * Reads are serialized by Directus (~40 ms each), so phases should load a
 * collection once with readTarget() and match in memory, handing the matched
 * row to createOrFill as `existing`, rather than one filter request per row.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

// ── Environment ─────────────────────────────────────────────────────────────
export const TARGET_URL = process.env.DIRECTUS_URL;
const TARGET_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
export const SOURCE_URL = process.env["1033_DIRECTUS_URL"] || process.env.SOURCE_1033_DIRECTUS_URL;
const SOURCE_TOKEN = process.env["1033_DIRECTUS_SERVER_TOKEN"] || process.env.SOURCE_1033_TOKEN;

if (!TARGET_URL || !TARGET_TOKEN) {
  console.error("❌ Missing target env: DIRECTUS_URL + DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
if (!SOURCE_URL || !SOURCE_TOKEN) {
  console.error("❌ Missing source env: 1033_DIRECTUS_URL + 1033_DIRECTUS_SERVER_TOKEN");
  process.exit(1);
}

/** True when the run must write nothing. */
export const DRY = process.argv.includes("--dry") || process.argv.includes("--dry-run");

export const ORG_SLUG = "1033-lenox";
export const ORG_ID = "5f00fc6d-467d-4794-b1c0-b08b3088217c";

// ── HTTP ────────────────────────────────────────────────────────────────────
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly endpoint: string,
    body: string
  ) {
    super(`HTTP ${status} (${endpoint.split("?")[0]}): ${body}`);
  }
}

async function dxFetch(baseUrl: string, token: string, endpoint: string, options: RequestInit = {}): Promise<any> {
  const isForm = typeof FormData !== "undefined" && options.body instanceof FormData;
  const res = await fetch(`${baseUrl}${endpoint}`, {
    ...options,
    headers: {
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  if (!res.ok) throw new HttpError(res.status, endpoint, await res.text());
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** A request to the legacy 1033 instance. Read it; never write to it. */
export const src = (endpoint: string, options?: RequestInit) => dxFetch(SOURCE_URL!, SOURCE_TOKEN!, endpoint, options);
/** A request to the HOA Connect instance. Writes must check DRY first. */
export const tgt = (endpoint: string, options?: RequestInit) => dxFetch(TARGET_URL!, TARGET_TOKEN!, endpoint, options);

/** Every row of a legacy collection. */
export async function readSource(collection: string, fields = "*", filter?: Record<string, unknown>): Promise<any[]> {
  const out: any[] = [];
  const f = filter ? `&filter=${encodeURIComponent(JSON.stringify(filter))}` : "";
  for (let page = 1; ; page++) {
    const rows = (await src(`/items/${collection}?fields=${fields}${f}&limit=200&page=${page}`))?.data ?? [];
    out.push(...rows);
    if (rows.length < 200) break;
  }
  return out;
}

/** Every row of a target collection matching `filter`. */
export async function readTarget(collection: string, filter: Record<string, unknown>, fields = "*"): Promise<any[]> {
  const out: any[] = [];
  for (let page = 1; ; page++) {
    const rows =
      (await tgt(`/items/${collection}?filter=${encodeURIComponent(JSON.stringify(filter))}&fields=${fields}&limit=200&page=${page}`))?.data ?? [];
    out.push(...rows);
    if (rows.length < 200) break;
  }
  return out;
}

/** The first target row matching `filter`, or null. */
export async function findOne(collection: string, filter: Record<string, unknown>, fields = "id"): Promise<any | null> {
  const res = await tgt(`/items/${collection}?filter=${encodeURIComponent(JSON.stringify(filter))}&fields=${fields}&limit=1`);
  return res?.data?.[0] ?? null;
}

// ── Tallies ─────────────────────────────────────────────────────────────────
export type Outcome = "created" | "filled" | "skipped";
export const stats: Record<string, Record<Outcome, number>> = {};

export function tally(bucket: string, what: Outcome, n = 1): void {
  stats[bucket] ??= { created: 0, filled: 0, skipped: 0 };
  stats[bucket][what] += n;
}

/** The tallies as aligned lines, for the console and the log. */
export function tallyLines(): string[] {
  return Object.entries(stats).map(
    ([k, v]) => `${k.padEnd(16)} created ${String(v.created).padStart(4)}  filled ${String(v.filled).padStart(4)}  skipped ${String(v.skipped).padStart(4)}`
  );
}

export function printTallies(): void {
  console.log(`\n   ${DRY ? "would move (dry run)" : "what moved"}`);
  for (const line of tallyLines()) console.log(`   ${line}`);
}

/** Append a section to logs/1033-migration-<phase>.md (rule 7). */
export function appendLog(phase: string, markdown: string): string {
  const file = `logs/1033-migration-${phase}.md`;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
  return file;
}

// ── Small helpers ───────────────────────────────────────────────────────────
/** Trimmed string, or null when blank. Non-strings pass through (undefined → null). */
export const clean = (v: any) => (typeof v === "string" ? v.trim() || null : (v ?? null));

/** A person's name for matching: trimmed, inner spaces collapsed, lower case. */
export const normName = (first: unknown, last: unknown) =>
  `${first ?? ""} ${last ?? ""}`.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A timestamp from either system, truncated to seconds, for comparing.
 * Source stores `2023-11-17T09:01:04`, Directus returns `…04.000Z`.
 */
export const normTs = (v: any): string => (v ? String(v).replace(" ", "T").slice(0, 19) : "");

/** The community's clock: legacy date and time values with no zone are Miami wall time. */
const LEGACY_ZONE = "America/New_York";

/** A legacy zone-less timestamp as the UTC instant it names, e.g. "2023-02-08T17:00:00" → "2023-02-08T22:00:00.000Z". */
export function legacyToUtc(wall: string): string {
  const asUtc = new Date(`${normTs(wall)}Z`).getTime();
  const offsetAt = (instant: number) => {
    const shown = new Date(instant).toLocaleString("sv-SE", { timeZone: LEGACY_ZONE }).replace(" ", "T");
    return new Date(`${shown}Z`).getTime() - instant;
  };
  // Twice, so a time next to a daylight saving change takes the offset in force then.
  return new Date(asUtc - offsetAt(asUtc - offsetAt(asUtc))).toISOString();
}

/**
 * Whether a target timestamp is the legacy zone-less one: converted to UTC, or
 * still as the August import wrote it (the wall time read as UTC).
 */
export function sameLegacyTime(stored: unknown, wall: string | null | undefined): boolean {
  if (!wall) return !stored;
  return normTs(stored) === normTs(wall) || normTs(stored) === normTs(legacyToUtc(wall));
}

/**
 * When a legacy announcement was sent, as UTC. `date_sent` is a Miami wall time; a few rows
 * (the 2026-12-09 "2026 Annual Meeting Update") are `sent` with it still null, and then the last
 * update is the send (`date_updated` is already UTC). Null for a draft or an unsent row.
 */
export function legacySentAt(a: { date_sent?: string | null; status?: string | null; date_updated?: string | null }): string | null {
  if (a.date_sent) return legacyToUtc(a.date_sent);
  if (a.status === "sent" && a.date_updated) return new Date(a.date_updated).toISOString();
  return null;
}

/** The day a legacy announcement went out (for "sent after the import"): `date_sent`, else its creation day. */
export function legacySentDay(a: { date_sent?: string | null; date_created?: string | null }): string | null {
  return a.date_sent ?? a.date_created ?? null;
}

/**
 * Whether a target email is this legacy announcement: same subject and, when legacy has a send
 * time, the same instant. A `sent` row with no `date_sent` matches on subject alone, since its
 * fallback time would move with any later edit at source.
 */
export function sameLegacyEmail(email: { subject?: unknown; sent_at?: unknown }, a: { title?: string | null; date_sent?: string | null }): boolean {
  if (email.subject !== clean(a.title)) return false;
  return a.date_sent ? sameLegacyTime(email.sent_at, a.date_sent) : true;
}

/** A well-formed, stable stand-in uuid for dry runs. Never written anywhere. */
export function dryUuid(collection: string, key: unknown): string {
  const seed = `${collection}:${JSON.stringify(key)}`;
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  const hex = (Math.abs(h).toString(16) + "0".repeat(12)).slice(0, 12);
  return `00000000-0000-4000-8000-${hex}`;
}

/**
 * A flat legacy address as the JSON the profile page reads
 * (`{ line1, line2, city, state, zip }`). Anything unparsed stays whole in line1.
 */
export function parseAddress(raw: string | null): Record<string, string> | null {
  const text = (raw || "").trim().replace(/\s+/g, " ");
  if (!text) return null;
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) {
    const m = /^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(parts[parts.length - 1]!);
    if (m) {
      const lines = parts.slice(0, parts.length - 2);
      return {
        line1: lines[0] || "",
        ...(lines.length > 1 ? { line2: lines.slice(1).join(", ") } : {}),
        city: parts[parts.length - 2]!,
        state: m[1]!.toUpperCase(),
        zip: m[2]!,
      };
    }
  }
  return { line1: text };
}

// ── Create-or-fill ──────────────────────────────────────────────────────────
/** Empty for fill purposes: null, undefined, "", [] or {}. false and 0 are values. */
export function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

export interface CreateOrFillOptions {
  /** The matched target row, already read (preferred: no extra request). null = no match. */
  existing?: Record<string, any> | null;
  /** Or a filter to find it with. One of `existing` / `match` is required. */
  match?: Record<string, unknown>;
  /** Fields never filled on a matched row (still written on create). */
  createOnly?: string[];
}

export interface CreateOrFillResult {
  id: string;
  outcome: Outcome;
  /** Fields written (or that would be, on --dry) to a matched row. */
  filledFields: string[];
}

/**
 * Create the row, or fill the empty fields of the matched one. Never overwrites
 * a value. On --dry nothing is written and a created row gets a dryUuid.
 *
 * When `existing` is given it must carry every field in `data` (read them with
 * readTarget), otherwise an unread field looks empty and would be filled.
 */
export async function createOrFill(
  collection: string,
  data: Record<string, any>,
  bucket: string,
  opts: CreateOrFillOptions
): Promise<CreateOrFillResult> {
  let existing = opts.existing;
  if (existing === undefined) {
    if (!opts.match) throw new Error(`createOrFill(${collection}): pass existing or match`);
    existing = await findOne(collection, opts.match, ["id", ...Object.keys(data)].join(","));
  }

  if (!existing) {
    let id: string;
    if (DRY) id = data.id ?? dryUuid(collection, opts.match ?? data);
    else id = (await tgt(`/items/${collection}`, { method: "POST", body: JSON.stringify(data) }))?.data?.id;
    tally(bucket, "created");
    return { id, outcome: "created", filledFields: [] };
  }

  const skip = new Set(["id", ...(opts.createOnly ?? [])]);
  const patch: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (skip.has(k) || isEmpty(v)) continue;
    if (!(k in existing)) throw new Error(`createOrFill(${collection}): matched row was read without field "${k}"`);
    if (isEmpty(existing[k])) patch[k] = v;
  }
  const filledFields = Object.keys(patch);
  if (!filledFields.length) {
    tally(bucket, "skipped");
    return { id: existing.id, outcome: "skipped", filledFields };
  }
  if (!DRY) await tgt(`/items/${collection}/${existing.id}`, { method: "PATCH", body: JSON.stringify(patch) });
  tally(bucket, "filled");
  return { id: existing.id, outcome: "filled", filledFields };
}

// ── Org ─────────────────────────────────────────────────────────────────────
export interface TargetOrg {
  id: string;
  slug: string;
  /** The org's root folder (hoa_organizations.folder). */
  folder: string | null;
}

/** The target org, checked against both the slug and the id this migration expects. */
export async function getOrg(): Promise<TargetOrg> {
  const org = await findOne("hoa_organizations", { slug: { _eq: ORG_SLUG } }, "id,slug,folder");
  if (!org) throw new Error(`Target org "${ORG_SLUG}" not found.`);
  if (org.id !== ORG_ID) throw new Error(`Target org "${ORG_SLUG}" is ${org.id}, expected ${ORG_ID}. Stopping.`);
  return { id: org.id, slug: org.slug, folder: typeof org.folder === "string" ? org.folder : (org.folder?.id ?? null) };
}

/** Member status counts for the org, e.g. { active: 5, archived: 27, inactive: 56 }. */
export async function memberStatusCounts(orgId = ORG_ID): Promise<Record<string, number>> {
  const res = await tgt(
    `/items/hoa_members?filter=${encodeURIComponent(JSON.stringify({ organization: { _eq: orgId } }))}&aggregate[count]=id&groupBy[]=status`
  );
  const out: Record<string, number> = {};
  for (const r of res?.data ?? []) out[r.status ?? "null"] = Number(r.count?.id ?? r.count ?? 0);
  return out;
}

// ── Id maps (read-only) ─────────────────────────────────────────────────────
/** legacy unit id → target unit id, matched on unit number. Writes nothing. */
export async function loadUnitMap(orgId = ORG_ID): Promise<Map<number, string>> {
  const [srcUnits, tgtUnits] = [await readSource("units", "id,number"), await readTarget("hoa_units", { organization: { _eq: orgId } }, "id,unit_number")];
  const byNumber = new Map<string, string>();
  for (const u of tgtUnits) if (u.unit_number) byNumber.set(String(u.unit_number).trim(), u.id);
  const map = new Map<number, string>();
  for (const u of srcUnits) {
    const id = byNumber.get(String(clean(u.number) ?? ""));
    if (id) map.set(u.id, id);
  }
  return map;
}

/**
 * Index target members for matching a legacy person: email (lower case) first,
 * else first + last name (normName). Pass the member rows already read.
 */
export function memberIndex(members: Array<Record<string, any>>) {
  // A household may share one address (legacy 1033 has such a pair), so the
  // person whose name matches among those is preferred to the first by email.
  const byEmail = new Map<string, Record<string, any>>();
  const byName = new Map<string, Record<string, any>>();
  for (const m of members) {
    if (m.email) byEmail.set(String(m.email).trim().toLowerCase(), m);
    const n = normName(m.first_name, m.last_name);
    if (n && !byName.has(n)) byName.set(n, m);
  }
  return {
    /** The target member for a legacy person row ({ email, first_name, last_name }), or null. */
    find(p: { email?: string | null; first_name?: string | null; last_name?: string | null }) {
      const email = clean(p.email)?.toLowerCase();
      const n = normName(clean(p.first_name), clean(p.last_name));
      const named = n ? (byName.get(n) ?? null) : null;
      if (!email) return named;
      const mailed = byEmail.get(email) ?? null;
      if (mailed && normName(mailed.first_name, mailed.last_name) === n) return mailed;
      // Named alike but with no address of their own: the other half of a shared one.
      if (named && !clean(named.email)) return named;
      return mailed;
    },
  };
}

/** legacy person id → target member id, matched by email, else name. Writes nothing. */
export async function loadMemberMap(orgId = ORG_ID): Promise<Map<number, string>> {
  const people = await readSource("people", "id,email,first_name,last_name");
  const idx = memberIndex(await readTarget("hoa_members", { organization: { _eq: orgId } }, "id,email,first_name,last_name"));
  const map = new Map<number, string>();
  for (const p of people) {
    const m = idx.find(p);
    if (m) map.set(p.id, m.id);
  }
  return map;
}

// ── Files ───────────────────────────────────────────────────────────────────
/**
 * The id of a folder inside the org's library, by its path of names under the
 * org root, e.g. orgFolder(org, "Images") or orgFolder(org, "Records", "Leases").
 * Names are the app's STORAGE_TREE names (core/server/utils/org-storage.ts):
 * Documents, Meetings/Agendas, Meetings/Minutes, Images, Uploads/…, Branding,
 * Records/{Expense receipts, Leases, Presentations, Decisions, Ideas, Spaces, Pages, Meetings}.
 * A missing folder on the path is created (a folder row, not schema); on --dry
 * a stand-in id is returned instead.
 */
export async function orgFolder(org: TargetOrg, ...path: string[]): Promise<string> {
  if (!org.folder) throw new Error(`Org ${org.slug} has no root folder; open its library in the app once to scaffold it.`);
  let parent = org.folder;
  for (const name of path) {
    const found = (
      await tgt(`/folders?filter=${encodeURIComponent(JSON.stringify({ parent: { _eq: parent }, name: { _eq: name } }))}&fields=id&limit=1`)
    )?.data?.[0];
    if (found) {
      parent = found.id;
      continue;
    }
    if (DRY) return dryUuid("directus_folders", [parent, name]);
    parent = (await tgt(`/folders`, { method: "POST", body: JSON.stringify({ name, parent }) }))?.data?.id;
    console.log(`   created folder ${path.join(" › ")} (${parent})`);
  }
  return parent;
}

async function targetFileExists(id: string): Promise<boolean> {
  try {
    await tgt(`/files/${id}?fields=id`);
    return true;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return false;
    throw e;
  }
}

/**
 * Copy one legacy file into the target, keeping its UUID as the target file id
 * (rule 3), so "already copied" is one GET /files/<id>. Downloads /assets/<id>
 * from the legacy instance with the server token and uploads it into
 * `targetFolderId` with the legacy title, filename and type. The description
 * is left empty, as the app's own uploads leave it.
 *
 * Returns the file id (the same as `legacyFileId`) when the file is on the
 * target or would be on --dry; null when the legacy file is missing.
 * Tallies under `bucket`: created (copied), skipped (already there or missing).
 */
export async function copyFile(legacyFileId: string, targetFolderId: string, bucket = "files"): Promise<string | null> {
  if (await targetFileExists(legacyFileId)) {
    tally(bucket, "skipped");
    return legacyFileId;
  }
  let meta: any;
  try {
    meta = (await src(`/files/${legacyFileId}?fields=id,title,filename_download,type,description`))?.data;
  } catch (e) {
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
      console.warn(`   ⚠ legacy file ${legacyFileId} not found; skipped`);
      tally(bucket, "skipped");
      return null;
    }
    throw e;
  }
  if (DRY) {
    tally(bucket, "created");
    return legacyFileId;
  }
  const res = await fetch(`${SOURCE_URL}/assets/${legacyFileId}`, { headers: { Authorization: `Bearer ${SOURCE_TOKEN}` } });
  if (!res.ok) throw new HttpError(res.status, `/assets/${legacyFileId}`, await res.text());
  const blob = new Blob([await res.arrayBuffer()], { type: meta.type || res.headers.get("content-type") || "application/octet-stream" });

  // Directus reads the fields that come before the file part as the row payload.
  const form = new FormData();
  form.append("id", legacyFileId);
  form.append("folder", targetFolderId);
  if (meta.title) form.append("title", meta.title);
  form.append("filename_download", meta.filename_download || legacyFileId);
  form.append("file", blob, meta.filename_download || legacyFileId);
  const created = await tgt(`/files`, { method: "POST", body: form });
  const id = created?.data?.id;
  if (id !== legacyFileId) throw new Error(`Uploaded ${legacyFileId} but the target gave it id ${id}; the legacy id was not kept.`);
  tally(bucket, "created");
  return id;
}
