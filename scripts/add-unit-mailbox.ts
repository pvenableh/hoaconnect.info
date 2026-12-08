/**
 * Add hoa_units.mailbox: the unit's mailbox number.
 * Spec: docs/spec-1033-final-migration.md, M2b.
 *
 * Idempotent. Role permissions on hoa_units that list fields are printed (a
 * list without `mailbox` would hide it) and gain it on apply; `*` needs nothing.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/add-unit-mailbox.ts --dry-run
 *           pnpm exec dotenv -- tsx scripts/add-unit-mailbox.ts
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function addField(): Promise<void> {
  const fields: { field: string }[] = (await directusFetch(`/fields/hoa_units`)).data;
  if (fields.some((f) => f.field === "mailbox")) {
    console.log("   ⏭️  Field already exists, skipping.");
    return;
  }
  const body = {
    field: "mailbox",
    type: "string",
    meta: { interface: "input", width: "half", note: "Mailbox number for this unit." },
    schema: { is_nullable: true },
  };
  if (DRY) {
    console.log(`   would POST /fields/hoa_units ${JSON.stringify(body)}`);
    return;
  }
  await directusFetch(`/fields/hoa_units`, { method: "POST", body: JSON.stringify(body) });
  console.log("   ✅ Created hoa_units.mailbox");
}

async function permissions(): Promise<void> {
  const rows: { id: number; action: string; policy: string; fields: string[] | null }[] = (
    await directusFetch(`/permissions?filter[collection][_eq]=hoa_units&limit=-1`)
  ).data;
  const listed = rows.filter(
    (p) => p.action !== "delete" && p.fields?.length && !p.fields.includes("*") && !p.fields.includes("mailbox")
  );
  console.log(`   permissions on hoa_units: ${rows.length} rows, ${listed.length} to change`);
  for (const p of listed) {
    console.log(`   ${DRY ? "would add" : "adding"} mailbox to permission ${p.id} (${p.action}, policy ${p.policy})`);
    if (!DRY)
      await directusFetch(`/permissions/${p.id}`, { method: "PATCH", body: JSON.stringify({ fields: [...p.fields!, "mailbox"] }) });
  }
}

async function main(): Promise<void> {
  console.log(`🚀 Adding hoa_units.mailbox${DRY ? "  (DRY RUN — no writes)" : ""}\n`);
  await addField();
  await permissions();
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n📌 Next: run `pnpm generate:types`.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e.message);
  process.exit(1);
});
