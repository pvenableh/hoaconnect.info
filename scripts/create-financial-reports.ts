/**
 * Financial reports (docs/spec-finance-levels.md §2, "Records"): the files a
 * community publishes (budget, statements, reserve study, audit), not books.
 *
 *   hoa_financial_reports   one row per report file, draft then published, withdrawn stays on record
 *
 * And fields on existing collections:
 *
 *   hoa_organizations   fiscal_year_start_month (integer 1-12, default 1)
 *   ai_doc_chunks       audience (owners | board, default owners); source_collection
 *                       gains the choice `hoa_financial_reports`
 *
 * Additive only: nothing is dropped, renamed or rewritten. Existing ai_doc_chunks
 * rows take the default `owners`, which is what governance and documents are.
 * The finance level is not a field: it is modules.finance_level.
 *
 * No permissions here: no Directus policy reads or writes hoa_financial_reports.
 * Every read and write is a route under /api/org with the app's token, so it
 * stays at permission level none. App-token creates are authored as the token's
 * user, so a create route sets user_created in a second write.
 *
 * Run with: pnpm create:financial-reports   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           directus_files, finance_funds, ai_doc_chunks.
 * Idempotent: everything is created only when absent.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const REPORT_TYPES = ["balance_sheet", "income_statement", "budget", "budget_vs_actual", "reserve_study", "audit", "tax_return", "bank_statement", "other"] as const;
const REPORT_SOURCES = ["manager", "bookkeeper", "board", "bank"] as const;
const REPORT_STATUSES = ["draft", "published", "withdrawn"] as const;
const AUDIENCES = ["owners", "board"] as const;
const MAX_TITLE_LENGTH = 160;

const would = (what: string) => console.log(`   🔎 would ${what}`);

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`HTTP ${response.status}: ${error}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

/** Collections created in this run, so a dry run knows their fields are new too. */
const plannedCollections = new Set<string>();

async function requireCollection(collection: string, script: string): Promise<void> {
  if (!(await exists(`/collections/${collection}`))) {
    throw new Error(`${collection} does not exist. Run ${script} first.`);
  }
}

async function createCollection(collection: string, meta: Record<string, any>): Promise<void> {
  if (await exists(`/collections/${collection}`)) {
    console.log(`   ⏭️  Collection ${collection} already exists, skipping`);
    return;
  }
  plannedCollections.add(collection);
  if (DRY_RUN) return would(`create collection ${collection}`);
  await directusFetch("/collections", {
    method: "POST",
    body: JSON.stringify({
      collection,
      meta,
      schema: { name: collection },
      fields: [
        { field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } },
      ],
    }),
  });
  console.log(`   ✅ Created collection: ${collection}`);
}

async function createField(collection: string, field: string, config: Record<string, any>): Promise<void> {
  if (!plannedCollections.has(collection) && (await exists(`/fields/${collection}/${field}`))) {
    console.log(`   ⏭️  ${collection}.${field} already exists, skipping`);
    return;
  }
  if (DRY_RUN) return would(`create field ${collection}.${field} (${config.type})`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  console.log(`   ✅ Created field: ${collection}.${field}`);
}

async function createRelation(config: { collection: string; field: string; related_collection: string; meta?: any; schema?: any }): Promise<void> {
  const { collection, field, related_collection } = config;
  if (!plannedCollections.has(collection) && (await exists(`/relations/${collection}/${field}`))) {
    console.log(`   ⏭️  Relation ${collection}.${field} already exists, skipping`);
    return;
  }
  if (DRY_RUN) return would(`relate ${collection}.${field} → ${related_collection} (${config.schema?.on_delete ?? "NO ACTION"})`);
  await directusFetch("/relations", { method: "POST", body: JSON.stringify(config) });
  console.log(`   ✅ Related ${collection}.${field} → ${related_collection}`);
}

const dropdown = (choices: { text: string; value: string }[], extra: Record<string, any> = {}) => ({
  interface: "select-dropdown",
  options: { choices },
  display: "labels",
  width: "half",
  ...extra,
});

const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
const choicesOf = (values: readonly string[]) => values.map((v) => ({ text: words(v), value: v }));

/** A required M2O column plus its relation. */
async function addRef(collection: string, field: string, related: string, onDelete: string, opts: { required?: boolean; note?: string; template?: string } = {}): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: !opts.required },
    meta: {
      interface: "select-dropdown-m2o",
      width: "half",
      display: "related-values",
      ...(opts.template ? { display_options: { template: opts.template } } : {}),
      ...(opts.required ? { required: true } : {}),
      ...(opts.note ? { note: opts.note } : {}),
    },
  });
  await createRelation({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } });
}

async function addUserRef(collection: string, field: string, special: string[] | null, note?: string): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { ...(special ? { special, readonly: true, hidden: true } : {}), interface: "select-dropdown-m2o", display: "user", width: "half", ...(note ? { note } : {}) },
  });
  await createRelation({ collection, field, related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
}

const addDateCreated = (collection: string) =>
  createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
const addDateUpdated = (collection: string) =>
  createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });

// ── hoa_financial_reports ───────────────────────────────────────────────────

async function createReports(): Promise<void> {
  const c = "hoa_financial_reports";
  console.log(`\n📊 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "request_quote",
    note: "A published financial report file (budget, statement, reserve study, audit). Read and written only through /api/org/financial-reports.",
    display_template: "{{title}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await createField(c, "title", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_TITLE_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: `Defaults from type and period. At most ${MAX_TITLE_LENGTH} characters.` },
  });
  await createField(c, "report_type", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(REPORT_TYPES), { required: true }),
  });
  await createField(c, "period_start", {
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "Null for a point-in-time report such as a balance sheet." },
  });
  await createField(c, "period_end", {
    type: "date",
    schema: { is_nullable: false },
    meta: { interface: "datetime", required: true, width: "half" },
  });
  await createField(c, "fiscal_year", {
    type: "integer",
    schema: { is_nullable: false },
    meta: { interface: "input", required: true, width: "half", note: "The year the fiscal year ends in. Written by the route from period_end and the organization's start month." },
  });
  await addRef(c, "file", "directus_files", "RESTRICT", { required: true, note: "Marked record-financial-report, in records/financial-reports." });
  await createField(c, "source", {
    type: "string",
    schema: { is_nullable: false, default_value: "board" },
    meta: dropdown(choicesOf(REPORT_SOURCES), { note: "Labels \"from your bookkeeper\"." }),
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "draft" },
    meta: dropdown(choicesOf(REPORT_STATUSES), { note: "Withdrawn stays on record; only drafts delete." }),
  });
  await createField(c, "audience", {
    type: "string",
    schema: { is_nullable: false, default_value: "owners" },
    meta: dropdown(choicesOf(AUDIENCES), { note: "Owners: every member. Board: board seats, admins and managers with the documents grant." }),
  });
  await addRef(c, "fund", "finance_funds", "SET NULL", { note: "A reserve study's fund; shown only at Track.", template: "{{name}}" });
  await createField(c, "notes", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", width: "full" },
  });
  await createField(c, "published_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
  await addUserRef(c, "published_by", null);
  // App-token creates are authored as the token's user: the create route sets the author in a second write.
  await addUserRef(c, "user_created", ["user-created"]);
  await addDateCreated(c);
  await addUserRef(c, "user_updated", ["user-updated"]);
  await addDateUpdated(c);
}

// ── hoa_organizations and ai_doc_chunks ─────────────────────────────────────

async function extendExisting(): Promise<void> {
  console.log("\n📁 hoa_organizations");
  await createField("hoa_organizations", "fiscal_year_start_month", {
    type: "integer",
    schema: { is_nullable: true, default_value: 1 },
    meta: { interface: "input", width: "half", options: { min: 1, max: 12 }, note: "Month (1-12) the fiscal year starts in. 1 is a calendar year." },
  });

  console.log("\n📁 ai_doc_chunks");
  await createField("ai_doc_chunks", "audience", {
    type: "string",
    schema: { is_nullable: true, default_value: "owners" },
    meta: dropdown(choicesOf(AUDIENCES), { note: "Who may be answered from this chunk. Existing rows read as owners." }),
  });
  const chunks = await directusFetch("/items/ai_doc_chunks?limit=1&meta=total_count&fields=id");
  console.log(`   ai_doc_chunks has ${chunks?.meta?.total_count ?? "?"} existing row(s); they take the default \`owners\` (no row is rewritten by this script).`);

  // source_collection is a plain string column with a dropdown in its meta:
  // widen the dropdown's choices, leaving the column and every row untouched.
  const field = await directusFetch("/fields/ai_doc_chunks/source_collection");
  const current: { text: string; value: string }[] = field?.data?.meta?.options?.choices ?? [];
  if (current.some((choice) => choice.value === "hoa_financial_reports")) {
    console.log("   ⏭️  ai_doc_chunks.source_collection already offers `hoa_financial_reports`, skipping");
  } else if (DRY_RUN) {
    would(`add choice \`hoa_financial_reports\` to ai_doc_chunks.source_collection (now: ${current.map((c) => c.value).join(", ") || "no dropdown choices"})`);
  } else {
    const choices = [...current, { text: "Financial report (published file)", value: "hoa_financial_reports" }];
    await directusFetch("/fields/ai_doc_chunks/source_collection", {
      method: "PATCH",
      body: JSON.stringify({ meta: { options: { ...(field?.data?.meta?.options ?? {}), choices } } }),
    });
    console.log("   ✅ Added `hoa_financial_reports` to ai_doc_chunks.source_collection");
  }
}

async function main(): Promise<void> {
  console.log(`🚀 Financial reports${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  for (const collection of ["hoa_organizations", "finance_funds", "ai_doc_chunks"]) {
    await requireCollection(collection, "its setup script");
  }
  await createReports();
  await extendExisting();
  console.log("\n🌱 Seeds: none.");
  console.log("🔐 Permissions: none. No policy reads or writes hoa_financial_reports.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
