/**
 * Import a community's vendors, people, proposals and contracts from a folder
 * (docs/spec-vendor-history.md). The command is scripts/import-vendor-history.ts.
 *
 * What to import is a JSON list beside the files, never in this repository:
 * it holds people's names and numbers. For each vendor:
 *
 *   - One already in the directory (by name) is reused. Only its blank fields
 *     are filled; nothing typed there is replaced.
 *   - A record is added once: its `key` is stored with it.
 *   - `onPayment` files are an invoice or receipt for a bank row: they go on
 *     that payment, where Finances keeps them, board only, and not on the vendor too.
 *   - A payment is named by date, amount and words of its bank text, and must be
 *     exactly one of this community's rows.
 *
 * Everything is read and checked before the first write; a dry run never writes.
 * No email or notice is sent: rows are written straight to Directus.
 */
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";
import { REFERENCE, isAmountPer, isOutcome, isRecordKind } from "../../core/shared/vendors/history";

export type RowRef = [date: string, amount: number, words?: string];
export interface ManifestRecord {
  key: string; kind: string; title: string; outcome?: string; amount?: number; per?: string; dated?: string; starts?: string; ends?: string;
  summary?: string; file?: string; project?: string; payments?: RowRef[];
}
export interface ManifestVendor {
  vendor: string;
  /** Other names it is in the directory under. */
  also?: string[];
  hired?: boolean;
  /** It must be in the directory already; stop if not. */
  existing?: boolean;
  fields?: Record<string, string>;
  people?: Array<{ name: string; role?: string; email?: string; phone?: string; note?: string }>;
  records?: ManifestRecord[];
  onPayment?: Array<{ file: string; kind: "invoice" | "receipt" | "other"; payment: RowRef; name?: string }>;
}
export interface Manifest { organization: string; author: string; vendors: ManifestVendor[] }

export interface ImportApi {
  (path: string, init?: { method?: "GET" | "POST" | "PATCH"; body?: unknown }): Promise<any>;
}
export interface ImportOptions {
  api: ImportApi;
  manifest: Manifest;
  apply: boolean;
  /** The bytes of a file in the folder; throws when it is not there. */
  read: (file: string) => Promise<Uint8Array>;
  log?: (line: string) => void;
}

/** A name without its case, spacing and punctuation. */
const nameKey = (n: unknown) => String(n ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
const FILLABLE = ["company", "name", "email", "phone", "website", "address", "services", "referred_by"];
const TYPES: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
const typeOf = (file: string) => TYPES[file.split(".").pop()!.toLowerCase()];
const day = (v: unknown) => String(v ?? "").slice(0, 10);
const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));
const rowText = (r: any) => `${day(r.date)} · ${String(r.name || "Bank row").slice(0, 200)} · ${Number(r.amount).toFixed(2)}`;

export async function importVendors({ api, manifest, apply, read, log = console.log }: ImportOptions) {
  const org = manifest.organization;
  const counts = { vendors: 0, filled: 0, people: 0, records: 0, files: 0, payments: 0, onPayments: 0 };
  const items = (collection: string, fields: string, filter: Record<string, unknown> = {}): Promise<any[]> =>
    api(`/items/${collection}?limit=-1&fields=${fields}&filter=${encodeURIComponent(JSON.stringify({ organization: { _eq: org }, ...filter }))}`);

  const community = await api(`/items/hoa_organizations/${org}?fields=id,name,folder,storage_used_bytes`);
  const vendors = await items("hoa_vendors", ["id", "status", "category", "category_other", ...FILLABLE].join());
  const people = await items("vendor_contacts", "id,vendor,name");
  const records = await items("vendor_records", "id,import_key");
  const links = await items("vendor_record_payments", "id,record,row");
  const rows = (await items("bank_transactions", "id,date,amount,name,removed_at")).filter((r) => !r.removed_at);
  const docs = await items("transaction_file_rows", "id,row,document.file.filename_download,document.file.filesize");
  const projects = await items("hoa_projects", "id,title");

  // ── Checks, before any write ──────────────────────────────────────────────
  const problems: string[] = [];
  const findRow = ([date, amount, words]: RowRef) => {
    const hits = rows.filter((r) => day(r.date) === date && Math.round(Number(r.amount) * 100) === Math.round(amount * 100) && (!words || String(r.name).toLowerCase().includes(words.toLowerCase())));
    if (hits.length !== 1) problems.push(`${hits.length} bank rows for ${date} ${amount}${words ? ` "${words}"` : ""}, expected 1`);
    return hits[0] ?? null;
  };
  const findVendor = (m: ManifestVendor) => {
    const keys = new Set([m.vendor, ...(m.also ?? [])].map((n) => nameKey(n)));
    const hits = vendors.filter((v) => v.status !== "archived" && [v.company, v.name].some((n) => n && keys.has(nameKey(n))));
    if (hits.length > 1) problems.push(`${m.vendor} matches ${hits.length} vendors`);
    if (m.existing && !hits.length) problems.push(`${m.vendor} is not in the directory`);
    return hits[0] ?? null;
  };
  const bytes = new Map<string, Uint8Array>();
  const need = async (file: string) => {
    if (!typeOf(file)) problems.push(`${file} is not a PDF or a photo`);
    try {
      bytes.set(file, await read(file));
    } catch {
      problems.push(`${file} is not in the folder`);
    }
  };
  const seen = new Set<string>();
  const plan = [];
  for (const m of manifest.vendors) {
    for (const n of [nameKey(m.vendor), ...(m.records ?? []).map((r) => `record:${r.key}`)]) {
      if (seen.has(n)) problems.push(`${n} is in the list twice`);
      seen.add(n);
    }
    for (const r of m.records ?? []) {
      if (!isRecordKind(r.kind) || (r.outcome && !isOutcome(r.outcome)) || (r.per && !isAmountPer(r.per))) problems.push(`${r.key}: check its kind, outcome or how often`);
      if (r.title.length > 160) problems.push(`${r.key}: its title is too long`);
      if (r.project && !projects.some((p) => p.id === r.project)) problems.push(`${r.key}: no such project`);
      if (r.file) await need(r.file);
    }
    for (const f of m.onPayment ?? []) await need(f.file);
    plan.push({
      m,
      found: findVendor(m),
      records: (m.records ?? []).map((r) => ({ r, rows: (r.payments ?? []).map(findRow) })),
      onPayment: (m.onPayment ?? []).map((f) => ({ f, row: findRow(f.payment) })),
    });
  }
  if (problems.length) throw new Error(`Stopped, nothing written:\n  ${problems.join("\n  ")}`);

  // ── Writes ────────────────────────────────────────────────────────────────
  const create = async (collection: string, data: Record<string, unknown>): Promise<string> => {
    if (!apply) return `new:${collection}`;
    const made = await api(`/items/${collection}`, { method: "POST", body: { organization: org, ...data } });
    // Directus stamps the token's own user on a create, so the author is a second write.
    await api(`/items/${collection}/${made.id}`, { method: "PATCH", body: { user_created: manifest.author } });
    return String(made.id);
  };
  const folders = new Map<string, string>();
  const folderFor = async (name: string): Promise<string> => {
    if (folders.has(name)) return folders.get(name)!;
    const child = async (parent: string, n: string) => {
      const [have] = await api(`/folders?limit=1&fields=id&filter=${encodeURIComponent(JSON.stringify({ parent: { _eq: parent }, name: { _eq: n } }))}`);
      return String(have?.id ?? (await api("/folders", { method: "POST", body: { name: n, parent } })).id);
    };
    const id = await child(await child(idOf(community.folder)!, "Records"), name);
    folders.set(name, id);
    return id;
  };
  let used = 0;
  const upload = async (file: string, name: string, mark: string, folder: string): Promise<string> => {
    counts.files += 1;
    const data = bytes.get(file)!;
    used += data.length;
    if (!apply) return "new:file";
    const filename = `${name.replace(/[\\/:*?"<>|]/g, "-")}.${file.split(".").pop()!.toLowerCase()}`;
    const form = new FormData();
    form.append("title", name);
    form.append("description", mark);
    form.append("folder", await folderFor(folder));
    form.append("file", new File([new Uint8Array(data)], filename, { type: typeOf(file)! }), filename);
    const made = await api("/files", { method: "POST", body: form });
    await api(`/files/${made.id}`, { method: "PATCH", body: { uploaded_by: manifest.author } });
    return String(made.id);
  };

  for (const { m, found, records: recs, onPayment } of plan) {
    const notes: string[] = [];
    let vendor: string;
    const { category, category_other, notes: remark, ...rest } = m.fields ?? {};
    if (found) {
      vendor = found.id;
      const fill = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v && FILLABLE.includes(k) && !found[k]));
      // "Other" with no word beside it is a kind nobody chose yet.
      if (category && (!found.category || (found.category === "other" && !found.category_other)) && !(category === "other" && !category_other)) Object.assign(fill, { category, ...(category_other ? { category_other } : {}) });
      if (m.hired && found.status === REFERENCE) Object.assign(fill, { status: "active" });
      if (Object.keys(fill).length) {
        counts.filled += 1;
        notes.push(`fill ${Object.keys(fill).join(", ")}`);
        if (apply) await api(`/items/hoa_vendors/${vendor}`, { method: "PATCH", body: fill });
      }
    } else {
      counts.vendors += 1;
      notes.push(m.hired ? "add, hired" : "add, never hired");
      vendor = await create("hoa_vendors", {
        company: m.vendor, ...rest, category: category ?? "other", category_other: category_other ?? null, notes: remark ?? null,
        status: m.hired ? "active" : REFERENCE, show_to_members: false,
      });
    }
    for (const p of m.people ?? []) {
      if (people.some((x) => idOf(x.vendor) === vendor && nameKey(x.name) === nameKey(p.name))) continue;
      counts.people += 1;
      notes.push(`person ${p.name}`);
      await create("vendor_contacts", { vendor, ...p });
    }
    for (const { r, rows: paid } of recs) {
      const key = r.key;
      let record = records.find((x) => x.import_key === key)?.id as string | undefined;
      if (!record) {
        counts.records += 1;
        notes.push(`${r.kind} "${r.title}"${r.outcome ? ` (${r.outcome})` : ""}`);
        const file = r.file ? await upload(r.file, [r.dated, r.title].filter(Boolean).join(" "), RECORD_FILE_MARKS.vendor, "Vendors") : null;
        record = await create("vendor_records", {
          vendor, kind: r.kind, title: r.title, outcome: r.outcome ?? "unknown", amount: r.amount ?? null, amount_per: r.per ?? "once",
          dated_on: r.dated ?? null, starts_on: r.starts ?? null, ends_on: r.ends ?? null, summary: r.summary ?? null, project: r.project ?? null, file, import_key: key,
        });
      }
      const fresh = paid.filter((row) => !links.some((l) => idOf(l.record) === record && idOf(l.row) === row.id));
      if (fresh.length) notes.push(`  connect ${fresh.length} ${fresh.length === 1 ? "payment" : "payments"} to "${r.title}"`);
      for (const row of fresh) {
        counts.payments += 1;
        await create("vendor_record_payments", { record, row: row.id, row_text: rowText(row) });
      }
    }
    for (const { f, row } of onPayment) {
      const size = bytes.get(f.file)!.length;
      if (docs.some((d) => idOf(d.row) === row.id && Number(d.document?.file?.filesize) === size)) continue;
      counts.onPayments += 1;
      notes.push(`${f.kind} on the payment of ${day(row.date)}, ${row.amount}`);
      const file = await upload(f.file, f.name ?? `${m.vendor} ${f.kind} ${day(row.date)}`, RECORD_FILE_MARKS.transaction, "Expense receipts");
      const document = await create("transaction_files", { file, kind: f.kind, owners_see: false });
      await create("transaction_file_rows", { document, row: row.id, row_text: rowText(row) });
    }
    if (notes.length) log(`${apply ? "✅" : "🔎"} ${m.vendor}${found ? " (in the directory)" : ""}\n     ${notes.join("\n     ")}`);
  }
  if (apply && used) await api(`/items/hoa_organizations/${org}`, { method: "PATCH", body: { storage_used_bytes: (Number(community.storage_used_bytes) || 0) + used } });
  return { counts, used, community: String(community.name) };
}
