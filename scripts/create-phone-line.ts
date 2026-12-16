/**
 * Phone line (docs/spec-phone-line.md, section 4): a paid add-on that gives a
 * community a Twilio number with a menu, call forwarding and voicemail.
 *
 *   phone_accounts           one per community: the Twilio sub-account (token
 *                            SEALED, never the raw token), the monthly spend
 *                            limit and the usage figures
 *   phone_lines              one per community: the number, its state, the
 *                            greeting, quiet hours, the voice
 *   phone_directory_entries  the menu: key, spoken label, who it reaches
 *   phone_calls              one row per call: outcome, voicemail, transcript
 *
 * No permissions here: no Directus policy reads or writes any of the four.
 * Every read and write is a route with the app's token. "Unique per line and
 * key" is the routes' check: Directus cannot hold a two-column unique index.
 *
 * Run with: pnpm create:phone-line            (dry run: reports only)
 *           pnpm create:phone-line --apply    (writes the schema)
 * Then:     pnpm generate:types, then pnpm snapshot:layout
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_members.
 * Idempotent: everything is created only when absent.
 */
import { directusExists } from "./lib/directus-exists";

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

/** Absent only when Directus says so (403/404); a 5xx is retried, then stops the run. */
const exists = (endpoint: string): Promise<boolean> =>
  directusExists(endpoint, {
    baseUrl: DIRECTUS_URL!,
    token: DIRECTUS_STATIC_TOKEN!,
    onRetry: ({ endpoint: e, reason, waitMs }) => console.log(`   ⏳ ${e}: ${reason}, retrying in ${waitMs / 1000}s`),
  });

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
  if (!APPLY) return would(`create collection ${collection}`);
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
  if (!APPLY) return would(`create field ${collection}.${field} (${config.type})`);
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...config }) });
  console.log(`   ✅ Created field: ${collection}.${field}`);
}

async function createRelation(config: { collection: string; field: string; related_collection: string; meta?: any; schema?: any }): Promise<void> {
  const { collection, field, related_collection } = config;
  if (!plannedCollections.has(collection) && (await exists(`/relations/${collection}/${field}`))) {
    console.log(`   ⏭️  Relation ${collection}.${field} already exists, skipping`);
    return;
  }
  if (!APPLY) return would(`relate ${collection}.${field} → ${related_collection} (${config.schema?.on_delete ?? "NO ACTION"})`);
  await directusFetch("/relations", { method: "POST", body: JSON.stringify(config) });
  console.log(`   ✅ Related ${collection}.${field} → ${related_collection}`);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
const choicesOf = (values: readonly string[]) => values.map((v) => ({ text: words(v), value: v }));

const dropdown = (values: readonly string[], extra: Record<string, any> = {}) => ({
  interface: "select-dropdown",
  options: { choices: choicesOf(values) },
  display: "labels",
  width: "half",
  ...extra,
});

const input = (extra: Record<string, any> = {}) => ({ interface: "input", width: "half", ...extra });
const readonlyInput = (note: string, extra: Record<string, any> = {}) => input({ readonly: true, note, ...extra });
const stamp = (note: string, extra: Record<string, any> = {}) => ({ interface: "datetime", width: "half", note, ...extra });

async function addOrgField(collection: string, note?: string, unique = false): Promise<void> {
  await createField(collection, "organization", {
    type: "uuid",
    schema: { is_nullable: false, ...(unique ? { is_unique: true } : {}) },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" }, ...(note ? { note } : {}) },
  });
  await createRelation({ collection, field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });
}

/** An M2O to another collection: the field and its delete rule. */
async function addM2O(collection: string, field: string, related: string, onDelete: "CASCADE" | "SET NULL", opts: { required?: boolean; note?: string; template?: string } = {}): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: !opts.required },
    meta: {
      interface: "select-dropdown-m2o",
      width: "half",
      display: related === "directus_users" ? "user" : "related-values",
      ...(related !== "directus_users" && opts.template ? { display_options: { template: opts.template } } : {}),
      ...(opts.required ? { required: true } : {}),
      ...(opts.note ? { note: opts.note } : {}),
    },
  });
  await createRelation({ collection, field, related_collection: related, meta: { sort_field: null }, schema: { on_delete: onDelete } });
}

async function addDateCreated(collection: string, indexed = false): Promise<void> {
  await createField(collection, "date_created", {
    type: "timestamp",
    ...(indexed ? { schema: { is_indexed: true } } : {}),
    meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true },
  });
}

async function addDateUpdated(collection: string): Promise<void> {
  await createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── phone_accounts ──────────────────────────────────────────────────────────

async function createAccounts(): Promise<void> {
  const c = "phone_accounts";
  console.log(`\n☎️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "support_agent",
    note: "A community's Twilio sub-account and its spend. The token is sealed; read only by the phone routes.",
    hidden: true,
  });
  await addOrgField(c, "One per community.", true);
  await createField(c, "twilio_subaccount_sid", { type: "string", schema: { is_nullable: true, max_length: 34, is_unique: true }, meta: readonlyInput("AC…") });
  await createField(c, "twilio_subaccount_token", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input", readonly: true, hidden: true, width: "full", note: "Sealed string from sealSecret, never the raw token. Not a conceal/hash field: those mask reads and break signature checks." },
  });
  await createField(c, "key_version", { type: "integer", schema: { is_nullable: true }, meta: readonlyInput("Which encryption key sealed the token.", { hidden: true }) });
  await createField(c, "twilio_subaccount_status", {
    type: "string",
    schema: { is_nullable: true, default_value: "active" },
    meta: dropdown(["active", "suspended"], { note: "Suspended with the line; a 30-day hold." }),
  });
  await createField(c, "suspended_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("Start of the 30-day hold.") });
  await createField(c, "monthly_limit_usd", { type: "decimal", schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 }, meta: input({ note: "Null = the default limit, USD." }) });
  await createField(c, "triggers_limit_usd", { type: "decimal", schema: { is_nullable: true, numeric_precision: 10, numeric_scale: 2 }, meta: readonlyInput("The limit the two usage triggers were made for.") });
  await createField(c, "alert_trigger_sid", { type: "string", schema: { is_nullable: true, max_length: 34 }, meta: readonlyInput("UT…") });
  await createField(c, "limit_trigger_sid", { type: "string", schema: { is_nullable: true, max_length: 34 }, meta: readonlyInput("UT…") });
  await createField(c, "usage_month", { type: "string", schema: { is_nullable: true, max_length: 7 }, meta: readonlyInput("UTC YYYY-MM.") });
  await createField(c, "usage_usd", { type: "decimal", schema: { is_nullable: true, default_value: 0, numeric_precision: 10, numeric_scale: 4 }, meta: readonlyInput("Spend so far this month, USD.") });
  await createField(c, "usage_checked_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("When the usage figures were last read.") });
  await createField(c, "alert_sent_month", { type: "string", schema: { is_nullable: true, max_length: 7 }, meta: input({ note: "Equal to the current month: the 80% alert was sent." }) });
  await createField(c, "blocked_month", { type: "string", schema: { is_nullable: true, max_length: 7 }, meta: input({ note: "Equal to the current month: the line is blocked at the limit." }) });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── phone_lines ─────────────────────────────────────────────────────────────

async function createLines(): Promise<void> {
  const c = "phone_lines";
  console.log(`\n📞 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "call",
    note: "A community's phone line. One row per community, kept on release and reused by the next purchase.",
    display_template: "{{phone_number}}",
    hidden: true,
  });
  await addOrgField(c, "The unique index is what enforces one line per community.", true);
  await createField(c, "state", {
    type: "string",
    schema: { is_nullable: false, default_value: "pending" },
    meta: dropdown(["pending", "active", "suspended", "released"], { required: true }),
  });
  await createField(c, "state_changed_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("A pending older than 5 minutes is stale.") });
  await createField(c, "phone_number", { type: "string", schema: { is_nullable: true, max_length: 16, is_unique: true }, meta: readonlyInput("E.164. Null when released; the wanted number while pending.") });
  await createField(c, "twilio_number_sid", { type: "string", schema: { is_nullable: true, max_length: 34 }, meta: readonlyInput("PN…. Null when released.") });
  await createField(c, "greeting_text", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note: "Null = the default greeting." } });
  await createField(c, "after_hours_text", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note: "Null = the default." } });
  await createField(c, "quiet_hours_enabled", { type: "boolean", schema: { is_nullable: false, default_value: false }, meta: { interface: "boolean", width: "half" } });
  await createField(c, "quiet_start", { type: "string", schema: { is_nullable: true, max_length: 5 }, meta: input({ note: "HH:mm, the community's time zone." }) });
  await createField(c, "quiet_end", { type: "string", schema: { is_nullable: true, max_length: 5 }, meta: input({ note: "HH:mm, the community's time zone." }) });
  await createField(c, "show_on_site", { type: "boolean", schema: { is_nullable: false, default_value: false }, meta: { interface: "boolean", width: "half" } });
  await createField(c, "voice", {
    type: "string",
    schema: { is_nullable: false, default_value: "standard" },
    meta: {
      interface: "select-dropdown",
      options: { choices: [{ text: "Standard", value: "standard" }], allowOther: true },
      width: "half",
      required: true,
      note: "standard, or a voice key from the spec's voice list.",
    },
  });
  await createField(c, "audio", { type: "json", schema: { is_nullable: true }, meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note: "Rendered prompt files. Never exported." } });
  await addM2O(c, "purchased_by", "directus_users", "SET NULL", { note: "Who bought the line. A plain field: no second author write." });
  await createField(c, "purchased_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("When the line was bought.") });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── phone_directory_entries ─────────────────────────────────────────────────

async function createEntries(): Promise<void> {
  const c = "phone_directory_entries";
  console.log(`\n🔢 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "dialpad",
    note: "One key on the phone menu. Unique per line and key is checked by the routes.",
    display_template: "{{menu_key}} {{label}}",
    hidden: true,
  });
  await addOrgField(c);
  await addM2O(c, "line", "phone_lines", "CASCADE", { required: true, template: "{{phone_number}}" });
  await createField(c, "menu_key", { type: "integer", schema: { is_nullable: false }, meta: input({ required: true, note: "1 to 9. If two rows share a key, the older date_created wins." }) });
  await createField(c, "label", { type: "string", schema: { is_nullable: false, max_length: 40 }, meta: input({ required: true, note: "Spoken to the caller." }) });
  await createField(c, "target_kind", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(["board_seat", "member", "number", "voicemail"], { required: true }),
  });
  await createField(c, "board_title", {
    type: "string",
    schema: { is_nullable: true },
    meta: dropdown(["president", "vice_president", "secretary", "treasurer"], { note: "Set only for a board seat." }),
  });
  await addM2O(c, "member", "hoa_members", "SET NULL", { note: "Set only for a member.", template: "{{first_name}} {{last_name}}" });
  await createField(c, "number", { type: "string", schema: { is_nullable: true, max_length: 16 }, meta: input({ note: "E.164. Set only for a number." }) });
  await createField(c, "active", { type: "boolean", schema: { is_nullable: false, default_value: true }, meta: { interface: "boolean", width: "half", note: "Off: not spoken, key not accepted." } });
  await addDateCreated(c);
  await addDateUpdated(c);
}

// ── phone_calls ─────────────────────────────────────────────────────────────

async function createCalls(): Promise<void> {
  const c = "phone_calls";
  console.log(`\n📟 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "phone_in_talk",
    note: "One row per call. Outcome moves one way: missed or blocked may become answered or voicemail; those two never change again.",
    display_template: "{{from_number}} {{outcome}}",
    sort_field: null,
    hidden: true,
  });
  await addOrgField(c);
  await addM2O(c, "line", "phone_lines", "SET NULL", { template: "{{phone_number}}" });
  await createField(c, "call_sid", { type: "string", schema: { is_nullable: false, max_length: 34, is_unique: true }, meta: readonlyInput("The caller's leg.", { required: true }) });
  await createField(c, "from_number", { type: "string", schema: { is_nullable: true, max_length: 32 }, meta: readonlyInput("As Twilio sent it.") });
  await createField(c, "outcome", {
    type: "string",
    schema: { is_nullable: false, default_value: "missed" },
    meta: dropdown(["missed", "answered", "voicemail", "blocked"], { required: true }),
  });
  await addM2O(c, "entry", "phone_directory_entries", "SET NULL", { template: "{{label}}" });
  await createField(c, "entry_label", { type: "string", schema: { is_nullable: true, max_length: 40 }, meta: readonlyInput("Label at the time, so the list still reads after an edit.") });
  await createField(c, "board_title", { type: "string", schema: { is_nullable: true }, meta: readonlyInput("Set when the entry was a board seat.") });
  await addM2O(c, "routed_member", "hoa_members", "SET NULL", { note: "Who was rung, or would have been.", template: "{{first_name}} {{last_name}}" });
  await createField(c, "accepted_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("The person pressed 1.") });
  await createField(c, "duration", { type: "integer", schema: { is_nullable: true }, meta: readonlyInput("Seconds connected.") });
  await createField(c, "voicemail_for", { type: "string", schema: { is_nullable: true }, meta: dropdown(["person", "admins"], { note: "Set when the caller is sent to voicemail." }) });
  await createField(c, "recording_sid", { type: "string", schema: { is_nullable: true, max_length: 34 }, meta: readonlyInput("RE…") });
  await createField(c, "voicemail_duration", { type: "integer", schema: { is_nullable: true }, meta: readonlyInput("Seconds.") });
  await createField(c, "transcription", { type: "text", schema: { is_nullable: true }, meta: { interface: "input-multiline", width: "full", note: "What the caller said. Never exported." } });
  await createField(c, "transcription_status", { type: "string", schema: { is_nullable: true }, meta: dropdown(["pending", "completed", "failed"]) });
  await createField(c, "notified_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("When the people who may hear it were told.") });
  await createField(c, "notify_claimed_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("A server is telling them now. Lapses after ten minutes.") });
  await createField(c, "heard_at", { type: "timestamp", schema: { is_nullable: true }, meta: stamp("First play by anyone allowed to hear it.") });
  await addDateCreated(c, true);
}

async function main(): Promise<void> {
  console.log(`🚀 Phone line${APPLY ? "" : " (dry run)"}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await requireCollection("hoa_members", "the members setup");
  await createAccounts();
  await createLines();
  await createEntries();
  await createCalls();
  console.log("\n🔐 Permissions: none. No policy reads or writes the four phone collections.");
  console.log(APPLY ? "\n✅ Done. Next: pnpm generate:types, then pnpm snapshot:layout." : "\n✅ Dry run complete. Nothing was written. Add --apply to write.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
