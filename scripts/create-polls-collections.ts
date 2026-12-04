/**
 * Script to create hoa_polls + hoa_poll_votes — community feedback polls.
 *
 * Admins (or those with permission) create a poll; members vote. Decisions
 * (docs/spec-decisions.md, scripts/create-decisions-collections.ts) grew it
 * into polls and ballots; every read and write goes through /api/org/polls, so
 * no Directus policy holds a rule on either collection.
 *
 * Run with: pnpm run create:polls
 *
 * Prerequisites: DIRECTUS_URL + DIRECTUS_STATIC_TOKEN in .env (admin token).
 * Idempotent: existing collections/fields/relations are skipped.
 */

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`HTTP ${response.status}: ${error}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function collectionExists(collection: string): Promise<boolean> {
  try {
    await directusFetch(`/collections/${collection}`);
    return true;
  } catch {
    return false;
  }
}

async function createCollection(collection: string, meta: Record<string, any>): Promise<void> {
  if (await collectionExists(collection)) {
    console.log(`   ⏭️  Collection ${collection} already exists, skipping...`);
    return;
  }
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

async function createField(collection: string, field: string, fieldConfig: Record<string, any>): Promise<void> {
  try {
    await directusFetch(`/fields/${collection}/${field}`);
    console.log(`   ⏭️  Field ${collection}.${field} already exists, skipping...`);
    return;
  } catch {
    /* create below */
  }
  await directusFetch(`/fields/${collection}`, { method: "POST", body: JSON.stringify({ field, ...fieldConfig }) });
  console.log(`   ✅ Created field: ${collection}.${field}`);
}

async function createRelation(relationConfig: Record<string, any>): Promise<void> {
  try {
    await directusFetch("/relations", { method: "POST", body: JSON.stringify(relationConfig) });
    console.log(`   ✅ Created relation: ${relationConfig.collection}.${relationConfig.field} → ${relationConfig.related_collection}`);
  } catch (error: any) {
    if (error.message.includes("already exists") || error.message.includes("already has an associated relationship") || error.message.includes("409")) {
      console.log(`   ⏭️  Relation ${relationConfig.collection}.${relationConfig.field} already exists, skipping...`);
    } else {
      throw error;
    }
  }
}

const POLL_STATUS_CHOICES = [
  { text: "Draft", value: "draft", color: "var(--theme--foreground-subdued)" },
  { text: "Open", value: "open", color: "var(--theme--success)" },
  { text: "Closed", value: "closed", color: "var(--theme--foreground-subdued)" },
];
const AUDIENCE_CHOICES = [
  { text: "Everyone", value: "all" },
  { text: "Owners", value: "owners" },
  { text: "Tenants", value: "tenants" },
  { text: "Board Members", value: "board_members" },
];

async function createPollsCollection(): Promise<void> {
  console.log("\n📁 Creating hoa_polls collection...");
  await createCollection("hoa_polls", {
    collection: "hoa_polls",
    icon: "ballot",
    note: "Community feedback polls",
    display_template: "{{title}} ({{status}})",
  });

  await createField("hoa_polls", "status", {
    type: "string",
    schema: { default_value: "open" },
    meta: { interface: "select-dropdown", display: "labels", width: "half", options: { choices: POLL_STATUS_CHOICES } },
  });
  await createField("hoa_polls", "title", { type: "string", schema: { is_nullable: false }, meta: { interface: "input", required: true, width: "full" } });
  await createField("hoa_polls", "description", { type: "text", meta: { interface: "input-multiline", width: "full" } });
  await createField("hoa_polls", "options", {
    type: "json",
    schema: { is_nullable: false },
    meta: { interface: "input-code", options: { language: "json" }, width: "full", required: true, note: "Array of { id, label }" },
  });
  await createField("hoa_polls", "allow_multiple", { type: "boolean", schema: { default_value: false }, meta: { interface: "boolean", width: "half" } });
  await createField("hoa_polls", "is_anonymous", { type: "boolean", schema: { default_value: false }, meta: { interface: "boolean", width: "half", note: "Hide voter identity in the UI" } });
  await createField("hoa_polls", "closes_at", { type: "timestamp", meta: { interface: "datetime", display: "datetime", width: "half" } });
  await createField("hoa_polls", "target_audience", {
    type: "string",
    schema: { default_value: "all" },
    meta: { interface: "select-dropdown", display: "labels", width: "half", options: { choices: AUDIENCE_CHOICES } },
  });

  await createField("hoa_polls", "organization", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" } },
  });
  await createRelation({ collection: "hoa_polls", field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });

  await createField("hoa_polls", "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
  await createField("hoa_polls", "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: "hoa_polls", field: "user_created", related_collection: "directus_users" });
}

async function createPollVotesCollection(): Promise<void> {
  console.log("\n📁 Creating hoa_poll_votes collection...");
  await createCollection("hoa_poll_votes", {
    collection: "hoa_poll_votes",
    icon: "how_to_vote",
    note: "One row per (user, option) vote",
    display_template: "{{option_id}}",
  });

  await createField("hoa_poll_votes", "poll", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{title}}" } },
  });
  await createRelation({ collection: "hoa_poll_votes", field: "poll", related_collection: "hoa_polls", schema: { on_delete: "CASCADE" } });

  await createField("hoa_poll_votes", "option_id", { type: "string", schema: { is_nullable: false }, meta: { interface: "input", required: true, width: "half" } });

  await createField("hoa_poll_votes", "user", {
    type: "uuid",
    meta: { interface: "select-dropdown-m2o", display: "user", width: "half", special: ["user-created"] },
  });
  await createRelation({ collection: "hoa_poll_votes", field: "user", related_collection: "directus_users", schema: { on_delete: "CASCADE" } });

  await createField("hoa_poll_votes", "organization", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" } },
  });
  await createRelation({ collection: "hoa_poll_votes", field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });

  await createField("hoa_poll_votes", "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
}

// ── Permissions ──────────────────────────────────────────────────────────────
// No permissions. Every read and write of hoa_polls and hoa_poll_votes is a
// route under /api/org/polls with the app's token (docs/spec-decisions.md,
// step 6): the member and admin rules this script once wrote let anyone with
// the Directus API read who voted for what on an anonymous poll and vote after
// the deadline. setup-directus-permissions.ts removes any that are left.

async function main(): Promise<void> {
  console.log("🚀 Creating hoa_polls + hoa_poll_votes...\n");
  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  try {
    await createPollsCollection();
    await createPollVotesCollection();
    console.log("\n✅ Polls collections complete! (No permissions: the routes read and write them.)");
    console.log("\n📌 Next: run `pnpm generate:types`.");
  } catch (error: any) {
    console.error("\n❌ Error:", error.message);
    console.error(error);
    process.exit(1);
  }
}

main();
