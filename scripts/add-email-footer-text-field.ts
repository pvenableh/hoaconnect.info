/**
 * Custom footer copy per org (docs/plan-email-ux.md E6, decision D1, approved 2026-12-09).
 *
 * Adds ONE optional text field to block_settings, the collection that already
 * holds the org's email branding (header_text, homepage_url, footer_image):
 * - email_footer_text: plain text, max ~500 chars. Line breaks and http(s)/mailto
 *   URLs are kept (URLs become links); everything else is escaped. Shown in the
 *   footer of every email, above the unsubscribe line.
 *
 * Adds the field only: no relation, no permission (block_settings read
 * permissions are `fields: *`), and no PATCH of any existing field.
 * Idempotent. Run: pnpm add:email-footer-text --dry-run, read it, then without the flag.
 * Then: pnpm generate:types
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const COLLECTION = "block_settings";
const FIELD = "email_footer_text";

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
  console.log(`\n✉️  Email footer text${DRY ? " (dry run — nothing is written)" : ""}`);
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
    console.log(`   would create ${COLLECTION}.${FIELD} (text, nullable, textarea)`);
    return;
  }
  await directusFetch(`/fields/${COLLECTION}`, {
    method: "POST",
    body: JSON.stringify({
      field: FIELD,
      type: "text",
      meta: {
        interface: "input-multiline",
        width: "full",
        note: "Shown in every email's footer, above the unsubscribe line. Plain text, up to 500 characters: line breaks are kept and http(s)/mailto links are clickable. No HTML.",
        options: { placeholder: "Questions? Reply to this email or visit https://yourbuilding.com/help" },
      },
      schema: { is_nullable: true },
    }),
  });
  console.log(`   ✅ Created ${COLLECTION}.${FIELD}`);
  console.log("📌 Next: run `pnpm generate:types`.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e.message);
  process.exit(1);
});
