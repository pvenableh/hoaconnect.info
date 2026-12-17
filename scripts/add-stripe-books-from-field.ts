/**
 * Where rule 28 starts counting a community's Stripe account
 * (docs/spec-payout-clarity.md §3.5).
 *
 *   hoa_organizations.stripe_books_from   timestamp, nullable.
 *
 * A test-data reset clears the books but cannot clear Stripe's test history,
 * so the reset stamps this field and rule 28 leaves out every Stripe movement
 * made before it. Empty (every real community) means count everything.
 * Written only by the reset, so it is admin-shut like `fund_routing_from`
 * (core/shared/roles/admin-shut-fields.ts): a non-admin create, update or share
 * rule that grants "*" or names it is narrowed before the field exists.
 * Nothing is back-filled here; the next reset stamps it. Additive only.
 *
 * Run with: pnpm add:stripe-books-from-field           (dry run: reads only)
 *           pnpm add:stripe-books-from-field --apply   (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). Idempotent: what
 * exists is skipped. After the apply: `pnpm snapshot:layout` (the app reads the
 * field only once the layout knows it), then `pnpm generate:types`.
 */
import { ADMIN_SHUT_FIELDS } from "../core/shared/roles/admin-shut-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

const COLLECTION = "hoa_organizations";
const FIELD = "stripe_books_from";
const WRITES = ["create", "update", "share"];

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function api(path: string, init: { method?: "GET" | "POST" | "PATCH"; body?: unknown } = {}): Promise<any> {
  const method = init.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
}

let changes = 0;
async function change(what: string, run: () => Promise<unknown>): Promise<void> {
  changes++;
  if (!APPLY) return console.log(`   🔎 would ${what}`);
  await run();
  console.log(`   ✅ ${what}`);
}
const skip = (what: string) => console.log(`   ⏭️  ${what}`);

async function main(): Promise<void> {
  console.log(`🚀 add-stripe-books-from-field${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
  console.log(`📡 ${DIRECTUS_URL}`);

  const fields: { field: string; type: string }[] = await api(`/fields/${COLLECTION}`);
  const current = fields.find((f) => f.field === FIELD);
  if (current && current.type !== "timestamp") {
    throw new Error(`Stopped, nothing written: ${COLLECTION}.${FIELD} exists as "${current.type}", expected "timestamp"`);
  }

  // Before the field exists, so a "*" rule never covers it.
  console.log("\n🔒 Permissions");
  const policies: { id: string; name: string; admin_access: boolean }[] = await api("/policies?fields=id,name,admin_access&limit=-1");
  const filter = encodeURIComponent(JSON.stringify({ collection: { _eq: COLLECTION }, action: { _in: WRITES } }));
  const rules: any[] = await api(`/permissions?filter=${filter}&fields=id,policy,action,fields&limit=-1`);
  let writeRules = 0;
  let granting = 0;
  for (const rule of rules) {
    const policy = policies.find((p) => String(p.id) === String(rule.policy));
    if (policy?.admin_access) continue;
    writeRules++;
    const granted: string[] = Array.isArray(rule.fields) ? rule.fields : rule.fields ? String(rule.fields).split(",") : [];
    const every = granted.includes("*");
    if (!every && !granted.includes(FIELD)) continue;
    granting++;
    // A "*" HOA Admin rule must not reopen what is already shut there.
    const also = every && policy?.name === "HOA Admin" && rule.action !== "share" ? (ADMIN_SHUT_FIELDS[COLLECTION]?.[rule.action as "create" | "update"]?.shut ?? []) : [];
    const next = (every ? fields.map((f) => f.field) : granted).filter((f) => f !== FIELD && !also.includes(f));
    await change(`set ${policy?.name ?? rule.policy ?? "public"} ${rule.action} on ${COLLECTION} (#${rule.id}) to ${next.length} fields, without ${FIELD}`, () =>
      api(`/permissions/${rule.id}`, { method: "PATCH", body: { fields: next } }),
    );
  }
  if (!granting) skip(`${writeRules} non-admin write rule(s) checked, none grants ${FIELD}`);

  console.log(`\n📁 ${COLLECTION}`);
  if (current) skip(`${COLLECTION}.${FIELD} exists`);
  else {
    await change(`create ${COLLECTION}.${FIELD} (timestamp, nullable)`, () =>
      api(`/fields/${COLLECTION}`, {
        method: "POST",
        body: {
          field: FIELD,
          type: "timestamp",
          schema: { is_nullable: true },
          meta: { interface: "datetime", width: "half", readonly: true, note: "Rule 28 leaves out Stripe movements before this moment. Set by a test-data reset only." },
        },
      }),
    );
  }

  if (APPLY && changes) await api("/utils/cache/clear", { method: "POST" });
  console.log(`\n✅ Done: ${changes} change(s)${APPLY ? " made" : " would be made"}.`);
  console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
