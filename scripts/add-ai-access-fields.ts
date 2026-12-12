/**
 * Adds `hoa_organizations.ai_access` and `hoa_members.ai_access`
 * (docs/plan-ai-access.md §3.1) and keeps both out of every non-admin role.
 *
 * The community's AI audiences and each member's override. Null = the defaults
 * (organization) or inherit (member). Only the app's server token reads or
 * writes them: no role may let itself in.
 *
 *   pnpm add:ai-access-fields -- --dry-run   # list what would change, write nothing
 *   pnpm add:ai-access-fields                # create the fields, narrow the permission rows
 *
 * Idempotent: an existing json field is left alone (another type aborts before
 * anything is written), and a permission row that does not name the field is left
 * alone. A row with `fields: ["*"]` would hand the new field to its role, so it
 * is expanded to the collection's current field list minus `ai_access`; fields
 * added to these collections later must then be added to those rows.
 *
 * After the apply: `pnpm generate:types`, then `pnpm snapshot:layout` (batched
 * reads drop fields the snapshot does not know).
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const dryRun = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("Missing DIRECTUS_URL or DIRECTUS_STATIC_TOKEN.");
  process.exit(1);
}

const FIELD = "ai_access";

const aiAccessField = (note: string) => ({
  field: FIELD,
  type: "json",
  schema: { is_nullable: true, default_value: null },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    note,
    readonly: true,
    hidden: false,
    width: "full",
    group: null,
  },
});

const TARGETS = [
  {
    collection: "hoa_organizations",
    definition: aiAccessField(
      "Who can use each AI surface: { v, audiences, member_monthly_credits }. Null = defaults. Written only by the app's server routes.",
    ),
  },
  {
    collection: "hoa_members",
    definition: aiAccessField(
      'This member\'s AI override: { "*" or surface: "allow" | "deny" }. Null = inherit. Written only by the app\'s server routes.',
    ),
  },
];

async function directus(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function data(path: string, init?: RequestInit): Promise<any> {
  const res = await directus(path, init);
  if (res.status >= 300) {
    throw new Error(`${res.status} on ${path.split("?")[0]}: ${JSON.stringify(res.body).slice(0, 300)}`);
  }
  return res.body?.data;
}

/** True when the field is already there. Throws on a different type or an odd answer. */
async function fieldExists(collection: string): Promise<boolean> {
  const existing = await directus(`/fields/${collection}/${FIELD}`);
  if (existing.status === 200) {
    const type = existing.body?.data?.type;
    if (type !== "json") throw new Error(`${collection}.${FIELD} exists with type "${type}", expected "json".`);
    return true;
  }
  if (existing.status !== 403 && existing.status !== 404) {
    throw new Error(`Unexpected answer ${existing.status} reading ${collection}.${FIELD}.`);
  }
  return false;
}

type Row = { id: number; policy: string | null; action: string; fields: string[] | null };

/** Take `ai_access` out of every non-admin permission row on `collection`. */
async function restrict(collection: string, policies: Map<string, { name: string; admin_access: boolean }>) {
  const allFields = ((await data(`/fields/${collection}`)) as { field: string }[]).map((f) => f.field);
  const rows = (await data(
    `/permissions?filter[collection][_eq]=${collection}&filter[action][_in]=create,read,update,share&fields=id,policy,action,fields&limit=-1`,
  )) as Row[];
  let changed = 0;
  for (const row of rows) {
    const policy = row.policy ? policies.get(row.policy) : undefined;
    if (policy?.admin_access) continue;
    const current = row.fields ?? [];
    const wildcard = current.includes("*");
    if (!wildcard && !current.includes(FIELD)) continue;

    const to = (wildcard ? allFields : current).filter((f) => f !== FIELD);
    const label = `#${row.id} ${collection} ${policy?.name ?? row.policy ?? "public"} ${row.action}`;
    console.log(`  → ${label}: ${wildcard ? `["*"] expanded to ${to.length} fields` : `${FIELD} removed`}`);
    changed++;
    if (dryRun) continue;
    await data(`/permissions/${row.id}`, { method: "PATCH", body: JSON.stringify({ fields: to }) });
    const back = ((await data(`/permissions/${row.id}?fields=fields`)) as { fields: string[] }).fields;
    if (JSON.stringify(back) !== JSON.stringify(to)) throw new Error(`#${row.id}: read-back differs`);
  }
  if (!changed) console.log(`  ✓ ${collection}: no non-admin row grants ${FIELD}`);
  return changed;
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);

  // Both are checked before either is written, so a type clash changes nothing.
  const missing: typeof TARGETS = [];
  for (const target of TARGETS) {
    if (await fieldExists(target.collection)) console.log(`  ✓ ${target.collection}.${FIELD} already exists (json)`);
    else missing.push(target);
  }

  for (const { collection, definition } of missing) {
    console.log(`POST /fields/${collection}`);
    console.log(JSON.stringify(definition, null, 2));
    if (dryRun) continue;
    await data(`/fields/${collection}`, { method: "POST", body: JSON.stringify(definition) });
    if (!(await fieldExists(collection))) throw new Error(`${collection}.${FIELD} is missing after the create.`);
    console.log(`  ✅ created ${collection}.${FIELD}`);
  }

  const policies = (await data("/policies?fields=id,name,admin_access&limit=-1")) as {
    id: string;
    name: string;
    admin_access: boolean;
  }[];
  const byId = new Map(policies.map((p) => [p.id, p]));
  let changed = 0;
  for (const { collection } of TARGETS) changed += await restrict(collection, byId);

  if (dryRun) {
    console.log(`\n(dry run) ${missing.length} field(s) and ${changed} permission row(s) would change. Nothing written.`);
    return;
  }
  if (changed) await data("/utils/cache/clear", { method: "POST" });
  console.log("\nDone. Next: pnpm generate:types && pnpm snapshot:layout");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
