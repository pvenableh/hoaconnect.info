/**
 * Remove `feature_locks` and `modules` from the `fields` of every non-admin permission row that can
 * create or update `hoa_organizations`. Only the app's server token (admin) and the
 * ops route may write that column. Only `fields` changes; other settings stay.
 *
 *   pnpm restrict:feature-locks -- --dry-run   # list what would change
 *   pnpm restrict:feature-locks                # apply (Peter's yes first), idempotent
 *
 * A row with `fields: ["*"]` is expanded to the collection's current field list minus
 * `feature_locks`. New fields on hoa_organizations must then be added to those rows.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
const DRY = process.argv.includes("--dry-run");
const COLLECTION = "hoa_organizations";
// Server-only fields: written by routes with the app token, never by a role. `modules` goes
// through PATCH /api/hoa/modules/:key, which checks locks and keys. `payments_test_mode`
// goes through the ops route /api/ops/communities/:id/payments-mode (spec-payments-exact §7).
const LOCKED = ["feature_locks", "modules", "payments_test_mode"];

async function df(endpoint: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok) throw new Error(`${res.status} on ${endpoint.split("?")[0]}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

type Row = { id: number; policy: string | null; action: string; fields: string[] | null };

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${DRY ? "dry run" : "APPLY"}`);
  const policies = (await df("/policies?fields=id,name,admin_access&limit=-1")).data as { id: string; name: string; admin_access: boolean }[];
  const byId = new Map(policies.map((p) => [p.id, p]));
  const allFields = ((await df(`/fields/${COLLECTION}`)).data as { field: string; type: string }[])
    .map((f) => f.field);
  const rows = (await df(`/permissions?filter[collection][_eq]=${COLLECTION}&filter[action][_in]=create,update&fields=id,policy,action,fields&limit=-1`)).data as Row[];

  const changes: { row: Row; to: string[] }[] = [];
  for (const row of rows) {
    const policy = row.policy ? byId.get(row.policy) : undefined;
    const label = `#${row.id} ${policy?.name ?? row.policy ?? "public"} ${row.action}`;
    if (policy?.admin_access) {
      console.log(`  - ${label}: admin policy, skipped`);
      continue;
    }
    const current = row.fields ?? [];
    const wildcard = current.includes("*");
    if (!wildcard && !LOCKED.some((f) => current.includes(f))) {
      console.log(`  ✓ ${label}: ${LOCKED.join(", ")} not writable`);
      continue;
    }
    const to = (wildcard ? allFields : current).filter((f) => !LOCKED.includes(f));
    console.log(`  → ${label}: ${wildcard ? `["*"] expanded to ${allFields.length} fields` : `${current.length} fields`}, removing ${LOCKED.filter((f) => wildcard || current.includes(f)).join(", ")} → ${to.length} fields`);
    changes.push({ row, to });
  }
  if (!changes.length) return console.log("\n✅ Nothing to do.");
  if (DRY) return console.log(`\n(dry run) ${changes.length} row(s) would change; only \`fields\` is written.`);

  for (const { row, to } of changes) {
    await df(`/permissions/${row.id}`, { method: "PATCH", body: JSON.stringify({ fields: to }) });
    const back = (await df(`/permissions/${row.id}?fields=fields`)).data.fields as string[];
    if (JSON.stringify(back) !== JSON.stringify(to)) throw new Error(`#${row.id}: read-back differs`);
    console.log(`  ✅ #${row.id}`);
  }
  await df("/utils/cache/clear", { method: "POST" });
  console.log("Cache cleared.");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
