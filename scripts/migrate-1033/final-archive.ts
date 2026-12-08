/**
 * Package M2a of docs/plan-1033-final-migration.md: a complete, checksummed
 * archive of the legacy 1033 Directus, taken before it is shut down.
 * Legacy receives GETs only; everything is written outside the repo.
 *
 *   pnpm exec dotenv -- tsx scripts/migrate-1033/final-archive.ts            # archive (resumable)
 *   pnpm exec dotenv -- tsx scripts/migrate-1033/final-archive.ts --verify   # re-count live, re-hash disk
 *   … --dir <path>   use this archive directory instead of today's (--verify: the newest)
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { HttpError, SOURCE_URL, src } from "../lib/migrate-1033";

const VERIFY = process.argv.includes("--verify");
const ROOT = join(homedir(), "Sites", "1033");
const TOKEN = process.env["1033_DIRECTUS_SERVER_TOKEN"] || process.env.SOURCE_1033_TOKEN;
const HISTORY_LIMIT = 200 * 1024 * 1024;
const SECRET_KEYS = new Set(["password", "token", "tfa_secret", "auth_data", "external_identifier"]);
const SCHEMA_ENDPOINTS = ["collections", "fields", "relations", "roles", "policies", "permissions", "folders", "flows", "operations", "presets", "settings"];

interface FileEntry {
  id: string;
  name: string;
  path: string;
  size: number;
  sha256: string;
}
interface Manifest {
  legacyUrl: string;
  startedAt: string;
  finishedAt?: string;
  seconds?: number;
  collections: Record<string, number>;
  system: Record<string, number>;
  history: Record<string, { count: number; archived: boolean }>;
  json: Record<string, string>;
  files: FileEntry[];
}

const today = () => new Date().toLocaleDateString("en-CA");

function archiveDir(): string {
  const i = process.argv.indexOf("--dir");
  if (i > -1) return process.argv[i + 1]!;
  if (VERIFY) {
    const latest = readdirSync(ROOT).filter((n) => /^archive-\d{4}-\d{2}-\d{2}$/.test(n)).sort().pop();
    if (latest) return join(ROOT, latest);
  }
  return join(ROOT, `archive-${today()}`);
}
const DIR = archiveDir();

async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      // 4xx (other than rate limiting) will not get better by asking again.
      if (attempt >= tries || (e instanceof HttpError && e.status < 500 && e.status !== 429)) throw e;
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}
const get = (endpoint: string) => retry(() => src(endpoint));

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

function writeJson(manifest: Manifest, rel: string, data: unknown): void {
  const text = JSON.stringify(data, null, 2);
  writeFileSync(join(DIR, rel), text);
  manifest.json[rel] = createHash("sha256").update(text).digest("hex");
}

export function scrub(value: any): any {
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([k]) => !SECRET_KEYS.has(k)).map(([k, v]) => [k, scrub(v)]));
}

// ── Live reads ──────────────────────────────────────────────────────────────
interface Collection {
  name: string;
  singleton: boolean;
}

/** Every non-system collection that has a table (folder-only entries have no rows). */
async function liveCollections(): Promise<Collection[]> {
  const all = (await get("/collections?limit=-1")).data as any[];
  return all
    .filter((c) => !c.collection.startsWith("directus_") && c.schema)
    .map((c) => ({ name: c.collection, singleton: !!c.meta?.singleton }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function liveCount(c: Collection): Promise<number> {
  if (c.singleton) return 1;
  const res = await get(`/items/${encodeURIComponent(c.name)}?aggregate[count]=*`);
  return Number(res.data[0].count);
}

/** Every row behind a list endpoint, paging if the server caps `limit=-1`. */
async function readAll(endpoint: string): Promise<any[]> {
  const first = await get(`${endpoint}?limit=-1&meta=total_count`);
  const total = Number(first.meta?.total_count ?? first.data.length);
  if (first.data.length >= total) return first.data;
  const out: any[] = [];
  const size = first.data.length || 100;
  for (let offset = 0; offset < total; offset += size) out.push(...(await get(`${endpoint}?limit=${size}&offset=${offset}`)).data);
  return out;
}

/** Activity or revisions, or only the count once they pass the size budget. */
async function readHistory(endpoint: string, budget: number): Promise<{ count: number; bytes: number; rows: any[] | null }> {
  const count = Number((await get(`${endpoint}?aggregate[count]=*`)).data[0].count);
  const rows: any[] = [];
  let bytes = 0;
  for (let offset = 0; offset < count; offset += 500) {
    const page = (await get(`${endpoint}?limit=500&offset=${offset}&sort=id`)).data as any[];
    bytes += Buffer.byteLength(JSON.stringify(page, null, 2));
    if (bytes > budget) return { count, bytes: 0, rows: null };
    rows.push(...page);
  }
  return { count, bytes, rows };
}

// ── Files ───────────────────────────────────────────────────────────────────
function filePath(f: any): string {
  const ext = extname(f.filename_download || f.filename_disk || "").toLowerCase().replace(/[^.a-z0-9]/g, "");
  return `files/${f.id}${ext}`;
}

async function download(id: string, dest: string): Promise<void> {
  await retry(async () => {
    const res = await fetch(`${SOURCE_URL}/assets/${id}?download`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!res.ok || !res.body) throw new HttpError(res.status, `/assets/${id}`, await res.text());
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(`${dest}.part`));
    renameSync(`${dest}.part`, dest);
  });
}

// ── Archive ─────────────────────────────────────────────────────────────────
async function archive(): Promise<void> {
  const started = Date.now();
  for (const sub of ["schema", "items", "system", "files"]) mkdirSync(join(DIR, sub), { recursive: true, mode: 0o700 });
  const manifestPath = join(DIR, "manifest.json");
  const previous: Manifest | null = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const known = new Map((previous?.files ?? []).map((f) => [f.id, f]));
  const manifest: Manifest = { legacyUrl: SOURCE_URL!, startedAt: new Date(started).toISOString(), collections: {}, system: {}, history: {}, json: {}, files: [] };
  const problems: string[] = [];
  // Until the run ends, keep the earlier hashes so an interrupted run can resume.
  const save = () => {
    const merged = new Map(known);
    for (const f of manifest.files) merged.set(f.id, f);
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, files: manifest.finishedAt ? manifest.files : [...merged.values()] }, null, 2));
  };

  console.log(`Archiving to ${DIR}`);
  writeJson(manifest, "schema/snapshot.json", (await get("/schema/snapshot")).data);
  for (const name of SCHEMA_ENDPOINTS) {
    // These four answer in one piece and reject `meta`.
    const data = ["settings", "collections", "fields", "relations"].includes(name) ? (await get(`/${name}?limit=-1`)).data : await readAll(`/${name}`);
    // Roles and policies list users as ids; scrub anything nested anyway.
    writeJson(manifest, `schema/${name}.json`, name === "roles" || name === "policies" ? scrub(data) : data);
  }

  const collections = await liveCollections();
  for (const c of collections) {
    const path = `/items/${encodeURIComponent(c.name)}`;
    const data = c.singleton ? (await get(path)).data : await readAll(path);
    writeJson(manifest, `items/${c.name}.json`, data);
    manifest.collections[c.name] = c.singleton ? 1 : data.length;
  }
  console.log(`${collections.length} collections, ${Object.values(manifest.collections).reduce((a, b) => a + b, 0)} rows`);

  const users = scrub(await readAll("/users"));
  writeJson(manifest, "system/users.json", users);
  manifest.system.users = users.length;
  const files = await readAll("/files");
  writeJson(manifest, "system/files.json", files);
  manifest.system.files = files.length;

  let budget = HISTORY_LIMIT;
  for (const name of ["activity", "revisions"]) {
    const { count, bytes, rows } = await readHistory(`/${name}`, budget);
    budget -= bytes;
    manifest.history[name] = { count, archived: !!rows };
    if (rows) writeJson(manifest, `system/${name}.json`, scrub(rows));
    console.log(`${name}: ${count} ${rows ? "archived" : "counted only (over 200 MB)"}`);
  }
  save();

  let fetched = 0;
  for (const [i, f] of files.entries()) {
    const rel = filePath(f);
    const dest = join(DIR, rel);
    const expected = Number(f.filesize);
    try {
      const old = known.get(f.id);
      let hash = "";
      if (old && existsSync(dest) && statSync(dest).size === old.size && old.size === expected) hash = await sha256(dest);
      if (!hash || hash !== old!.sha256) {
        await download(f.id, dest);
        fetched++;
        hash = await sha256(dest);
      }
      const size = statSync(dest).size;
      if (size !== expected) problems.push(`file ${f.id}: ${size} bytes on disk, ${expected} recorded in legacy`);
      manifest.files.push({ id: f.id, name: f.filename_download, path: rel, size, sha256: hash });
    } catch (e) {
      problems.push(`file ${f.id}: ${e instanceof HttpError ? `HTTP ${e.status}` : (e as Error).message}`);
    }
    if ((i + 1) % 25 === 0) {
      save();
      console.log(`files ${i + 1}/${files.length}`);
    }
  }

  manifest.finishedAt = new Date().toISOString();
  manifest.seconds = Math.round((Date.now() - started) / 1000);
  save();
  const bytes = manifest.files.reduce((a, f) => a + f.size, 0);
  console.log(`${manifest.files.length}/${files.length} files, ${bytes} bytes, ${fetched} downloaded, ${manifest.seconds}s`);
  report(problems, "Archive");
}

// ── Verify ──────────────────────────────────────────────────────────────────
async function verify(): Promise<void> {
  const manifest: Manifest = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8"));
  const problems: string[] = [];
  if (!manifest.finishedAt) problems.push("the archive run did not finish");

  const collections = await liveCollections();
  for (const c of collections) {
    const live = await liveCount(c);
    const archived = manifest.collections[c.name];
    if (archived !== live) problems.push(`${c.name}: manifest ${archived ?? "missing"}, live ${live}`);
    const rel = `items/${c.name}.json`;
    if (!c.singleton && existsSync(join(DIR, rel))) {
      const rows = JSON.parse(readFileSync(join(DIR, rel), "utf8")).length;
      if (rows !== live) problems.push(`${c.name}: ${rows} rows on disk, live ${live}`);
    }
  }
  for (const name of Object.keys(manifest.collections)) if (!collections.some((c) => c.name === name)) problems.push(`${name}: no longer live`);

  for (const [rel, hash] of Object.entries(manifest.json)) {
    if (!existsSync(join(DIR, rel)) || (await sha256(join(DIR, rel))) !== hash) problems.push(`${rel}: missing or changed`);
  }

  const users = (await readAll("/users")).length;
  if (users !== manifest.system.users) problems.push(`users: manifest ${manifest.system.users}, live ${users}`);

  const live = await readAll("/files");
  if (live.length !== manifest.system.files) problems.push(`files: manifest ${manifest.system.files}, live ${live.length}`);
  const byId = new Map(manifest.files.map((f) => [f.id, f]));
  let ok = 0;
  for (const f of live) {
    const entry = byId.get(f.id);
    const path = entry && join(DIR, entry.path);
    if (!entry || !path || !existsSync(path)) problems.push(`file ${f.id}: not in the archive`);
    else if (statSync(path).size !== entry.size || entry.size !== Number(f.filesize)) problems.push(`file ${f.id}: size mismatch`);
    else if ((await sha256(path)) !== entry.sha256) problems.push(`file ${f.id}: hash mismatch`);
    else ok++;
  }

  console.log(`${collections.length} collections re-counted, ${ok}/${live.length} files re-hashed OK`);
  for (const [name, h] of Object.entries(manifest.history)) {
    // The log grows on its own (every login adds a row), so it is reported, not enforced.
    const now = Number((await get(`/${name}?aggregate[count]=*`)).data[0].count);
    console.log(`${name}: ${h.count} at archive time, ${now} live`);
  }
  report(problems, "Verify");
}

function report(problems: string[], what: string): void {
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(problems.length ? `${what} FAILED: ${problems.length} problem(s)` : `${what} passed`);
  if (problems.length) process.exitCode = 1;
}

// Run only as a script, so the test can import `scrub` without touching legacy.
if (process.argv[1]?.endsWith("final-archive.ts")) {
  process.umask(0o077);
  (VERIFY ? verify() : archive()).catch((e) => {
    console.error(e instanceof Error ? e.message.slice(0, 300) : e);
    process.exit(1);
  });
}
