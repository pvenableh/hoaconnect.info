/**
 * Operate first, Session 2 — `hoa_organizations.launched_at`.
 *
 * Spec: docs/spec-setup-progress.md. Plan: docs/plan-operate-first-ux.md §3.1.
 *
 * A community is "setting up" until an admin presses Go live, then "running".
 * This is the one stored fact: null means setting up, a timestamp means running
 * since then. POST /api/org/go-live stamps it once the required setup steps are
 * done. Everything else on the checklist is derived from existing data.
 *
 * Additive & non-destructive: the column is nullable and every existing org stays
 * null (no community is live, so nothing is back-filled; the demo seed stamps its
 * two). The app reads and writes it with the admin client, so no permission
 * change is needed.
 *
 * Run with: pnpm add:launched-at   (add --dry-run to report only)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). Then run
 * `pnpm generate:types`.
 * Idempotent: an existing field is left as it is.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const COLLECTION = "hoa_organizations";
const FIELD = "launched_at";

function directusFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
}

async function main(): Promise<void> {
  console.log(`🚀 add-launched-at${DRY_RUN ? " (dry run — nothing is written)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);

  // Directus answers 403 for a field that doesn't exist. Anything else that isn't
  // a 200 (a bad token is a 401) must stop here, not fall through to a create.
  const existing = await directusFetch(`/fields/${COLLECTION}/${FIELD}`);
  if (existing.ok) {
    console.log(`   ⏭️  ${COLLECTION}.${FIELD} already exists — nothing to do.`);
    return;
  }
  if (existing.status !== 403) {
    throw new Error(`Could not check for the field: HTTP ${existing.status}: ${await existing.text()}`);
  }

  const orgs = await directusFetch(`/items/${COLLECTION}?fields=id,name,slug,is_demo&limit=-1`);
  if (!orgs.ok) throw new Error(`Could not list communities: HTTP ${orgs.status}: ${await orgs.text()}`);
  const rows: any[] = (await orgs.json())?.data ?? [];
  console.log(`   ${rows.length} communities; every one starts as setting up (launched_at null):`);
  for (const r of rows) console.log(`     · ${r.name ?? r.id} (${r.slug})${r.is_demo ? " — demo" : ""}`);

  if (DRY_RUN) {
    console.log(`   🔎 would create ${COLLECTION}.${FIELD} (timestamp, nullable)`);
    return;
  }

  const created = await directusFetch(`/fields/${COLLECTION}`, {
    method: "POST",
    body: JSON.stringify({
      field: FIELD,
      type: "timestamp",
      schema: { is_nullable: true, default_value: null },
      meta: {
        interface: "datetime",
        display: "datetime",
        width: "half",
        readonly: false,
        note: "When an admin pressed Go live. Empty means the community is still setting up. Clear it here to put a community back into setup.",
      },
    }),
  });
  if (!created.ok) throw new Error(`HTTP ${created.status}: ${await created.text()}`);

  console.log(`   ✅ Created field: ${COLLECTION}.${FIELD}`);
  console.log("\n📌 Next: run `pnpm generate:types`.");
}

main().catch((error: any) => {
  console.error("\n❌ Error:", error.message);
  process.exit(1);
});
