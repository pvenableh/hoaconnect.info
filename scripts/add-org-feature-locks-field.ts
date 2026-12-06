/**
 * Adds `hoa_organizations.feature_locks` (docs/spec-calm-shell.md 6f, 6g).
 *
 * Operator-set locks: { [featureKey]: { reason, locked_at, by? } }. Absent key =
 * not locked; null column = no locks. Written only by
 * POST /api/ops/communities/:id/feature-lock.
 *
 * Run: dotenv -- tsx scripts/add-org-feature-locks-field.ts --dry-run   (read-only)
 *      dotenv -- tsx scripts/add-org-feature-locks-field.ts             (creates it)
 *
 * Idempotent: an existing field of the same type is a no-op; a different type
 * aborts. After the apply: re-read the field, regenerate core/types/directus.ts
 * (`pnpm generate:types`), add the package.json script `add:org-feature-locks`,
 * and exclude `feature_locks` from the org-admin role's update permission in
 * Directus (field-level), so only the app token writes it.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

export const FEATURE_LOCKS_FIELD = {
  field: "feature_locks",
  type: "json",
  schema: { is_nullable: true, default_value: null },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    note: "Operator-set locks: { key: { reason, locked_at, by } }. Written only by /api/ops/communities/:id/feature-lock.",
    readonly: true,
    hidden: false,
    width: "full",
    group: null,
  },
};

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function main() {
  const existing = await directus("/fields/hoa_organizations/feature_locks");
  if (existing.status === 200) {
    const type = existing.body?.data?.type;
    if (type !== "json") {
      console.error(`hoa_organizations.feature_locks exists with type "${type}", expected "json". Aborting.`);
      process.exit(1);
    }
    console.log("hoa_organizations.feature_locks already exists (json), no change.");
    return;
  }
  if (existing.status !== 403 && existing.status !== 404) {
    console.error(`Unexpected answer ${existing.status} reading the field.`);
    process.exit(1);
  }
  console.log("POST /fields/hoa_organizations");
  console.log(JSON.stringify(FEATURE_LOCKS_FIELD, null, 2));
  if (dryRun) {
    console.log("\n--dry-run: would create hoa_organizations.feature_locks. Nothing written.");
    return;
  }
  const created = await directus("/fields/hoa_organizations", { method: "POST", body: JSON.stringify(FEATURE_LOCKS_FIELD) });
  if (created.status >= 300) {
    console.error(`Create failed: ${created.status} ${JSON.stringify(created.body)}`);
    process.exit(1);
  }
  console.log("Created hoa_organizations.feature_locks.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
