/**
 * QuickBooks lead lock for Directus: `hoa_organizations.quickbooks_leads`.
 *
 * Billing schedules are written from the browser straight to Directus, so the
 * app's own 409 `quickbooks_leads` refusal never sees them. The HOA Admin
 * policy's `payment_schedules` update (188) and delete (189) permissions
 * therefore carry an item filter. A filter on `organization.quickbooks_links`
 * cannot work: Directus answers 400 ("_none can only be used with top level
 * relational alias field") through a relation, and ignores a compound
 * subfilter (`_and`, or two keys) inside an O2M `_none`. So the lock is one
 * plain boolean on the community, kept by `syncQuickbooksLeadFlag`
 * (core/server/utils/quickbooks.ts) wherever a link is created or frozen:
 *
 *   true  = a link in mode quickbooks_leads that is not frozen (status
 *           backfilling, live or failing), the same test as `accountingLead`.
 *
 * This script (1) creates the field (boolean, not null, default false), (2)
 * sets it for every community from its links, (3) points permissions 188/189's
 * item filter at it. Create (186) stays open by design: a create permission's
 * validation cannot see related rows.
 *
 * Run with: pnpm add:quickbooks-lead-flag   (add --dry-run to report only)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). Then run
 * `pnpm generate:types`. Idempotent.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const COLLECTION = "hoa_organizations";
const FIELD = "quickbooks_leads";
const ADMIN_OF = "$CURRENT_USER.hoa_members.admin_of";
const NEW_FILTER = {
  _and: [{ organization: { _in: ADMIN_OF } }, { organization: { [FIELD]: { _eq: false } } }],
};

function directusFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  return fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
}

async function json(res: Response, what: string): Promise<any> {
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main(): Promise<void> {
  console.log(`🚀 add-quickbooks-lead-flag${DRY_RUN ? " (dry run — nothing is written)" : ""}`);

  // 1. The field. Directus answers 403 for one that does not exist.
  const existing = await directusFetch(`/fields/${COLLECTION}/${FIELD}`);
  if (existing.ok) console.log(`   ⏭️  ${COLLECTION}.${FIELD} already exists`);
  else if (existing.status !== 403) throw new Error(`Could not check for the field: HTTP ${existing.status}`);
  else if (DRY_RUN) console.log(`   🔎 would create ${COLLECTION}.${FIELD} (boolean, not null, default false)`);
  else {
    await json(
      await directusFetch(`/fields/${COLLECTION}`, {
        method: "POST",
        body: JSON.stringify({
          field: FIELD,
          type: "boolean",
          schema: { is_nullable: false, default_value: false },
          meta: {
            interface: "boolean",
            special: ["cast-boolean"],
            width: "half",
            hidden: true,
            readonly: true,
            note: "True while a QuickBooks link leads this community's money (mode quickbooks_leads, not frozen). Kept by the app; read by the payment_schedules update and delete permissions.",
          },
        }),
      }),
      "create field"
    );
    console.log(`   ✅ created ${COLLECTION}.${FIELD}`);
  }

  // 2. Set it from the links. Before the quickbooks_links collection exists nothing leads.
  const links = await directusFetch(`/items/quickbooks_links?filter[mode][_eq]=quickbooks_leads&filter[status][_neq]=frozen&fields=organization&limit=-1`);
  const leading = new Set<string>(links.ok ? ((await links.json())?.data ?? []).map((r: any) => String(r.organization)) : []);
  console.log(`   ${leading.size} communit${leading.size === 1 ? "y" : "ies"} led by QuickBooks`);
  const orgs: any[] = DRY_RUN && !existing.ok ? [] : (await json(await directusFetch(`/items/${COLLECTION}?fields=id,slug,${FIELD}&limit=-1`), "list communities")).data ?? [];
  for (const o of orgs) {
    const want = leading.has(String(o.id));
    if (Boolean(o[FIELD]) === want) continue;
    console.log(`   ${DRY_RUN ? "🔎 would set" : "✏️  set"} ${o.slug}.${FIELD} = ${want}`);
    if (!DRY_RUN) await json(await directusFetch(`/items/${COLLECTION}/${o.id}`, { method: "PATCH", body: JSON.stringify({ [FIELD]: want }) }), `set ${o.slug}`);
  }

  // 3. The permissions: the HOA Admin policy's payment_schedules update and delete.
  const perms: any[] = (await json(await directusFetch(`/permissions?filter[collection][_eq]=payment_schedules&filter[policy][name][_eq]=HOA Admin&filter[action][_in]=update,delete&fields=id,action,permissions&limit=-1`), "list permissions")).data ?? [];
  // None once package 4.1 is applied: schedules are written only by routes.
  if (perms.length && perms.length !== 2) throw new Error(`Expected the HOA Admin update and delete permissions, found ${perms.length}`);
  if (!perms.length) console.log("   ⏭️  the HOA Admin policy writes no schedules (package 4.1)");
  for (const p of perms) {
    if (JSON.stringify(p.permissions) === JSON.stringify(NEW_FILTER)) {
      console.log(`   ⏭️  permission ${p.id} (${p.action}) already filters on ${FIELD}`);
      continue;
    }
    console.log(`   ${DRY_RUN ? "🔎 would update" : "✏️  update"} permission ${p.id} (${p.action})`);
    if (!DRY_RUN) await json(await directusFetch(`/permissions/${p.id}`, { method: "PATCH", body: JSON.stringify({ permissions: NEW_FILTER }) }), `permission ${p.id}`);
  }
  console.log("\n📌 Next: run `pnpm generate:types`.");
}

main().catch((error: any) => {
  console.error("\n❌ Error:", error.message);
  process.exit(1);
});
