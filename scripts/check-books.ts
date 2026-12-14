/**
 * The books check (docs/spec-payments-exact.md §9, package 1.8). Read-only.
 *
 *   pnpm check:books                  # every community
 *   pnpm check:books --org <slug>     # one community (slug or id)
 *   pnpm check:books --org demo --json
 *
 * Runs `checkBooks` (core/shared/money/books-check.ts) on each community's
 * rows and prints each rule green or the rows that break it. Exits 1 when any
 * rule fails, 2 when it cannot read. Needs DIRECTUS_URL and
 * DIRECTUS_STATIC_TOKEN; reads the fee and mode fields.
 */
import { createDirectus, readItems, rest, staticToken } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { booksReadSpecs, booksRowsFrom, checkBooks, type BooksCheck } from "../core/shared/money/books-check";
import { modeOfOrg } from "../core/shared/billing/stripe-mode";

const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(2);
}
const args = process.argv.slice(2);
const ONLY = (() => {
  const i = args.indexOf("--org");
  return i >= 0 ? args[i + 1] : undefined;
})();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_OUT = args.includes("--json");
// As core/server/utils/stripe.ts isStripeLiveMode.
const PLATFORM_LIVE = (() => {
  const mode = (process.env.STRIPE_MODE || "").toLowerCase();
  if (mode === "test") return false;
  if (mode === "live") return true;
  return process.env.NODE_ENV === "production";
})();

const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const read = async (spec: { collection: string; fields: string[]; filter: Record<string, unknown>; limit: number }) =>
  ((await directus.request(readItems(spec.collection as never, { fields: spec.fields, filter: spec.filter, limit: spec.limit } as never))) ?? []) as any[];

const OPTIONAL = new Set(["payLinks", "pastYears", "pastRows", "pastLines", "pastImports", "setupImports", "invitations", "payoutAccounts", "routeRuns", "plans"]);

async function checkOrg(orgId: string): Promise<{ org: any; result: BooksCheck }> {
  const specs = booksReadSpecs(orgId);
  // One at a time: Directus reads queue anyway, and this is a script.
  const got: Record<string, any[]> = {};
  for (const [key, spec] of Object.entries(specs)) {
    // Before the pay-link or past-books schema apply the collection is missing: rule 21 or 23 is not checked.
    got[key] = OPTIONAL.has(key) ? await read(spec).catch(() => undefined as never) : await read(spec);
  }
  const org = got.org?.[0];
  const rows = booksRowsFrom(got);
  return { org, result: checkBooks(rows, { mode: modeOfOrg(org, PLATFORM_LIVE) }) };
}

async function main() {
  const orgs = (await directus.request(
    readItems("hoa_organizations" as never, {
      fields: ["id", "name", "slug"],
      ...(ONLY ? { filter: UUID.test(ONLY) ? { id: { _eq: ONLY } } : { slug: { _eq: ONLY } } } : {}),
      sort: ["slug"],
      limit: -1,
    } as never),
  )) as Array<{ id: string; name: string; slug: string }>;
  if (!orgs.length) {
    console.error(ONLY ? `No community "${ONLY}".` : "No communities.");
    process.exit(2);
  }

  let failed = 0;
  const out: unknown[] = [];
  for (const o of orgs) {
    const { result } = await checkOrg(o.id);
    if (!result.ok) failed++;
    if (JSON_OUT) {
      out.push({ slug: o.slug, ...result });
      continue;
    }
    console.log(`\n${result.ok ? "✅" : "❌"} ${o.name} (${o.slug})`);
    for (const r of result.rules) {
      console.log(`  ${r.ok ? "✓" : "✗"} ${r.rule}. ${r.title} — ${r.checked} checked${r.ok ? "" : `, ${r.failures.length} failing`}`);
      for (const f of r.failures.slice(0, 20)) {
        console.log(`      · ${f.message}`);
        console.log(`        ${f.rows.map((x) => `${x.collection}/${x.id}`).join(", ")}`);
      }
      if (r.failures.length > 20) console.log(`      … ${r.failures.length - 20} more`);
    }
  }
  if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
  else console.log(`\n${orgs.length - failed} of ${orgs.length} communities balance.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err?.errors?.[0]?.message ?? err);
  process.exit(2);
});
