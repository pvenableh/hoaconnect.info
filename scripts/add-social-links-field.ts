/**
 * A community's social media pages (approved by Peter 2026-12-15).
 *
 * Adds ONE optional json field to block_settings, the collection that already
 * holds the org's email branding:
 * - social_links: { facebook, instagram, x, linkedin, youtube }, each a web
 *   address. Read and written through core/shared/email/social-links.ts, which
 *   drops anything that is not that site's own https address. Shown as icons at
 *   the foot of the board's agenda and minutes emails.
 *
 * Adds the field only: no relation, no permission (block_settings read
 * permissions are `fields: *`), and no PATCH of any existing field.
 * Idempotent. Run: pnpm add:social-links --dry-run, read it, then without the flag.
 * Then: pnpm snapshot:layout
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const COLLECTION = "block_settings";
const FIELD = "social_links";

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${options.method || "GET"} ${endpoint}): ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function main(): Promise<void> {
  console.log(`\n🔗 Social links${DRY ? " (dry run — nothing is written)" : ""}`);
  console.log(`📡 ${DIRECTUS_URL}\n`);

  let exists = false;
  try {
    await directusFetch(`/fields/${COLLECTION}/${FIELD}`);
    exists = true;
  } catch {
    /* not there yet */
  }
  if (exists) {
    console.log(`   ⏭️  ${COLLECTION}.${FIELD} already exists, skipping...`);
    return;
  }
  if (DRY) {
    console.log(`   would create ${COLLECTION}.${FIELD} (json, nullable)`);
    return;
  }
  await directusFetch(`/fields/${COLLECTION}`, {
    method: "POST",
    body: JSON.stringify({
      field: FIELD,
      type: "json",
      meta: {
        interface: "input-code",
        special: ["cast-json"],
        width: "full",
        note: "The community's pages: facebook, instagram, x, linkedin, youtube, each an https address. Edited on the app's Branding page.",
        options: { language: "json" },
      },
      schema: { is_nullable: true },
    }),
  });
  console.log(`   ✅ Created ${COLLECTION}.${FIELD}`);
  console.log("📌 Next: run `pnpm snapshot:layout`.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e.message);
  process.exit(1);
});
