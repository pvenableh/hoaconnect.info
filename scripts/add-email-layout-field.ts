/**
 * Email layout per org: 'themed' (the platform's branded bands) or 'classic'
 * (white page, 600px column, tiny view-in-browser bar, centered logo, rules;
 * modelled on 1033 Lenox's legacy SendGrid template). Peter's decision,
 * 2026-12-09, after comparing 1033's test send to the legacy email.
 *
 * Adds ONE optional string field to block_settings, null = themed.
 * Idempotent. Run: pnpm add:email-layout --dry-run, read it, then without the flag.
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
const FIELD = "email_layout";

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
  console.log(`\n✉️  Email layout${DRY ? " (dry run — nothing is written)" : ""}`);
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
    console.log(`   would create ${COLLECTION}.${FIELD} (string, nullable, dropdown: themed | classic)`);
    return;
  }
  await directusFetch(`/fields/${COLLECTION}`, {
    method: "POST",
    body: JSON.stringify({
      field: FIELD,
      type: "string",
      meta: {
        interface: "select-dropdown",
        width: "half",
        note: "themed (default): the branded bands. classic: white page, centered logo, rules between sections, like a plain letter.",
        options: { choices: [{ text: "Themed", value: "themed" }, { text: "Classic", value: "classic" }] },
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
