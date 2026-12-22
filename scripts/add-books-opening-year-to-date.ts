/**
 * M.1: the one schema change for a mid-year opening (docs/plan-fund-ledger.md call 40,
 * docs/notes/fund-ledger-m1-schema.md). Adds ONE field, `books_openings.year_to_date` (json, nullable).
 * Nothing else: no collection, no permission row, no existing field or row is read or written.
 *
 * Run with: pnpm tsx scripts/add-books-opening-year-to-date.ts            (dry run: GETs the field only)
 *           pnpm tsx scripts/add-books-opening-year-to-date.ts --apply    (writes; only on Peter's own yes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN. After the apply: pnpm generate:types, pnpm snapshot:layout.
 * Idempotent: if the field exists with type json it does nothing; with another type it stops.
 */
const URL_ = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
if (!URL_ || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function api(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<{ status: number; data: any }> {
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text).data : null };
}

const FIELD = {
  field: "year_to_date",
  type: "json",
  schema: { is_nullable: true },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    width: "full",
    note: "Mid-year start (L28): [{ fund: fundId | null, kind: income | expense | waived, category, cents }], what the old books took in and spent from the first day of the fiscal year to the start date. Server token only.",
  },
};

const main = async () => {
  console.log(`🚀 add books_openings.year_to_date${APPLY ? "" : " (dry run: nothing is written)"}`);
  const have = await api("/fields/books_openings/year_to_date");
  if (have.status === 200) {
    if (have.data?.type !== "json") throw new Error(`books_openings.year_to_date exists with type ${have.data?.type}; stopping.`);
    console.log("✓ already there; nothing to do.");
    return;
  }
  if (have.status !== 403 && have.status !== 404) throw new Error(`Unexpected HTTP ${have.status} reading the field.`);
  console.log("+ books_openings.year_to_date (json, nullable)");
  if (APPLY) await api("/fields/books_openings", "POST", FIELD);
  console.log(`✅ ${APPLY ? "1 change made" : "1 change would be made"}.`);
};
main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
