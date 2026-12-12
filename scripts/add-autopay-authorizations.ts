/**
 * The autopay authorization record (docs/spec-payments-owner.md §4.7, D-7,
 * package 2.3). Reg E 1005.13 asks for evidence of each authorization for two
 * years; `payment_methods` holds only the latest one, so turning autopay off and
 * on again overwrote it.
 *
 *   autopay_authorizations (new)  one row per agreement: who (and their name,
 *                                 so a deleted member still reads), which method
 *                                 (and its name, so a removed method still reads),
 *                                 scope, monthly ceiling, the exact words and
 *                                 their version, when it began and ended
 *
 * No Directus policy: only the app's token reads or writes it. Additive only.
 * `member` and `payment_method` are SET NULL, never CASCADE: the record
 * outlives both.
 *
 * Run with: pnpm add:autopay-authorizations           (dry run: reports only)
 *           pnpm add:autopay-authorizations --apply   (writes the schema)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). Then
 * `pnpm generate:types`, set AUTOPAY_AUTHORIZATIONS=1 (the app neither reads
 * nor writes the collection until then). Idempotent: what exists is skipped.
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

const COLLECTION = "autopay_authorizations";

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

const would = (what: string) => console.log(`   🔎 would ${what}`);
const did = (what: string) => console.log(`   ✅ ${what}`);
const skip = (what: string) => console.log(`   ⏭️  ${what}`);

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

async function ensureCollection(): Promise<void> {
  if (await exists(`/collections/${COLLECTION}`)) return skip(`collection ${COLLECTION} exists`);
  if (!APPLY) return would(`create collection ${COLLECTION}`);
  await directusFetch("/collections", {
    method: "POST",
    body: JSON.stringify({
      collection: COLLECTION,
      meta: {
        collection: COLLECTION,
        icon: "autorenew",
        note: "Autopay authorizations (Reg E 1005.13): one row per agreement, kept after autopay is off. Written only by the app's routes.",
        display_template: "{{member_name}} · {{method_label}} · {{authorized_at}}",
      },
      schema: { name: COLLECTION },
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
  did(`created collection ${COLLECTION}`);
}

async function ensureField(field: string, config: Record<string, unknown>): Promise<void> {
  if (await exists(`/fields/${COLLECTION}/${field}`)) return skip(`${COLLECTION}.${field} exists`);
  if (!APPLY) return would(`create ${COLLECTION}.${field}`);
  await directusFetch(`/fields/${COLLECTION}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  did(`created ${COLLECTION}.${field}`);
}

async function ensureRelation(field: string, related: string, onDelete: "SET NULL" | "CASCADE"): Promise<void> {
  const existing = await directusFetch(`/relations/${COLLECTION}/${field}`).catch(() => null);
  if (existing?.data?.related_collection) return skip(`relation ${COLLECTION}.${field} → ${existing.data.related_collection} exists`);
  if (!APPLY) return would(`relate ${COLLECTION}.${field} → ${related} (${onDelete})`);
  await directusFetch("/relations", {
    method: "POST",
    body: JSON.stringify({ collection: COLLECTION, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } }),
  });
  did(`related ${COLLECTION}.${field} → ${related}`);
}

const choices = (pairs: readonly [string, string][]) => pairs.map(([value, text]) => ({ value, text }));

const m2o = (note: string, template: string, required = false) => ({
  type: "uuid",
  schema: { is_nullable: !required },
  meta: { interface: "select-dropdown-m2o", display: "related-values", display_options: { template }, width: "half", readonly: true, required, note },
});
const text = (note: string, required = true) => ({
  type: "string",
  schema: { is_nullable: !required },
  meta: { interface: "input", width: "half", readonly: true, required, note },
});
const select = (pairs: readonly [string, string][], note: string, required: boolean) => ({
  type: "string",
  schema: { is_nullable: !required },
  meta: { interface: "select-dropdown", display: "labels", width: "half", readonly: true, required, options: { choices: choices(pairs) }, note },
});
const when = (note: string, required: boolean) => ({
  type: "timestamp",
  schema: { is_nullable: !required },
  meta: { interface: "datetime", width: "half", readonly: true, required, note },
});

async function main(): Promise<void> {
  console.log(`🚀 add-autopay-authorizations${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
  console.log(`📡 ${DIRECTUS_URL}`);
  console.log(`\n📁 ${COLLECTION}`);
  await ensureCollection();
  await ensureField("organization", m2o("The community.", "{{name}}", true));
  await ensureRelation("organization", "hoa_organizations", "CASCADE");
  await ensureField("member", m2o("The owner who agreed.", "{{first_name}} {{last_name}}"));
  await ensureRelation("member", "hoa_members", "SET NULL");
  // A snapshot: written once, never updated (`member` is SET NULL).
  await ensureField("member_name", text("Who agreed, as named then. Kept if the member is deleted.", false));
  await ensureField("payment_method", m2o("The method at sign-up.", "{{brand}} {{last4}}"));
  await ensureRelation("payment_method", "payment_methods", "SET NULL");
  await ensureField("method_label", text("The method in words, kept after it is removed."));
  await ensureField("scope", select([["dues", "Dues only"], ["all", "All charges"]], "What autopay may pay.", true));
  await ensureField("ceiling", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 },
    meta: { interface: "input", width: "half", readonly: true, note: "The most autopay may charge in a calendar month. Empty: none." },
  });
  await ensureField("text", {
    type: "text",
    schema: { is_nullable: false },
    meta: { interface: "input-multiline", readonly: true, required: true, note: "The exact words the owner agreed to." },
  });
  await ensureField("text_version", text("Which wording it was."));
  await ensureField("authorized_at", when("When the owner agreed.", true));
  await ensureField("ended_at", when("When it stopped. Empty: in force.", false));
  await ensureField(
    "ended_by",
    select([["owner", "Owner"], ["method_removed", "Method removed"], ["staff", "Staff"], ["member_left", "Member left"]], "Why it stopped.", false),
  );
  await ensureField("livemode", {
    type: "boolean",
    schema: { is_nullable: true },
    meta: { interface: "boolean", width: "half", readonly: true, note: "Stripe's mode at sign-up, as payment_transactions." },
  });
  console.log(`\n✅ Done.${APPLY ? " Next: pnpm generate:types, then set AUTOPAY_AUTHORIZATIONS=1" : ""}`);
}

main().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
