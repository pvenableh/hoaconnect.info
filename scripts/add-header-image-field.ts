/**
 * The Header image: the picture in the centre of the app's top bar
 * (approved by Peter 2027-01-02).
 *
 * Adds ONE optional field to block_settings, where the logo and icon are:
 * - header_image: M2O file; null keeps the square icon, then the logo.
 *
 * Adds the field and its file relation only: no permission (block_settings
 * permissions are `fields: *`), and no PATCH of anything that exists.
 * Idempotent. Run: pnpm add:header-image --dry-run, read it, then without the flag.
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
  console.log(`\n🖼️  Header image${DRY ? " (dry run — nothing is written)" : ""}`);
  console.log(`📡 ${DIRECTUS_URL}\n`);

  await create(`${COLLECTION}.header_image (file, nullable)`, `/fields/${COLLECTION}/header_image`, `/fields/${COLLECTION}`, {
    field: "header_image",
    type: "uuid",
    meta: {
      interface: "file-image",
      special: ["file"],
      width: "full",
      note: "The picture at the top of the app. Empty uses the square icon, then the logo. Edited on the app's Branding page.",
    },
    schema: { is_nullable: true },
  });
  await create(`relation ${COLLECTION}.header_image → directus_files`, `/relations/${COLLECTION}/header_image`, "/relations", {
    collection: COLLECTION,
    field: "header_image",
    related_collection: "directus_files",
    schema: { on_delete: "SET NULL" },
  });
  console.log("📌 Next: run `pnpm snapshot:layout`.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e.message);
  process.exit(1);
});
