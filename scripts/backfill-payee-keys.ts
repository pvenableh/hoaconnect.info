/**
 * The bank learner's backfill (docs/plan-bank-learner.md 5.1, spec §2-§3):
 * stamp `payee_key` on bank rows written before the learner, and build
 * `payee_memory` from the answers people already gave (confirmed lines, a
 * recorded or linked expense, "ignored"). Counts only: no payee, owner name
 * or amount is printed.
 *
 *   pnpm backfill:payee-keys                      the dry run, and the default: every org EXCEPT 1033 Lenox
 *   pnpm backfill:payee-keys --org <slug>         one community (the only way 1033 Lenox is included)
 *   pnpm backfill:payee-keys --apply [--org <slug>]   writes
 *
 * Memory is built with the same `learn` the live hooks use, row by row, and
 * each row records what it taught (`learned`), so a second real run changes
 * nothing. Rows are written first, memory second (as `learnFromRows`): a
 * failure between them undercounts, never double-counts. Reads page and
 * writes batch, because Directus serializes item reads.
 *
 * Needs DIRECTUS_URL and DIRECTUS_STATIC_TOKEN (run through dotenv by pnpm).
 */
import { planBackfill, type BackfillLine, type BackfillRow, type MemoryRecord } from "../core/shared/bank/payee-backfill";
import { emptyMemory, type Direction } from "../core/shared/bank/payee-memory";

const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const orgAt = args.indexOf("--org");
const ONLY = orgAt === -1 ? undefined : args[orgAt + 1];
/** Real members; only ever included when named. */
const NEVER_BY_DEFAULT = "1033-lenox";

if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
if (orgAt !== -1 && (!ONLY || ONLY.startsWith("--"))) {
  console.error("❌ --org needs a slug");
  process.exit(1);
}

/** Directus busy or restarting: worth another try. Row and memory updates set values, so a repeat is harmless; a repeated memory create is refused by the unique key, never counted twice. */
const BUSY = new Set([429, 502, 503, 504]);
const TRIES = 4;

async function call(path: string, init: RequestInit = {}): Promise<any> {
  let res: Response | null;
  for (let attempt = 1; ; attempt++) {
    res = await fetch(`${URL_}${path}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" } }).catch(() => null);
    if ((res && !BUSY.has(res.status)) || attempt >= TRIES) break;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
  }
  if (!res) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]}: no answer`);
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as { data?: any }).data : null;
}

async function readAll(collection: string, fields: string[], filter: unknown): Promise<any[]> {
  const out: any[] = [];
  const size = 1000;
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ fields: fields.join(","), filter: JSON.stringify(filter), limit: String(size), page: String(page), sort: "id" });
    const rows = ((await call(`/items/${collection}?${q}`)) ?? []) as any[];
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

const chunks = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

async function main() {
  console.log(`\nBackfill payee keys${APPLY ? " — APPLYING" : " — DRY RUN (reads only)"}${ONLY ? ` — org ${ONLY}` : ` — every org except ${NEVER_BY_DEFAULT}`}\n`);
  const all = (await call("/items/hoa_organizations?fields=id,slug&limit=-1")) as { id: string; slug: string }[];
  const orgs = ONLY ? all.filter((o) => o.slug === ONLY) : all.filter((o) => o.slug !== NEVER_BY_DEFAULT);
  if (ONLY && !orgs.length) {
    console.error("❌ No such org slug");
    process.exit(1);
  }

  const total = { rows: 0, keyed: 0, taught: 0, keys: 0, memoryNew: 0, memoryUpdated: 0, covered: 0, strong: 0, noKey: 0, pending: 0 };
  let n = 0;
  for (const org of orgs) {
    n++;
    const orgFilter = { organization: { _eq: org.id } };
    const rawRows = await readAll("bank_transactions", ["id", "amount", "name", "merchant", "payee_key", "learned", "pending", "removed_at", "match_kind", "expense"], orgFilter);
    if (!rawRows.length) continue;
    const [rawLines, expenses, memoryRows] = await Promise.all([
      readAll("bank_row_lines", ["row", "position", "kind", "category", "vendor", "fund", "confirmed_by"], { ...orgFilter, confirmed_by: { _nnull: true } }),
      readAll("payment_expenses", ["id", "category", "vendor_ref"], orgFilter),
      readAll("payee_memory", ["id", "key", "payee_key", "direction", "label", "answers", "total", "last_tagged_at", "last_corrected_at", "assistant"], orgFilter),
    ]);

    const expenseById = new Map(expenses.map((e) => [String(e.id), { category: e.category ?? null, vendor: idOf(e.vendor_ref) }]));
    const rows: BackfillRow[] = rawRows.map((r) => ({
      ...r,
      expense: r.match_kind === "expense" && r.expense ? (expenseById.get(String(idOf(r.expense))) ?? null) : null,
    }));
    const lines = new Map<string, BackfillLine[]>();
    for (const l of rawLines.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))) {
      const k = String(idOf(l.row));
      lines.set(k, [...(lines.get(k) ?? []), { kind: l.kind, category: l.category ?? null, vendorId: idOf(l.vendor), fundId: idOf(l.fund) }]);
    }
    const stored = new Map<string, MemoryRecord>(
      memoryRows.map((m) => [
        String(m.key),
        {
          id: String(m.id),
          label: m.label ?? null,
          direction: m.direction as Direction,
          payeeKey: String(m.payee_key),
          memory: { ...emptyMemory(), answers: Array.isArray(m.answers) ? m.answers : [], total: Number(m.total ?? 0), last_tagged_at: m.last_tagged_at ?? null, last_corrected_at: m.last_corrected_at ?? null, assistant: m.assistant ?? null },
        },
      ]),
    );

    const plan = planBackfill({ orgId: org.id, rows, lines, stored, at: new Date().toISOString() });
    const c = plan.counts;
    console.log(
      `org ${n}/${orgs.length}: ${c.rows} rows · keyed ${c.keyed} (already ${c.alreadyKeyed}, no key ${c.noKey}, pending ${c.pending}) · taught ${c.taught} · ` +
        `keys ${c.keys} · memory +${c.memoryNew} ~${c.memoryUpdated} · waiting rows now covered ${c.coveredRows} (strong ${c.coveredStrong})`,
    );
    total.rows += c.rows; total.keyed += c.keyed; total.taught += c.taught; total.keys += c.keys;
    total.memoryNew += c.memoryNew; total.memoryUpdated += c.memoryUpdated; total.covered += c.coveredRows; total.strong += c.coveredStrong;
    total.noKey += c.noKey; total.pending += c.pending;

    if (!APPLY) continue;
    // Rows first, then memory: a failure between them undercounts; the other order would count a replay twice.
    for (const part of chunks(plan.rowWrites, 100)) await call("/items/bank_transactions", { method: "PATCH", body: JSON.stringify(part) });
    for (const part of chunks(plan.memoryUpdates, 100)) await call("/items/payee_memory", { method: "PATCH", body: JSON.stringify(part) });
    for (const part of chunks(plan.memoryCreates, 100)) await call("/items/payee_memory", { method: "POST", body: JSON.stringify(part) });
  }

  console.log(
    `\n${APPLY ? "Written" : "Would write"} — ${orgs.length} orgs, ${total.rows} rows: keyed ${total.keyed}, no key ${total.noKey}, pending ${total.pending}; ` +
      `${total.keys} payee keys found; ${total.taught} rows teach memory (+${total.memoryNew} new, ${total.memoryUpdated} updated records); ` +
      `${total.covered} waiting rows a suggestion would now cover (${total.strong} strong).`,
  );
  if (!APPLY) console.log("Dry run: nothing written. Add --apply for the real run.");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : "failed");
  process.exit(1);
});
