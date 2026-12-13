/**
 * Phase 3's one schema apply (package 3.1, docs/spec-pay-link.md §9):
 *
 *   pay_links (new)              one pay link: the household (member) of one
 *                                community, its expiry, revocation and
 *                                counters. The token and the short code are
 *                                never stored: `code_hash` is an HMAC of the
 *                                code (§2.3)
 *   stripe_webhook_events (new)  the webhook's event ledger, one row per
 *                                Stripe event id (§7.1, used by 3.5)
 *
 * No Directus policy gets a rule on either collection: the app token only.
 * Every organization on the instance is test data, so nothing is back-filled.
 *
 * Run with: pnpm add:pay-link-fields            (dry run: reads only)
 *           pnpm add:pay-link-fields --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token). Idempotent:
 * what exists is skipped. After the apply: `pnpm generate:types`, then
 * `pnpm snapshot:layout`.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const method = options.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${endpoint}`);
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

let changes = 0;
const would = (what: string) => (changes++, console.log(`   🔎 would ${what}`));
const did = (what: string) => (changes++, console.log(`   ✅ ${what}`));
const skip = (what: string) => console.log(`   ⏭️  ${what}`);

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

async function ensureCollection(collection: string, meta: Record<string, unknown>): Promise<boolean> {
  if (await exists(`/collections/${collection}`)) {
    skip(`collection ${collection} exists`);
    return true;
  }
  if (!APPLY) {
    would(`create collection ${collection}`);
    return false;
  }
  await directusFetch("/collections", {
    method: "POST",
    body: JSON.stringify({
      collection,
      meta: { collection, ...meta },
      schema: { name: collection },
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
  did(`created collection ${collection}`);
  return true;
}

/** `collectionExists` false in a dry run: every field of a collection not yet made is "would create". */
async function ensureField(collection: string, field: string, config: Record<string, unknown>, collectionExists: boolean): Promise<void> {
  if (collectionExists && (await exists(`/fields/${collection}/${field}`))) return skip(`${collection}.${field} exists`);
  if (!APPLY) return would(`create ${collection}.${field}`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  did(`created ${collection}.${field}`);
}

async function ensureRelation(collection: string, field: string, related: string, onDelete: "SET NULL" | "CASCADE", collectionExists: boolean): Promise<void> {
  const existing = collectionExists ? await directusFetch(`/relations/${collection}/${field}`).catch(() => null) : null;
  if (existing?.data?.related_collection) return skip(`relation ${collection}.${field} → ${existing.data.related_collection} exists`);
  if (!APPLY) return would(`relate ${collection}.${field} → ${related} (${onDelete})`);
  await directusFetch("/relations", {
    method: "POST",
    body: JSON.stringify({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } }),
  });
  did(`related ${collection}.${field} → ${related}`);
}

const choices = (pairs: readonly [string, string][]) => pairs.map(([value, text]) => ({ value, text }));

const requiredM2o = (template: string) => ({
  type: "uuid",
  schema: { is_nullable: false, is_indexed: true },
  meta: { interface: "select-dropdown-m2o", required: true, readonly: true, width: "half", display: "related-values", display_options: { template } },
});
const optionalM2o = (template: string, note?: string) => ({
  type: "uuid",
  schema: { is_nullable: true },
  meta: { interface: "select-dropdown-m2o", readonly: true, width: "half", display: "related-values", display_options: { template }, ...(note ? { note } : {}) },
});
const userField = (note: string) => ({
  type: "uuid",
  schema: { is_nullable: true },
  meta: { interface: "select-dropdown-m2o", display: "user", width: "half", readonly: true, note },
});
const timestamp = (note: string, nullable = true) => ({
  type: "timestamp",
  schema: { is_nullable: nullable },
  meta: { interface: "datetime", width: "half", readonly: true, note },
});
const counter = (note: string) => ({
  type: "integer",
  schema: { is_nullable: false, default_value: 0 },
  meta: { interface: "input", width: "half", readonly: true, note },
});
const json = (note: string) => ({
  type: "json",
  schema: { is_nullable: true },
  meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], readonly: true, note },
});
const string = (max: number, note: string, extra: Record<string, unknown> = {}) => ({
  type: "string",
  schema: { is_nullable: true, max_length: max, ...extra },
  meta: { interface: "input", width: "half", readonly: true, note },
});

async function payLinks(): Promise<void> {
  console.log("\n📁 pay_links");
  const c = "pay_links";
  const has = await ensureCollection(c, {
    icon: "link",
    note: "Pay links: one household's bill, paid without signing in (docs/spec-pay-link.md). Written only by the app. Never holds the token or the code.",
    display_template: "{{source}} · {{expires_at}}",
  });
  await ensureField(c, "organization", requiredM2o("{{name}}"), has);
  await ensureRelation(c, "organization", "hoa_organizations", "CASCADE", has);
  await ensureField(c, "member", requiredM2o("{{first_name}} {{last_name}}"), has);
  await ensureRelation(c, "member", "hoa_members", "CASCADE", has);
  await ensureField(c, "code_hash", string(64, "HMAC of the short code (§2.3). A database reader cannot rebuild a code.", { is_nullable: false, is_unique: true }), has);
  await ensureField(
    c,
    "source",
    {
      type: "string",
      schema: { is_nullable: false, max_length: 20 },
      meta: {
        interface: "select-dropdown",
        display: "labels",
        width: "half",
        readonly: true,
        options: { choices: choices([["email", "Email"], ["statement", "Statement"], ["letter", "Letter"], ["staff", "Staff"]]) },
      },
    },
    has,
  );
  await ensureField(c, "expires_at", timestamp("Equals the token's expiry.", false), has);
  await ensureField(c, "revoked_at", timestamp("Set when staff turn off this home's links."), has);
  await ensureField(c, "revoked_by", userField("Who turned it off."), has);
  await ensureRelation(c, "revoked_by", "directus_users", "SET NULL", has);
  await ensureField(c, "sent_count", counter("Emails and statements that carried it."), has);
  await ensureField(c, "opened_count", counter("Opens, including email scanners that prefetch links."), has);
  await ensureField(c, "last_opened_at", timestamp("Last open."), has);
  await ensureField(c, "paid_count", counter("Payments that succeeded from it."), has);
  await ensureField(c, "last_paid_at", timestamp("Last payment that succeeded."), has);
  await ensureField(c, "card_failures", json("[{ at }]: failed card payments, trimmed to 24 hours (§3.3)."), has);
  await ensureField(c, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, width: "half" } }, has);
}

async function webhookEvents(): Promise<void> {
  console.log("\n📁 stripe_webhook_events");
  const c = "stripe_webhook_events";
  const has = await ensureCollection(c, {
    icon: "receipt_long",
    note: "Stripe webhook event ledger (docs/spec-pay-link.md §7.1): one row per event id. Written only by the webhook.",
    display_template: "{{type}} · {{status}}",
  });
  await ensureField(c, "stripe_event_id", string(255, "evt_…", { is_nullable: false, is_unique: true }), has);
  await ensureField(c, "type", string(100, "The event type."), has);
  await ensureField(c, "account", string(255, "ev.account: the connected account, null for platform events."), has);
  await ensureField(
    c,
    "livemode",
    { type: "boolean", schema: { is_nullable: false, default_value: false }, meta: { interface: "boolean", special: ["cast-boolean"], width: "half", readonly: true } },
    has,
  );
  await ensureField(c, "object_id", string(255, "pi_…, ch_…, dp_…"), has);
  await ensureField(c, "organization", optionalM2o("{{name}}", "The community the event names. Null for platform events."), has);
  await ensureRelation(c, "organization", "hoa_organizations", "SET NULL", has);
  await ensureField(
    c,
    "status",
    {
      type: "string",
      schema: { is_nullable: false, max_length: 20, default_value: "processing" },
      meta: {
        interface: "select-dropdown",
        display: "labels",
        width: "half",
        readonly: true,
        options: {
          choices: choices([
            ["processing", "Processing"],
            ["done", "Done"],
            ["failed", "Failed"],
            ["refused", "Refused"],
            ["ignored", "Ignored"],
          ]),
        },
      },
    },
    has,
  );
  await ensureField(c, "reason", string(500, "Why it failed, was refused or ignored."), has);
  await ensureField(c, "details", json("Account-guard facts."), has);
  await ensureField(
    c,
    "attempts",
    { type: "integer", schema: { is_nullable: false, default_value: 1 }, meta: { interface: "input", width: "half", readonly: true } },
    has,
  );
  await ensureField(c, "received_at", timestamp("When the current attempt claimed it."), has);
  await ensureField(c, "finished_at", timestamp("When it was done, refused or ignored."), has);
}

async function noPolicies(): Promise<void> {
  console.log("\n🔒 Policies");
  const res = await directusFetch(
    `/permissions?filter=${encodeURIComponent(JSON.stringify({ collection: { _in: ["pay_links", "stripe_webhook_events"] } }))}&fields=id,policy.name,collection,action&limit=-1`,
  );
  const rows = (res?.data ?? []) as { id: number; policy?: { name?: string } | null; collection: string; action: string }[];
  if (!rows.length) return skip("no policy has a rule on pay_links or stripe_webhook_events (app token only)");
  for (const r of rows) console.log(`   ⚠️  ${r.policy?.name ?? "a policy"} has ${r.action} on ${r.collection} (#${r.id}): remove it by hand; the spec gives these collections to the app token only`);
}

async function main(): Promise<void> {
  console.log(`🚀 add-pay-link-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
  console.log(`📡 ${DIRECTUS_URL}`);
  await payLinks();
  await webhookEvents();
  await noPolicies();
  console.log(`\n✅ Done: ${changes} change(s)${APPLY ? " made" : " would be made"}.`);
  if (APPLY) console.log("Next: pnpm generate:types, then pnpm snapshot:layout.");
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
