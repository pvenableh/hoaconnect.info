/**
 * The answer cache for "algorithm first" (docs/plan-ai-access.md §3.6, P7), and
 * the route on each AI debit row.
 *
 *   ai_answer_cache            one stored answer per (community, surface, visibility tiers, question)
 *     organization             m2o hoa_organizations, CASCADE
 *     surface                  "ask" | "assistant": the two surfaces word answers differently
 *     question_hash            sha256 of organization|surface|tiers|normalized question. UNIQUE, so two
 *                              racing writes leave one row; a stale row is replaced in place.
 *     tiers                    the caller's visibility tiers, sorted and joined ("member,owner")
 *     sources                  [{ collection, id, date_updated }] for every cited source. A hit is valid
 *                              only while each of them still has that date_updated.
 *     answer                   the answer text as it was returned
 *     citations                the citations as they were returned
 *     date_created / date_updated
 *
 *   ai_transactions.route      "answer" | "cached" | "compose" | "reason" on a debit row. Null on rows
 *                              written before P7 and on purchases, grants and refunds.
 *
 * Admin token only: no permission row is created on ai_answer_cache, and the run
 * fails (before writing anything) if a non-admin policy already holds one. No
 * community role, community admin included, reads or writes it. The new route
 * field is checked the same way: a non-admin row that grants ai_transactions
 * with ["*"] or names `route` aborts the run, since that ledger is server-only.
 *
 *   pnpm add:ai-answer-cache -- --dry-run   # list what would change, write nothing
 *   pnpm add:ai-answer-cache                # create the collection and fields
 *
 * Idempotent: an existing collection, field or relation is left alone; an
 * existing field of a different type aborts before anything is written.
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

const CACHE = "ai_answer_cache";
const LEDGER = "ai_transactions";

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

const json = (note: string) => ({
  type: "json",
  schema: { is_nullable: true },
  meta: {
    interface: "input-code",
    options: { language: "json" },
    special: ["cast-json"],
    readonly: true,
    width: "full",
    note,
  },
});

const CACHE_FIELDS: Array<Record<string, any>> = [
  {
    field: "organization",
    type: "uuid",
    schema: { is_nullable: false },
    meta: {
      interface: "select-dropdown-m2o",
      special: ["m2o"],
      required: true,
      readonly: true,
      width: "half",
      display: "related-values",
      display_options: { template: "{{name}}" },
    },
  },
  {
    field: "surface",
    type: "string",
    schema: { is_nullable: false, max_length: 16 },
    meta: {
      interface: "select-dropdown",
      display: "labels",
      readonly: true,
      width: "half",
      options: {
        choices: [
          { text: "Ask the HOA", value: "ask" },
          { text: "Assistant", value: "assistant" },
        ],
      },
      note: "Which surface gave the answer.",
    },
  },
  {
    field: "question_hash",
    type: "string",
    schema: { is_nullable: false, is_unique: true, max_length: 64 },
    meta: {
      interface: "input",
      readonly: true,
      width: "full",
      note: "sha256 of organization|surface|tiers|normalized question. Unique: one row per key.",
    },
  },
  {
    field: "tiers",
    type: "string",
    schema: { is_nullable: false, max_length: 120 },
    meta: { interface: "input", readonly: true, width: "half", note: "The caller's visibility tiers, sorted and joined." },
  },
  {
    field: "sources",
    ...json("[{ collection, id, date_updated }] for each cited source. A hit is valid only while every one is unchanged."),
  },
  {
    field: "answer",
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", readonly: true, width: "full", note: "The answer as it was returned." },
  },
  { field: "citations", ...json("The citations as they were returned.") },
  {
    field: "date_created",
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" },
  },
  {
    field: "date_updated",
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { special: ["date-updated"], interface: "datetime", readonly: true, width: "half" },
  },
];

const ROUTE_FIELD = {
  field: "route",
  type: "string",
  schema: { is_nullable: true, max_length: 16 },
  meta: {
    interface: "select-dropdown",
    display: "labels",
    readonly: true,
    width: "half",
    options: {
      choices: [
        { text: "From the records", value: "answer" },
        { text: "Stored answer", value: "cached" },
        { text: "Worded from records", value: "compose" },
        { text: "Full assistant turn", value: "reason" },
      ],
    },
    note: "How the turn was answered (debits only). answer and cached cost 0 credits.",
  },
};

async function collectionExists(collection: string): Promise<boolean> {
  const res = await directus(`/collections/${collection}`);
  if (res.status === 200) return true;
  if (res.status === 403 || res.status === 404) return false;
  throw new Error(`Unexpected answer ${res.status} reading collection ${collection}.`);
}

/** The existing field's type, or null when it is not there. */
async function fieldType(collection: string, field: string): Promise<string | null> {
  const res = await directus(`/fields/${collection}/${field}`);
  if (res.status === 200) return res.body?.data?.type ?? "unknown";
  if (res.status === 403 || res.status === 404) return null;
  throw new Error(`Unexpected answer ${res.status} reading ${collection}.${field}.`);
}

type Policy = { id: string; name: string; admin_access: boolean };
type PermRow = { id: number; policy: string | null; action: string; fields: string[] | null };

/** Non-admin permission rows on a collection (public rows have policy null). */
async function nonAdminRows(collection: string, policies: Map<string, Policy>): Promise<Array<PermRow & { label: string }>> {
  const rows = (await data(
    `/permissions?filter[collection][_eq]=${collection}&fields=id,policy,action,fields&limit=-1`,
  )) as PermRow[];
  return rows
    .filter((r) => !(r.policy && policies.get(r.policy)?.admin_access))
    .map((r) => ({ ...r, label: `#${r.id} ${policies.get(r.policy ?? "")?.name ?? r.policy ?? "public"} ${r.action}` }));
}

async function main() {
  console.log(`Directus: ${new URL(DIRECTUS_URL!).host} · ${dryRun ? "dry run" : "APPLY"}`);

  // ── Preflight: nothing is written unless every check passes ───────────────
  const policies = new Map(
    ((await data("/policies?fields=id,name,admin_access&limit=-1")) as Policy[]).map((p) => [p.id, p]),
  );
  const problems: string[] = [];

  const cacheExists = await collectionExists(CACHE);
  const cacheTypes = new Map<string, string | null>();
  if (cacheExists) {
    for (const def of CACHE_FIELDS) {
      const type = await fieldType(CACHE, def.field);
      cacheTypes.set(def.field, type);
      if (type && type !== def.type) problems.push(`${CACHE}.${def.field} exists as "${type}", expected "${def.type}".`);
    }
    for (const row of await nonAdminRows(CACHE, policies)) {
      problems.push(`${CACHE} has a non-admin permission row ${row.label}: remove it (admin token only).`);
    }
  }

  const routeType = await fieldType(LEDGER, "route");
  if (routeType && routeType !== "string") problems.push(`${LEDGER}.route exists as "${routeType}", expected "string".`);
  for (const row of await nonAdminRows(LEDGER, policies)) {
    const fields = row.fields ?? [];
    if (fields.includes("*") || fields.includes("route")) {
      problems.push(`${LEDGER} ${row.label} grants ${fields.includes("*") ? '["*"]' : "route"}: the ledger is server-only.`);
    } else {
      console.log(`  · ${LEDGER} ${row.label} lists named fields only; route stays out of it`);
    }
  }

  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Error("Preflight failed; nothing was written.");
  }

  // ── ai_answer_cache ───────────────────────────────────────────────────────
  let planned = 0;
  if (cacheExists) {
    console.log(`  ✓ ${CACHE} exists`);
  } else {
    planned++;
    console.log(`POST /collections ${CACHE}`);
    if (!dryRun) {
      await data("/collections", {
        method: "POST",
        body: JSON.stringify({
          collection: CACHE,
          meta: {
            icon: "bolt",
            hidden: true,
            note: "Answers given from the records (P7). Server token only; a hit is valid while every cited source is unchanged.",
            display_template: "{{surface}} · {{tiers}}",
            sort_field: null,
          },
          schema: { name: CACHE },
          fields: [
            {
              field: "id",
              type: "uuid",
              meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] },
              schema: { is_primary_key: true, has_auto_increment: false },
            },
          ],
        }),
      });
      if (!(await collectionExists(CACHE))) throw new Error(`${CACHE} is missing after the create.`);
      console.log(`  ✅ created ${CACHE}`);
    }
  }

  for (const def of CACHE_FIELDS) {
    if (cacheTypes.get(def.field)) {
      console.log(`  ✓ ${CACHE}.${def.field} exists`);
      continue;
    }
    planned++;
    console.log(`POST /fields/${CACHE} ${def.field} (${def.type})`);
    if (dryRun) continue;
    await data(`/fields/${CACHE}`, { method: "POST", body: JSON.stringify(def) });
    if ((await fieldType(CACHE, def.field)) !== def.type) throw new Error(`${CACHE}.${def.field} did not read back.`);
    console.log(`  ✅ ${CACHE}.${def.field}`);
  }

  const relation = await directus(`/relations/${CACHE}/organization`);
  if (relation.status === 200 && relation.body?.data?.related_collection === "hoa_organizations") {
    console.log(`  ✓ ${CACHE}.organization → hoa_organizations exists`);
  } else {
    planned++;
    console.log(`POST /relations ${CACHE}.organization → hoa_organizations (on delete CASCADE)`);
    if (!dryRun) {
      await data("/relations", {
        method: "POST",
        body: JSON.stringify({
          collection: CACHE,
          field: "organization",
          related_collection: "hoa_organizations",
          meta: { sort_field: null },
          schema: { on_delete: "CASCADE" },
        }),
      });
      const back = await directus(`/relations/${CACHE}/organization`);
      if (back.body?.data?.related_collection !== "hoa_organizations") throw new Error("organization relation did not read back.");
      console.log(`  ✅ ${CACHE}.organization → hoa_organizations`);
    }
  }

  // ── ai_transactions.route ────────────────────────────────────────────────
  if (routeType) {
    console.log(`  ✓ ${LEDGER}.route exists`);
  } else {
    planned++;
    console.log(`POST /fields/${LEDGER} route (string)`);
    console.log(JSON.stringify(ROUTE_FIELD, null, 2));
    if (!dryRun) {
      await data(`/fields/${LEDGER}`, { method: "POST", body: JSON.stringify(ROUTE_FIELD) });
      if ((await fieldType(LEDGER, "route")) !== "string") throw new Error(`${LEDGER}.route did not read back.`);
      console.log(`  ✅ ${LEDGER}.route`);
    }
  }

  if (dryRun) {
    console.log(`\n(dry run) ${planned} change(s) would be made. No permission rows are created. Nothing written.`);
    return;
  }
  await data("/utils/cache/clear", { method: "POST" });
  console.log(`\nDone (${planned} change(s)). Next: pnpm generate:types && pnpm snapshot:layout`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
