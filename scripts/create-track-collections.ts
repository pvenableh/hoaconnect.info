/**
 * The track (docs/spec-decision-track.md, "The records"): what carries a
 * community decision through board approval into a project.
 *
 *   hoa_board_approvals       what the board was asked, and its answer
 *   hoa_board_approval_votes  one board member's vote; id UUIDv5 of
 *                             (approval, member), supplied by the app
 *   hoa_projects              + decision, board_approval (the links back)
 *
 * No permissions here: no Directus policy reads or writes either new
 * collection. Every read and write is a route under /api/org/board-approvals
 * with the app's token, so the collections stay at permission level none.
 *
 * Run with: pnpm create:track   (add --dry-run to report only)
 * Then:     pnpm generate:types, pnpm snapshot:layout
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations,
 *           hoa_members, hoa_polls, hoa_ideas, hoa_meetings, hoa_projects.
 * Idempotent: everything is created only when absent.
 */
import { MAX_OPTION_KEY_LENGTH, MAX_OPTION_LABEL_LENGTH } from "../core/shared/decisions/records";
import {
  APPROVAL_METHODS,
  APPROVAL_STATUSES,
  BOARD_VOTES,
  MAX_APPROVAL_NOTE_LENGTH,
  MAX_MOTION_LENGTH,
} from "../core/shared/track/records";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");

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

async function addOrgField(collection: string): Promise<void> {
  await createField(collection, "organization", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" } },
  });
  await createRelation({ collection, field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });
}

const m2o = (template: string, note?: string) => ({
  interface: "select-dropdown-m2o",
  width: "half",
  display: "related-values",
  display_options: { template },
  ...(note ? { note } : {}),
});

/** A nullable M2O, SET NULL: the row outlives what it points to. */
async function addLink(collection: string, field: string, related: string, template: string, note: string): Promise<void> {
  await createField(collection, field, { type: "uuid", schema: { is_nullable: true }, meta: m2o(template, note) });
  await createRelation({ collection, field, related_collection: related, meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
}

const addMemberLink = (collection: string, field: string, note: string) =>
  addLink(collection, field, "hoa_members", "{{first_name}} {{last_name}}", note);

const counter = (note: string) => ({
  type: "integer",
  schema: { is_nullable: false, default_value: 0 },
  meta: { interface: "input", width: "half", readonly: true, note },
});

// ── hoa_board_approvals ─────────────────────────────────────────────────────

async function createApprovals(): Promise<void> {
  const c = "hoa_board_approvals";
  console.log(`\n🏛️  ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "how_to_vote",
    note: "What the board was asked, and its answer. Read and written only through /api/org/board-approvals.",
    display_template: "{{motion}} ({{status}})",
    hidden: true,
  });
  await addOrgField(c);
  await addLink(c, "decision", "hoa_polls", "{{title}}", "The decision it follows. Empty when an idea went straight to the board.");
  await addLink(c, "idea", "hoa_ideas", "{{title}}", "The idea, when there is one.");
  await createField(c, "option_id", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_OPTION_KEY_LENGTH },
    meta: { interface: "input", width: "half", readonly: true, note: "The chosen option's key, frozen with its label and cost so the record reads the same if the decision is deleted." },
  });
  await createField(c, "option_label", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_OPTION_LABEL_LENGTH },
    meta: { interface: "input", width: "half", readonly: true },
  });
  await createField(c, "option_cost", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 2 },
    meta: { interface: "input", width: "half", readonly: true, options: { iconLeft: "attach_money" } },
  });
  await createField(c, "motion", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_MOTION_LENGTH },
    meta: { interface: "input", required: true, width: "full", note: "The words voted on." },
  });
  await createField(c, "method", {
    type: "string",
    schema: { is_nullable: false, default_value: "sign_off" },
    meta: dropdown(choicesOf(APPROVAL_METHODS), { note: "How it is to be approved." }),
  });
  await addLink(c, "meeting", "hoa_meetings", "{{title}}", "The meeting it is on, or was ratified at.");
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: "pending" },
    meta: dropdown(choicesOf(APPROVAL_STATUSES)),
  });
  await addMemberLink(c, "moved_by", "Meeting votes; optional elsewhere.");
  await addMemberLink(c, "seconded_by", "Meeting votes; optional elsewhere.");
  await createField(c, "yes", counter("Kept by the vote route."));
  await createField(c, "no", counter("Kept by the vote route."));
  await createField(c, "abstain", counter("Kept by the vote route."));
  await createField(c, "decided_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", display: "datetime", width: "half", readonly: true } });
  await addLink(c, "decided_by", "directus_users", "{{first_name}} {{last_name}}", "Who closed the vote or signed off.");
  await createField(c, "note", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-multiline", width: "full", note: `Required on failed and tabled. At most ${MAX_APPROVAL_NOTE_LENGTH} characters. Checked by the route.` },
  });
  await addLink(c, "project", "hoa_projects", "{{title}}", "The project it started.");
  await createField(c, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_created", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await createField(c, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
  await createField(c, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_updated", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_board_approval_votes ────────────────────────────────────────────────

async function createVotes(): Promise<void> {
  const c = "hoa_board_approval_votes";
  console.log(`\n✅ ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "ballot",
    note: "One board member's vote on an approval. The id is a UUIDv5 of (approval, member), set by the app, so a member has one vote.",
    display_template: "{{vote}}",
    hidden: true,
  });
  await createField(c, "approval", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { ...m2o("{{motion}}"), required: true },
  });
  await createRelation({ collection: c, field: "approval", related_collection: "hoa_board_approvals", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
  await addOrgField(c);
  await addMemberLink(c, "member", "Who voted. Empty once the member is deleted; the vote stays counted.");
  await createField(c, "vote", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(BOARD_VOTES), { required: true }),
  });
  await createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_projects: the links back ────────────────────────────────────────────

async function extendProjects(): Promise<void> {
  const c = "hoa_projects";
  console.log(`\n🏗️  ${c} (new fields)`);
  await addLink(c, "decision", "hoa_polls", "{{title}}", "The decision it came from.");
  await addLink(c, "board_approval", "hoa_board_approvals", "{{motion}}", "The board approval that started it.");
}

async function main(): Promise<void> {
  console.log(`🚀 Track${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await requireCollection("hoa_members", "the members setup");
  await requireCollection("hoa_polls", "pnpm create:polls");
  await requireCollection("hoa_ideas", "pnpm create:ideas");
  await requireCollection("hoa_meetings", "the meetings setup");
  await requireCollection("hoa_projects", "pnpm create:projects");
  await createApprovals();
  await createVotes();
  await extendProjects();
  console.log("\n🔐 Permissions: none. No policy reads or writes the new collections.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types, then pnpm snapshot:layout.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
