/**
 * Who may write which `hoa_organizations` columns, for every non-admin permission row that can
 * create or update the collection. Only `fields` changes; other settings stay.
 *
 * - LOCKED: removed from every non-admin row. Only the app's server token (admin) and the ops
 *   routes write them.
 * - GRANTED_TO_HOA_ADMIN: added to the HOA Admin policy's update row (Setup › Payments saves it
 *   through Directus as the signed-in admin; docs/spec-payments-exact.md §2).
 *
 *   pnpm restrict:feature-locks             # dry run: list what would change (the default)
 *   pnpm restrict:feature-locks -- --apply  # write it (Peter's yes first), idempotent
 *
 * A row with `fields: ["*"]` is expanded to the collection's current field list minus LOCKED.
 * New fields on hoa_organizations must then be added to those rows.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
const DRY = !process.argv.includes("--apply");
const COLLECTION = "hoa_organizations";
// Server-only fields: written by routes with the app token, never by a role. `modules` goes
// through PATCH /api/hoa/modules/:key, which checks locks and keys. `payments_test_mode`
// goes through the ops route /api/ops/communities/:id/payments-mode (spec-payments-exact §7).
// The bank and card fee amounts are the platform operator's (spec-payments-exact §2: "only the
// operator writes them"); a null means the platform default.
const LOCKED = ["feature_locks", "modules", "payments_test_mode", "convenience_fee_bank_cents", "convenience_fee_card_bps"];
// The community decides only who pays the fee (plan §10 item 1).
const GRANTED_TO_HOA_ADMIN = ["convenience_fee_payer"];
const HOA_ADMIN_POLICY = "HOA Admin";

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
  const missing = [...LOCKED, ...GRANTED_TO_HOA_ADMIN].filter((f) => !allFields.includes(f));
  if (missing.length) console.log(`  ! not on ${COLLECTION} yet: ${missing.join(", ")}`);
  const rows = (await df(`/permissions?filter[collection][_eq]=${COLLECTION}&filter[action][_in]=create,update&fields=id,policy,action,fields&limit=-1`)).data as Row[];

  const adminUpdate = rows.filter((r) => r.action === "update" && byId.get(r.policy ?? "")?.name === HOA_ADMIN_POLICY);
  if (adminUpdate.length !== 1) console.log(`  ! ${adminUpdate.length} "${HOA_ADMIN_POLICY}" update rows on ${COLLECTION} (expected 1): no grant made`);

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
    const grant = adminUpdate.length === 1 && adminUpdate[0]!.id === row.id
      ? GRANTED_TO_HOA_ADMIN.filter((f) => allFields.includes(f) && !wildcard && !current.includes(f))
      : [];
    const removing = LOCKED.filter((f) => (wildcard ? allFields.includes(f) : current.includes(f)));
    if (!removing.length && !grant.length) {
      console.log(`  ✓ ${label}: ${LOCKED.join(", ")} not writable${adminUpdate[0]?.id === row.id ? `; ${GRANTED_TO_HOA_ADMIN.join(", ")} writable` : ""}`);
      continue;
    }
    const to = [...(wildcard ? allFields : current).filter((f) => !LOCKED.includes(f)), ...grant];
    const parts = [
      removing.length ? `removing ${removing.join(", ")}` : "",
      grant.length ? `adding ${grant.join(", ")}` : "",
    ].filter(Boolean);
    console.log(`  → ${label}: ${wildcard ? `["*"] expanded to ${allFields.length} fields` : `${current.length} fields`}, ${parts.join("; ")} → ${to.length} fields`);
    changes.push({ row, to });
  }
  if (!changes.length) return console.log("\n✅ Nothing to do.");
  if (DRY) return console.log(`\n(dry run) ${changes.length} row(s) would change; only \`fields\` is written. Pass --apply to write.`);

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
