/**
 * Payment options (docs/spec-payment-options.md §2): pay-to accounts, "I've
 * sent it" notices, another system's ledger, the community's setup, and the
 * fields Track T (funds and transfers) needs.
 *
 *   pay_to_accounts   where an offline payment is sent
 *   payment_notices   a member's "I've sent it"
 *   external_ledger   balances and payments imported from another system
 *
 * And fields on hoa_organizations, finance_funds, fund_transfers, plus two
 * choices: payment_transactions.method `zelle`, convenience_fee_payer
 * `owner_card`.
 *
 * Additive only. No permission is created or changed: every new collection
 * stays at permission level none, and every new field on the three extended
 * collections is written only by server routes. The script warns when the HOA
 * Admin policy's update permission on one of them names `*`.
 *
 * DIFFERS FROM OLDER SCRIPTS: it is a dry run unless --apply is passed.
 *
 * Run with: pnpm add:payment-options            (dry run)
 *           pnpm add:payment-options --apply    (writes)
 * Then:     pnpm generate:types && pnpm snapshot:layout
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: everything is created only when absent.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const would = (what: string) => console.log(`   🔎 would ${what}`);
const skip = (what: string) => console.log(`   ⏭️  ${what} already exists, skipping`);

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch (e: any) {
    // Directus answers 403 for a collection or field that is not there. Any
    // other failure must stop the run rather than read as "absent".
    if (/^HTTP (403|404)/.test(e?.message ?? "")) return false;
    throw e;
  }
}

/** Collections created in this run, so a dry run knows their fields are new too. */
const plannedCollections = new Set<string>();

async function createCollection(collection: string, meta: Record<string, any>): Promise<void> {
  if (await exists(`/collections/${collection}`)) return skip(`Collection ${collection}`);
  plannedCollections.add(collection);
  if (!APPLY) return would(`create collection ${collection}`);
  await directusFetch("/collections", {
    method: "POST",
    body: JSON.stringify({
      collection,
      meta,
      schema: { name: collection },
      fields: [{ field: "id", type: "uuid", meta: { hidden: true, readonly: true, interface: "input", special: ["uuid"] }, schema: { is_primary_key: true, has_auto_increment: false } }],
    }),
  });
  console.log(`   ✅ Created collection: ${collection}`);
}

async function createField(collection: string, field: string, config: Record<string, any>): Promise<void> {
  if (!plannedCollections.has(collection) && (await exists(`/fields/${collection}/${field}`))) return skip(`${collection}.${field}`);
  if (!APPLY) return would(`create field ${collection}.${field} (${config.type})`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  console.log(`   ✅ Created field: ${collection}.${field}`);
}

async function createRelation(collection: string, field: string, related: string, onDelete: string): Promise<void> {
  if (!plannedCollections.has(collection) && (await exists(`/relations/${collection}/${field}`))) return skip(`Relation ${collection}.${field}`);
  if (!APPLY) return would(`relate ${collection}.${field} → ${related} (${onDelete})`);
  await directusFetch("/relations", {
    method: "POST",
    body: JSON.stringify({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } }),
  });
  console.log(`   ✅ Related ${collection}.${field} → ${related}`);
}

const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");

const string = (name: number, extra: { required?: boolean; default?: string; unique?: boolean; note?: string } = {}) => ({
  type: "string",
  schema: {
    is_nullable: !extra.required,
    max_length: name,
    ...(extra.default !== undefined ? { default_value: extra.default } : {}),
    ...(extra.unique ? { is_unique: true } : {}),
  },
  meta: { interface: "input", width: "half", ...(extra.required ? { required: true } : {}), ...(extra.note ? { note: extra.note } : {}) },
});

const choice = (values: readonly string[], extra: { required?: boolean; default?: string; note?: string } = {}) => ({
  type: "string",
  schema: { is_nullable: !extra.required && extra.default === undefined, ...(extra.default !== undefined ? { default_value: extra.default } : {}) },
  meta: {
    interface: "select-dropdown",
    options: { choices: values.map((v) => ({ text: words(v), value: v })) },
    display: "labels",
    width: "half",
    ...(extra.required ? { required: true } : {}),
    ...(extra.note ? { note: extra.note } : {}),
  },
});

const bool = (note: string) => ({
  type: "boolean",
  schema: { is_nullable: false, default_value: false },
  meta: { interface: "boolean", width: "half", special: ["cast-boolean"], note },
});

const json = (note: string) => ({
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note },
});

const money = (note: string, required = false) => ({
  type: "decimal",
  schema: { is_nullable: !required, numeric_precision: 12, numeric_scale: 2 },
  meta: { interface: "input", width: "half", note, ...(required ? { required: true } : {}) },
});

const day = (note: string, required = false) => ({
  type: "date",
  schema: { is_nullable: !required },
  meta: { interface: "datetime", width: "half", note, ...(required ? { required: true } : {}) },
});

const stamp = (note: string) => ({ type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", width: "half", note } });

async function addRef(collection: string, field: string, related: string, onDelete: "CASCADE" | "SET NULL", opts: { required?: boolean; note?: string } = {}): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: !opts.required },
    meta: {
      interface: "select-dropdown-m2o",
      width: "half",
      display: "related-values",
      ...(opts.required ? { required: true } : {}),
      ...(opts.note ? { note: opts.note } : {}),
    },
  });
  await createRelation(collection, field, related, onDelete);
}

const addDateCreated = (c: string) => createField(c, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
const addDateUpdated = (c: string) => createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });

const collectionMeta = (c: string, icon: string, note: string) => ({ collection: c, icon, note, hidden: true });

// ── pay_to_accounts ─────────────────────────────────────────────────────────

async function createPayTo(): Promise<void> {
  const c = "pay_to_accounts";
  console.log(`\n📮 ${c}`);
  await createCollection(c, collectionMeta(c, "mail", "Where members send offline payments. Read and written only through /api/org/money."));
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true });
  await createField(c, "name", string(80, { required: true, note: "Staff only; members never see it." }));
  await addRef(c, "bank_account", "bank_accounts", "SET NULL", { note: "The same account in the bank feed." });
  await createField(c, "is_default", bool("Exactly one among active rows (checked by the route)."));
  await createField(c, "zelle_address", string(120, { note: "An email address or US phone number." }));
  await createField(c, "zelle_name", string(120, { note: "The name the bank shows." }));
  await addRef(c, "zelle_qr", "directus_files", "SET NULL", { note: "The bank's own code image; never drawn by us." });
  await createField(c, "check_payee", string(120));
  await createField(c, "check_address", string(300, { note: "Lines separated by newlines." }));
  await createField(c, "check_dropbox", string(200));
  await createField(c, "bill_pay_reference", string(80, { note: "The account reference to quote in bank bill pay." }));
  await createField(c, "memo", string(80, { note: "Empty reads Unit {unit}." }));
  await createField(c, "status", choice(["active", "archived"], { default: "active" }));
  await createField(c, "details_changed_at", stamp("Set when a detail members send money by changes."));
  await addRef(c, "details_changed_by", "directus_users", "SET NULL");
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", hidden: true } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── payment_notices ─────────────────────────────────────────────────────────

async function createNotices(): Promise<void> {
  const c = "payment_notices";
  console.log(`\n✉️  ${c}`);
  await createCollection(c, collectionMeta(c, "send", "A member saying a payment is on its way. Never a payment. Read and written only through /api/org/money."));
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true });
  await addRef(c, "member", "hoa_members", "SET NULL", { note: "Whose bill." });
  await addRef(c, "unit", "hoa_units", "SET NULL");
  await addRef(c, "pay_to", "pay_to_accounts", "SET NULL", { note: "Where they sent it." });
  await createField(c, "method", choice(["zelle", "check", "bill_pay", "wire", "other"], { required: true }));
  await createField(c, "amount", money("Greater than zero (checked by the route).", true));
  await createField(c, "sent_on", day("Not in the future, not over 60 days back.", true));
  await createField(c, "reference", string(80, { note: "Confirmation or check number." }));
  await createField(c, "status", choice(["open", "matched", "withdrawn", "dismissed"], { default: "open" }));
  await addRef(c, "transaction", "payment_transactions", "SET NULL", { note: "Set when matched." });
  await addRef(c, "settled_by", "directus_users", "SET NULL");
  await createField(c, "settled_at", stamp("When it was matched, withdrawn or dismissed."));
  await createField(c, "client_key", string(120, { required: true, unique: true, note: "notice:<uuid>, the replay key." }));
  await addRef(c, "created_by", "directus_users", "SET NULL", { note: "Set in a second write (the app token is user_created)." });
  await addDateCreated(c);
}

// ── external_ledger ─────────────────────────────────────────────────────────

async function createExternalLedger(): Promise<void> {
  const c = "external_ledger";
  console.log(`\n📒 ${c}`);
  await createCollection(c, collectionMeta(c, "receipt_long", "Another system's balances and payments, from imported files. Read-only copies; never charges, never allocations."));
  await addRef(c, "organization", "hoa_organizations", "CASCADE", { required: true });
  await createField(c, "kind", choice(["balance", "payment"], { required: true }));
  await addRef(c, "unit", "hoa_units", "SET NULL");
  await createField(c, "unit_number", string(40, { required: true, note: "As in the file." }));
  await addRef(c, "member", "hoa_members", "SET NULL", { note: "Billed for the unit on that day." });
  await createField(c, "day", day("Balance: as of. Payment: received.", true));
  await createField(c, "amount", money("Balance: signed, positive is owed. Payment: positive.", true));
  await createField(c, "past_due", money("Balance rows, when the file has it."));
  await createField(c, "method", string(40, { note: "Payment rows." }));
  await createField(c, "reference", string(80));
  await createField(c, "import_id", string(40, { required: true, note: "One uuid per file." }));
  await createField(c, "dedupe_key", string(255, { required: true, unique: true }));
  await addRef(c, "imported_by", "directus_users", "SET NULL");
  await addDateCreated(c);
}

// ── fields on existing collections ──────────────────────────────────────────

async function extendOrganizations(): Promise<void> {
  const c = "hoa_organizations";
  console.log(`\n🏢 ${c}`);
  await createField(c, "payment_setup", choice(["hoa_connect", "quickbooks_app_bills", "quickbooks_bookkeeper_bills", "other_system"], { note: "Empty reads HOA Connect and not chosen yet. Written only by server routes." }));
  await createField(c, "payment_options", json("Which ways to pay are on. Written only by server routes."));
  await createField(c, "payment_setup_next", json("A prepared setup change: { to, start, by, at }."));
  await createField(c, "payment_setup_history", json("[{ from, to, start, by, at, posted, asked }]"));
}

/** Add one choice to an existing dropdown, keeping the rest. Choices meta only. */
async function addChoice(collection: string, field: string, value: string, after: string | null): Promise<void> {
  if (!(await exists(`/fields/${collection}/${field}`))) {
    console.log(`   ⚠️  ${collection}.${field} is missing; run its setup script first.`);
    return;
  }
  const current = (await directusFetch(`/fields/${collection}/${field}`))?.data;
  const choices: { text: string; value: string }[] = current?.meta?.options?.choices ?? [];
  if (choices.some((c) => c.value === value)) return skip(`Choice ${collection}.${field} = ${value}`);
  if (!APPLY) return would(`add choice ${value} to ${collection}.${field}`);
  const at = after ? choices.findIndex((c) => c.value === after) + 1 : 0;
  const next = [...choices];
  next.splice(at > 0 ? at : next.length, 0, { text: words(value), value });
  await directusFetch(`/fields/${collection}/${field}`, {
    method: "PATCH",
    body: JSON.stringify({ meta: { options: { ...(current?.meta?.options ?? {}), choices: next } } }),
  });
  console.log(`   ✅ Added choice ${value} to ${collection}.${field}`);
}

async function addChoices(): Promise<void> {
  console.log("\n🔘 choices");
  await addChoice("payment_transactions", "method", "zelle", "check");
  await addChoice("hoa_organizations", "convenience_fee_payer", "owner_card", null);
}

async function extendFunds(): Promise<void> {
  const c = "finance_funds";
  console.log(`\n💰 ${c}`);
  await addRef(c, "pay_to", "pay_to_accounts", "SET NULL", { note: "Empty: the default pay-to account." });
  await createField(c, "sirs", bool("Holds structural-integrity reserve money (718.112(2)(g))."));
  await createField(c, "shares_operating_account", bool("The board chose that this reserve shares Operating's bank account."));
  await createField(c, "assessment_notice", json("{ sent_on, how }"));
  await createField(c, "close_out", json('{ kind: "return" | "credit", cents, meeting, decided_on, by, at }'));
}

async function extendTransfers(): Promise<void> {
  const c = "fund_transfers";
  console.log(`\n🔁 ${c}`);
  await createField(c, "vote", json("{ meeting, held_on, result, document }"));
  await createField(c, "is_loan", bool("A loan between funds."));
  await createField(c, "repay_by", day("Required when the transfer is a loan (checked by the route)."));
  await addRef(c, "repays", "fund_transfers", "SET NULL", { note: "The loan this transfer pays back." });
}

// ── permissions (read only) ─────────────────────────────────────────────────

async function checkAdminWrites(): Promise<void> {
  console.log("\n🔐 Permissions (read only; none are created or changed)");
  for (const collection of ["hoa_organizations", "finance_funds", "fund_transfers"]) {
    const rows = (
      await directusFetch(
        `/permissions?filter[collection][_eq]=${collection}&filter[action][_eq]=update&fields=fields,policy.name&limit=-1`,
      )
    )?.data as { fields?: string[] | string | null; policy?: { name?: string } | null }[] | undefined;
    const wide = (rows ?? []).filter((r) => r.policy?.name === "HOA Admin" && [r.fields ?? []].flat().join(",").split(",").includes("*"));
    if (wide.length) console.log(`   ⚠️  Policy "HOA Admin" may update every field of ${collection} (fields: *). The new fields there are meant for server routes only. Nothing was changed.`);
    else console.log(`   ✅ HOA Admin's update permission on ${collection} does not name *`);
  }
}

async function main(): Promise<void> {
  console.log(`🚀 Payment options${APPLY ? "" : " (dry run; pass --apply to write)"}`);
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  for (const collection of ["hoa_organizations", "payment_transactions", "bank_accounts", "finance_funds", "fund_transfers"]) {
    if (!(await exists(`/collections/${collection}`))) throw new Error(`${collection} does not exist. Run its setup script first.`);
  }
  await createPayTo();
  await createNotices();
  await createExternalLedger();
  await extendOrganizations();
  await addChoices();
  await extendFunds();
  await extendTransfers();
  await checkAdminWrites();
  console.log("\n🌱 Seeds: none.");
  console.log(APPLY ? "\n✅ Done. Next: pnpm generate:types && pnpm snapshot:layout, then set PAYMENT_OPTIONS=1." : "\n✅ Dry run complete. Nothing was written.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
