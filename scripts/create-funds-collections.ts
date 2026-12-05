/**
 * Funds and allocation (docs/spec-funds.md §2, "Records"): fund tagging, not
 * fund accounting.
 *
 *   finance_funds        one row per fund per community (operating, reserve,
 *                        special assessment, other), with its opening balance
 *   payment_allocations  append-only: where each payment dollar went (which
 *                        charge, which fund), credits and refunds
 *   fund_transfers       money moved between funds, proposed then approved
 *
 * And fields on existing collections:
 *
 *   payment_requests / payment_schedules / payment_expenses   fund (M2O, SET NULL)
 *   money_approvals                                           transfer (M2O), kind gains `transfer`
 *   hoa_organizations                                         allocation_order
 *
 * Seeds an Operating fund (copying the org's opening balance and date) and a
 * Reserve fund for each organization that lacks them. Every organization on
 * the instance is test data, so there is no backfill of existing charges.
 *
 * No permissions here: no Directus policy reads or writes the new collections.
 * Every read and write is a route under /api/org with the app's token, so they
 * stay at permission level none. App-token creates are authored as the token's
 * user, so a create route sets user_created in a second write. Admin's existing
 * full access already covers the new `fund` field on payment_requests,
 * payment_schedules and payment_expenses.
 *
 * Uniqueness the fields API cannot declare (two-column keys) is the writing
 * route's check: one `payment` allocation per (transaction, payment_request),
 * one `refund` allocation per (refund_ref, payment_request), one active fund
 * name per organization, exactly one operating fund per organization.
 *
 * Also reports whether payment_transactions.stripe_payment_intent_id is unique
 * on this instance (documented in docs/DIRECTUS_PAYMENT_COLLECTIONS.md, in no
 * script). Read only; it changes nothing.
 *
 * Run with: pnpm create:funds   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           payment_requests, payment_schedules, payment_expenses,
 *           payment_transactions, money_approvals, hoa_projects.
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

const FUND_KINDS = ["operating", "reserve", "special_assessment", "other"] as const;
const FUND_STATUSES = ["active", "closed"] as const;
const ALLOCATION_KINDS = ["payment", "credit", "credit_applied", "refund"] as const;
const TRANSFER_STATUSES = ["proposed", "approved", "rejected", "done", "void"] as const;
const APPROVAL_KINDS = ["spend", "void", "waive", "move", "transfer"] as const;
const ALLOCATION_ORDERS = ["due_date_then_type"] as const;
const MAX_FUND_NAME_LENGTH = 80;
const MAX_REFERENCE_LENGTH = 80;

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

const money = (note?: string) => ({
  type: "decimal",
  schema: { numeric_precision: 12, numeric_scale: 2 },
  meta: { interface: "input", width: "half", options: { iconLeft: "attach_money" }, ...(note ? { note } : {}) },
});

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

// ── finance_funds ───────────────────────────────────────────────────────────

async function createFunds(): Promise<void> {
  const c = "finance_funds";
  console.log(`\n🏦 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "savings",
    note: "A fund: a named pot an HOA's money is tagged to. Read and written only through /api/org/funds.",
    display_template: "{{name}}",
    sort_field: "sort",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await createField(c, "name", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_FUND_NAME_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: `Unique per organization among active funds (checked by the route). At most ${MAX_FUND_NAME_LENGTH} characters.` },
  });
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(FUND_KINDS), { required: true, note: "Exactly one operating fund per organization (checked by the route)." }),
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "active" },
    meta: dropdown(choicesOf(FUND_STATUSES), { note: "Closed: no new charges, schedules or expenses." }),
  });
  await createField(c, "opening_balance", { ...money("May be negative."), schema: { numeric_precision: 12, numeric_scale: 2, default_value: 0 } });
  await createField(c, "opening_balance_date", {
    type: "date",
    schema: { is_nullable: true },
    meta: { interface: "datetime", width: "half", note: "Rows dated before it are inside the balance." },
  });
  await createField(c, "owner_visible", {
    type: "boolean",
    schema: { is_nullable: false, default_value: true },
    meta: { interface: "boolean", width: "half", note: "Owners see this fund's balance, target and transfers (Q1: true by default)." },
  });
  await createField(c, "purpose", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", width: "full", note: "One owner-facing sentence." },
  });
  await createField(c, "target_amount", { ...money("Reserve goal or special-assessment total.") });
  await addRef(c, "project", "hoa_projects", "SET NULL", { template: "{{title}}" });
  await createField(c, "sort", { type: "integer", meta: { interface: "input", hidden: true } });
  await createField(c, "closed_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", readonly: true, width: "half" } });
  await addUserRef(c, "closed_by", null);
  // App-token creates are authored as the token's user: the create route sets the author in a second write.
  await addUserRef(c, "user_created", ["user-created"]);
  await addDateCreated(c);
  await addUserRef(c, "user_updated", ["user-updated"]);
  await addDateUpdated(c);
}

// ── fund on charges, schedules and expenses ─────────────────────────────────

async function addFundFields(): Promise<void> {
  console.log("\n🏷️  fund on payment_requests, payment_schedules, payment_expenses");
  for (const collection of ["payment_requests", "payment_schedules", "payment_expenses"]) {
    await addRef(collection, "fund", "finance_funds", "SET NULL", { note: "Null reads as the organization's operating fund.", template: "{{name}}" });
  }
}

// ── payment_allocations ─────────────────────────────────────────────────────

async function createAllocations(): Promise<void> {
  const c = "payment_allocations";
  console.log(`\n🧾 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "call_split",
    note: "Append-only: where each payment dollar went. A correction is a new row. Written only by the payment and refund paths.",
    display_template: "{{kind}} {{amount}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "transaction", "payment_transactions", "CASCADE", { required: true });
  await addRef(c, "payment_request", "payment_requests", "SET NULL", { note: "Null for credit rows.", template: "{{title}}" });
  await addRef(c, "fund", "finance_funds", "RESTRICT", { required: true, note: "Resolved at write time, never null.", template: "{{name}}" });
  await addRef(c, "member", "hoa_members", "SET NULL", { note: "Denormalized, for credits and statements.", template: "{{first_name}} {{last_name}}" });
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(ALLOCATION_KINDS), { required: true, note: "Credits are allocation kinds, not their own table (Q3)." }),
  });
  await createField(c, "amount", {
    ...money("Negative for refund rows and for the credit side of credit_applied."),
    meta: { ...money().meta, required: true, note: "Negative for refund rows and for the credit side of credit_applied." },
    schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 },
  });
  await createField(c, "date", {
    type: "date",
    schema: { is_nullable: false },
    meta: { interface: "datetime", required: true, width: "half", note: "The transaction's date (refund: the refund's date)." },
  });
  await createField(c, "refund_ref", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_REFERENCE_LENGTH },
    meta: { interface: "input", width: "half", note: "Refund rows: the Stripe charge id and refunded-to-date amount. Replay key with payment_request." },
  });
  await addDateCreated(c);
}

// ── fund_transfers ──────────────────────────────────────────────────────────

async function createTransfers(): Promise<void> {
  const c = "fund_transfers";
  console.log(`\n🔁 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "swap_horiz",
    note: "Money moved between two funds of one organization. Read and written only through /api/org/funds/transfers.",
    display_template: "{{amount}} {{status}}",
    hidden: true,
  });
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true, template: "{{name}}" });
  await addRef(c, "from_fund", "finance_funds", "RESTRICT", { required: true, template: "{{name}}" });
  await addRef(c, "to_fund", "finance_funds", "RESTRICT", { required: true, note: "Different from from_fund, same organization (checked by the route).", template: "{{name}}" });
  await createField(c, "amount", { ...money("Greater than zero."), meta: { ...money().meta, required: true, note: "Greater than zero." }, schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 2 } });
  await createField(c, "date", { type: "date", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note: "Set when done." } });
  await createField(c, "reason", {
    type: "text",
    schema: { is_nullable: false },
    meta: { interface: "input-multiline", required: true, width: "full" },
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "proposed" },
    meta: dropdown(choicesOf(TRANSFER_STATUSES), { required: true }),
  });
  await addRef(c, "approval", "money_approvals", "SET NULL");
  await createField(c, "reference", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_REFERENCE_LENGTH },
    meta: { interface: "input", width: "half", note: "Bank reference when done." },
  });
  await addUserRef(c, "proposed_by", null);
  await addUserRef(c, "done_by", null);
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── money_approvals and hoa_organizations ───────────────────────────────────

async function extendExisting(): Promise<void> {
  console.log("\n📁 money_approvals");
  // `kind` is a plain string column with a dropdown in its meta: widen the
  // dropdown's choices, leaving the column and every existing row untouched.
  const kind = await directusFetch("/fields/money_approvals/kind");
  const current: { text: string; value: string }[] = kind?.data?.meta?.options?.choices ?? [];
  if (current.some((choice) => choice.value === "transfer")) {
    console.log("   ⏭️  money_approvals.kind already offers `transfer`, skipping");
  } else if (DRY_RUN) {
    would(`add choice \`transfer\` to money_approvals.kind (now: ${current.map((c) => c.value).join(", ") || "no dropdown choices"})`);
  } else {
    const choices = current.length ? [...current, { text: "Transfer", value: "transfer" }] : choicesOf(APPROVAL_KINDS);
    await directusFetch("/fields/money_approvals/kind", {
      method: "PATCH",
      body: JSON.stringify({ meta: { options: { ...(kind?.data?.meta?.options ?? {}), choices } } }),
    });
    console.log("   ✅ Added `transfer` to money_approvals.kind");
  }
  await addRef("money_approvals", "transfer", "fund_transfers", "SET NULL", { note: "The fund transfer, for transfer." });

  console.log("\n📁 hoa_organizations");
  await createField("hoa_organizations", "allocation_order", {
    type: "string",
    schema: { is_nullable: true, default_value: ALLOCATION_ORDERS[0] },
    meta: dropdown(choicesOf(ALLOCATION_ORDERS), { note: "How a payment is applied across open charges. No settings UI in Phase 1 (Q2)." }),
  });
}

// ── seeds ───────────────────────────────────────────────────────────────────

async function seedFunds(): Promise<void> {
  console.log("\n🌱 Seeding Operating and Reserve funds");
  // The org opening-balance fields go once Q10's drop is approved: read only
  // those still on the instance (Directus refuses a request naming a missing
  // field); without them Operating opens at 0.
  const orgFields = ["id", "name"];
  for (const f of ["opening_balance", "opening_balance_date"]) {
    if (await exists(`/fields/hoa_organizations/${f}`)) orgFields.push(f);
  }
  const orgs: { id: string; name: string; opening_balance?: number | string | null; opening_balance_date?: string | null }[] =
    (await directusFetch(`/items/hoa_organizations?limit=-1&fields=${orgFields.join(",")}`))?.data ?? [];
  const fundsExist = !plannedCollections.has("finance_funds") && (await exists("/collections/finance_funds"));
  const have = new Map<string, Set<string>>();
  if (fundsExist) {
    const rows: { organization: string; kind: string }[] =
      (await directusFetch("/items/finance_funds?limit=-1&fields=organization,kind&filter[kind][_in]=operating,reserve"))?.data ?? [];
    for (const row of rows) have.set(row.organization, (have.get(row.organization) ?? new Set()).add(row.kind));
  }
  let planned = 0;
  for (const org of orgs) {
    const kinds = have.get(org.id) ?? new Set<string>();
    const rows: Record<string, any>[] = [];
    if (!kinds.has("operating")) {
      rows.push({
        organization: org.id,
        name: "Operating",
        kind: "operating",
        status: "active",
        owner_visible: true,
        opening_balance: Number(org.opening_balance ?? 0) || 0,
        opening_balance_date: org.opening_balance_date ?? null,
        sort: 0,
      });
    }
    if (!kinds.has("reserve")) {
      rows.push({ organization: org.id, name: "Reserve", kind: "reserve", status: "active", owner_visible: true, opening_balance: 0, sort: 1 });
    }
    if (!rows.length) {
      console.log(`   ⏭️  ${org.name}: already has Operating and Reserve`);
      continue;
    }
    planned += rows.length;
    if (DRY_RUN) {
      would(`seed ${rows.map((r) => r.name).join(" + ")} for ${org.name}${rows[0].kind === "operating" ? ` (Operating opening balance ${rows[0].opening_balance}, ${rows[0].opening_balance_date ?? "no date"})` : ""}`);
      continue;
    }
    for (const row of rows) {
      const created = await directusFetch("/items/finance_funds", { method: "POST", body: JSON.stringify(row) });
      console.log(`   ✅ ${org.name}: created ${row.name} (${created?.data?.id})`);
    }
  }
  console.log(`   ${orgs.length} organization(s); ${planned} fund row(s) ${DRY_RUN ? "would be" : "were"} created`);
}

// ── read-only finding ───────────────────────────────────────────────────────

async function reportIntentUniqueness(): Promise<void> {
  console.log("\n🔍 payment_transactions.stripe_payment_intent_id");
  const field = await directusFetch("/fields/payment_transactions/stripe_payment_intent_id");
  const unique = field?.data?.schema?.is_unique === true;
  console.log(`FINDING: payment_transactions.stripe_payment_intent_id is ${unique ? "UNIQUE" : "NOT unique"} on this instance (schema.is_unique=${field?.data?.schema?.is_unique}).`);
  if (!unique) console.log("   The webhook and record.post.ts therefore cannot rely on the database to reject a duplicate intent id.");
}

async function main(): Promise<void> {
  console.log(`🚀 Funds and allocation${DRY_RUN ? " (dry run)" : ""}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  for (const collection of ["hoa_organizations", "hoa_projects", "hoa_members", "payment_requests", "payment_schedules", "payment_expenses", "payment_transactions", "money_approvals"]) {
    await requireCollection(collection, "its setup script");
  }
  await createFunds();
  await addFundFields();
  await createAllocations();
  await createTransfers();
  await extendExisting();
  await seedFunds();
  await reportIntentUniqueness();
  console.log("\n🔐 Permissions: none. No policy reads or writes finance_funds, payment_allocations or fund_transfers.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
