/**
 * Adds `books_openings.year_to_date` (json), the stored source of the year to date a mid-year opening carries
 * (docs/plan-fund-ledger.md §7 call 40; package M.1; ledger rule L28, call O4). Only adds one nullable field;
 * no row is read or written; no permission row.
 *
 * Run with: pnpm tsx scripts/add-opening-year-to-date.ts            (dry run: reads only)
 *           pnpm tsx scripts/add-opening-year-to-date.ts --apply    (writes; Peter said yes 2026-12-22)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). After: pnpm generate:types, pnpm snapshot:layout.
 */
const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
const call = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const method = init.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${URL_}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  if ((res.status === 404 || res.status === 403) && method === "GET") return null; // Directus answers 403 for a field that does not exist
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  const t = await res.text();
  return t ? JSON.parse(t).data : null;
};

const body = {
  field: "year_to_date",
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note: "Mid-year start: the year's income and expense to date from the old books, [{ fund, kind: income|expense|waived, category, cents }] (ledger rule L28)." },
};

console.log(`🚀 add-opening-year-to-date${APPLY ? "" : " (dry run)"}\n📡 ${URL_}`);
const coll = await call("/collections/books_openings");
if (!coll) throw new Error("books_openings does not exist");
const have = await call("/fields/books_openings/year_to_date");
if (have) console.log("✓ books_openings.year_to_date already exists: nothing to do.");
else if (!APPLY) console.log("Would add books_openings.year_to_date (json, nullable).");
else {
  await call("/fields/books_openings", { method: "POST", body });
  console.log("✅ Added books_openings.year_to_date.");
}
