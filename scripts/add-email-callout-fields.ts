/**
 * The "We are here for you" callout at the foot of the board's agenda and
 * minutes emails (approved by Peter 2026-12-15).
 *
 * Adds TWO optional fields to block_settings, the collection that already holds
 * the org's email branding:
 * - email_callout:       json { off, heading, message }; null is the default
 *                        callout. Read through core/shared/email/callout.ts.
 * - email_callout_image: its photo (M2O file); null uses the public page's photo.
 *
 * Adds the fields and the one file relation only: no permission (block_settings
 * read permissions are `fields: *`), and no PATCH of anything that exists.
 * Idempotent. Run: pnpm add:email-callout --dry-run, read it, then without the flag.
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

async function exists(endpoint: string): Promise<boolean> {
  try {
    return !!(await directusFetch(endpoint));
  } catch {
    return false;
  }
}

async function create(label: string, at: string, endpoint: string, body: Record<string, unknown>): Promise<void> {
  if (await exists(at)) return console.log(`   ⏭️  ${label} already exists, skipping...`);
  if (DRY) return console.log(`   would create ${label}`);
  await directusFetch(endpoint, { method: "POST", body: JSON.stringify(body) });
  console.log(`   ✅ Created ${label}`);
}

async function main(): Promise<void> {
  console.log(`\n💬 Email callout${DRY ? " (dry run — nothing is written)" : ""}`);
  console.log(`📡 ${DIRECTUS_URL}\n`);

  await create(`${COLLECTION}.email_callout (json, nullable)`, `/fields/${COLLECTION}/email_callout`, `/fields/${COLLECTION}`, {
    field: "email_callout",
    type: "json",
    meta: {
      interface: "input-code",
      special: ["cast-json"],
      width: "full",
      note: "The callout at the foot of agenda and minutes emails: off, heading, message. Empty shows the default. Edited on the app's Branding page.",
      options: { language: "json" },
    },
    schema: { is_nullable: true },
  });
  await create(`${COLLECTION}.email_callout_image (file, nullable)`, `/fields/${COLLECTION}/email_callout_image`, `/fields/${COLLECTION}`, {
    field: "email_callout_image",
    type: "uuid",
    meta: {
      interface: "file-image",
      special: ["file"],
      width: "full",
      note: "The photo behind the email callout. Empty uses the public page's photo.",
    },
    schema: { is_nullable: true },
  });
  await create(`relation ${COLLECTION}.email_callout_image → directus_files`, `/relations/${COLLECTION}/email_callout_image`, "/relations", {
    collection: COLLECTION,
    field: "email_callout_image",
    related_collection: "directus_files",
    schema: { on_delete: "SET NULL" },
  });
  console.log("📌 Next: run `pnpm snapshot:layout`.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e.message);
  process.exit(1);
});
