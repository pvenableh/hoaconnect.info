/**
 * Decisions (docs/spec-decisions.md, "The records"): polls grown into ballots
 * with rich options.
 *
 *   hoa_polls                    + kind, body, cover_image, results_visibility,
 *                                  opened_at, closed_at, quorum_percent,
 *                                  threshold_percent, threshold_base, weighting,
 *                                  eligible_units, eligible_weight
 *   hoa_units                    + voting_weight (percentage interest, 4 places)
 *   hoa_poll_options             one option of a poll, in `sort` order; `key` is
 *                                what votes and the ledger carry (unique within
 *                                its poll, not across polls)
 *   hoa_poll_options_images      M2M option ↔ directus_files, ordered (images)
 *   hoa_poll_options_attachments M2M option ↔ directus_files, ordered (PDFs)
 *   hoa_poll_eligible_units      a ballot's eligibility list, frozen at open
 *   hoa_poll_votes               + unit, cast_by, date_updated
 *   hoa_poll_vote_log            who did what to a vote, append-only
 *
 * No permissions here: no Directus policy reads or writes any NEW collection.
 * Every read and write is a route under /api/org/polls with the app's token.
 * The member and admin rules that still exist on hoa_polls and hoa_poll_votes
 * are removed in step 6 of the spec, not here.
 *
 * `hoa_polls` keeps its JSON `options` field until step 6, so the option rows
 * get no O2M alias on hoa_polls yet (the name is taken); routes query
 * hoa_poll_options by `poll`.
 *
 * Run with: pnpm create:decisions   (add --dry-run to report only)
 * Then:     pnpm migrate:poll-options, pnpm setup:permissions:audit (expect
 *           nothing to change), pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_polls and
 *           hoa_poll_votes (pnpm create:polls), hoa_units, hoa_members.
 * Idempotent: everything is created only when absent.
 */
import {
  DECISION_KINDS,
  MAX_COST_NOTE_LENGTH,
  MAX_OPTION_KEY_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  MAX_OPTION_SUMMARY_LENGTH,
  RESULTS_VISIBILITIES,
  THRESHOLD_BASES,
  VOTE_LOG_ACTIONS,
  WEIGHTINGS,
} from "../core/shared/decisions/records";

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

async function addOrgField(collection: string, note?: string): Promise<void> {
  await createField(collection, "organization", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{name}}" }, ...(note ? { note } : {}) },
  });
  await createRelation({ collection, field: "organization", related_collection: "hoa_organizations", meta: { sort_field: null }, schema: { on_delete: "CASCADE" } });
}

async function addPollField(collection: string): Promise<void> {
  await createField(collection, "poll", {
    type: "uuid",
    schema: { is_nullable: false },
    meta: { interface: "select-dropdown-m2o", required: true, width: "half", display: "related-values", display_options: { template: "{{title}}" } },
  });
  await createRelation({ collection, field: "poll", related_collection: "hoa_polls", meta: { one_field: null, sort_field: null }, schema: { on_delete: "CASCADE" } });
}

async function addUnitField(collection: string, note: string): Promise<void> {
  await createField(collection, "unit", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "select-dropdown-m2o", width: "half", display: "related-values", display_options: { template: "{{unit_number}}" }, note },
  });
  await createRelation({ collection, field: "unit", related_collection: "hoa_units", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
}

async function addMemberField(collection: string, field: string, note: string): Promise<void> {
  await createField(collection, field, {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "select-dropdown-m2o", width: "half", display: "related-values", display_options: { template: "{{first_name}} {{last_name}}" }, note },
  });
  await createRelation({ collection, field, related_collection: "hoa_members", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
}

async function addDateCreated(collection: string): Promise<void> {
  await createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
}

const percent = (note: string) => ({
  type: "decimal",
  schema: { is_nullable: true, numeric_precision: 7, numeric_scale: 4 },
  meta: { interface: "input", width: "half", options: { min: 0, max: 100, step: 0.0001 }, note },
});

// ── hoa_polls: the decision fields ──────────────────────────────────────────

async function extendPolls(): Promise<void> {
  const c = "hoa_polls";
  console.log(`\n🗳️  ${c} (new fields)`);
  await requireCollection(c, "pnpm create:polls");
  await createField(c, "kind", {
    type: "string",
    schema: { is_nullable: false, default_value: "poll" },
    meta: dropdown(choicesOf(DECISION_KINDS), { note: "Poll: one vote per member. Ballot: one vote per unit. Set at create, never changed." }),
  });
  await createField(c, "body", {
    type: "text",
    schema: { is_nullable: true },
    meta: { interface: "input-rich-text-html", width: "full", note: "The case for the decision, sanitized on the server. At most 20 000 characters, checked by the route. `description` stays the one-line summary." },
  });
  await createField(c, "cover_image", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "file-image", special: ["file"], width: "half", note: "A record file: served through the asset proxy, never publicly." },
  });
  await createRelation({ collection: c, field: "cover_image", related_collection: "directus_files", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "results_visibility", {
    type: "string",
    schema: { is_nullable: false, default_value: "after_vote" },
    meta: dropdown(choicesOf(RESULTS_VISIBILITIES), { note: "Polls: after_vote or after_close. A ballot is always after_close, whatever this says." }),
  });
  await createField(c, "opened_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", display: "datetime", width: "half", readonly: true, note: "Set by the open route." } });
  await createField(c, "closed_at", { type: "timestamp", schema: { is_nullable: true }, meta: { interface: "datetime", display: "datetime", width: "half", readonly: true, note: "Set by the close route or the auto-close." } });
  await createField(c, "quorum_percent", percent("Ballots only: share of the eligible voting weight that must vote for the result to stand (0–100)."));
  await createField(c, "threshold_percent", percent("Ballots only: share an option needs to pass (50–100). Empty means plurality."));
  await createField(c, "threshold_base", {
    type: "string",
    schema: { is_nullable: false, default_value: "votes_cast" },
    meta: dropdown(choicesOf(THRESHOLD_BASES), { note: "What threshold_percent is a share of." }),
  });
  await createField(c, "weighting", {
    type: "string",
    schema: { is_nullable: true },
    meta: dropdown(choicesOf(WEIGHTINGS), { readonly: true, note: "Ballots: set when it opens. Unit: one vote per unit. Percentage: each unit's voting_weight." }),
  });
  await createField(c, "eligible_units", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", readonly: true, note: "Ballots: the size of the frozen eligibility list." } });
  await createField(c, "eligible_weight", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 4 },
    meta: { interface: "input", width: "half", readonly: true, note: "Ballots: the sum of the frozen weights (the unit count under unit weighting)." },
  });
}

// ── hoa_units.voting_weight ─────────────────────────────────────────────────

async function extendUnits(): Promise<void> {
  const c = "hoa_units";
  console.log(`\n🏠 ${c} (new field)`);
  await requireCollection(c, "the units setup");
  await createField(c, "voting_weight", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 7, numeric_scale: 4 },
    meta: {
      interface: "input",
      width: "half",
      options: { min: 0, max: 100, step: 0.0001 },
      note: "Percentage interest as the declaration states it, e.g. 3.5714. Empty: none defined. A ballot is weighted only when every active unit has one.",
    },
  });
}

// ── hoa_poll_options and its two file junctions ─────────────────────────────

async function createOptions(): Promise<void> {
  const c = "hoa_poll_options";
  console.log(`\n🔘 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "radio_button_checked",
    note: "One option of a decision, in sort order. Read and written only through /api/org/polls.",
    display_template: "{{label}}",
    sort_field: "sort",
    hidden: true,
  });
  await addPollField(c);
  await addOrgField(c, "Copied from the poll by the route, so an option read is scoped on its own query.");
  await createField(c, "key", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_OPTION_KEY_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: "What hoa_poll_votes.option_id and the ledger tally carry. Unique within the poll; the row id is a UUIDv5 of (poll, key)." },
  });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: false }, meta: { interface: "input", required: true, width: "half" } });
  await createField(c, "label", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_OPTION_LABEL_LENGTH },
    meta: { interface: "input", required: true, width: "full" },
  });
  await createField(c, "summary", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_OPTION_SUMMARY_LENGTH },
    meta: { interface: "input-multiline", width: "full" },
  });
  await createField(c, "tags", {
    type: "json",
    schema: { is_nullable: true },
    meta: { interface: "tags", special: ["cast-json"], width: "full", note: "At most 6, each at most 40 characters. Checked by the route." },
  });
  await createField(c, "cost", {
    type: "decimal",
    schema: { is_nullable: true, numeric_precision: 12, numeric_scale: 2 },
    meta: { interface: "input", width: "half", options: { iconLeft: "attach_money" } },
  });
  await createField(c, "cost_note", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_COST_NOTE_LENGTH },
    meta: { interface: "input", width: "half", note: "e.g. per unit, one-time" },
  });
  await addDateCreated(c);
}

async function createOptionFiles(junction: string, alias: string, note: string): Promise<void> {
  console.log(`\n📎 ${junction}`);
  await createCollection(junction, {
    collection: junction,
    icon: "attach_file",
    note: `Junction: hoa_poll_options ↔ directus_files (${note}), in sort order. Read and written only through /api/org/polls.`,
    hidden: true,
  });
  await createField(junction, "hoa_poll_options_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "select-dropdown-m2o", hidden: true } });
  await createField(junction, "directus_files_id", { type: "uuid", schema: { is_nullable: false }, meta: { interface: "file", special: ["file"], hidden: true } });
  await createField(junction, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", hidden: true } });
  await createField("hoa_poll_options", alias, {
    type: "alias",
    meta: { interface: "files", special: ["files"], width: "full", note: `${note}. Record files: served through the asset proxy, never publicly.` },
  });
  await createRelation({
    collection: junction,
    field: "hoa_poll_options_id",
    related_collection: "hoa_poll_options",
    meta: { one_field: alias, junction_field: "directus_files_id", sort_field: "sort" },
    schema: { on_delete: "CASCADE" },
  });
  await createRelation({
    collection: junction,
    field: "directus_files_id",
    related_collection: "directus_files",
    meta: { one_field: null, junction_field: "hoa_poll_options_id", sort_field: null },
    schema: { on_delete: "CASCADE" },
  });
}

// ── hoa_poll_eligible_units ─────────────────────────────────────────────────

async function createEligibleUnits(): Promise<void> {
  const c = "hoa_poll_eligible_units";
  console.log(`\n📋 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "fact_check",
    note: "A ballot's eligibility list: every active unit when it opened, with its frozen weight. Written once, by the open route.",
    display_template: "{{unit_number}} ({{weight}})",
    hidden: true,
  });
  await addPollField(c);
  await addOrgField(c);
  await addUnitField(c, "Null once the unit is deleted; unit_number and weight stay.");
  await createField(c, "unit_number", { type: "string", schema: { is_nullable: true }, meta: { interface: "input", width: "half", readonly: true, note: "Frozen when the ballot opened." } });
  await createField(c, "weight", {
    type: "decimal",
    schema: { is_nullable: false, numeric_precision: 12, numeric_scale: 4 },
    meta: { interface: "input", width: "half", readonly: true, note: "Frozen: the unit's voting_weight, or 1 under unit weighting." },
  });
  await addDateCreated(c);
}

// ── hoa_poll_votes: a unit's vote ───────────────────────────────────────────

async function extendVotes(): Promise<void> {
  const c = "hoa_poll_votes";
  console.log(`\n✅ ${c} (new fields)`);
  await requireCollection(c, "pnpm create:polls");
  await addUnitField(c, "Ballots: the unit this vote is for. The row is the unit's vote; user is null.");
  await addMemberField(c, "cast_by", "Who last set this vote. Shown only to the unit's current owners.");
  await createField(c, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_poll_vote_log ───────────────────────────────────────────────────────

async function createVoteLog(): Promise<void> {
  const c = "hoa_poll_vote_log";
  console.log(`\n📜 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "history",
    note: "Who did what to a vote, and when. Append-only, written by the vote route; shown only to a unit's current owners.",
    display_template: "{{action}} {{at}}",
    hidden: true,
  });
  await addPollField(c);
  await addOrgField(c);
  await addUnitField(c, "Ballots: the unit whose vote this was.");
  await addMemberField(c, "member", "Who did it.");
  await createField(c, "action", {
    type: "string",
    schema: { is_nullable: false },
    meta: dropdown(choicesOf(VOTE_LOG_ACTIONS), { required: true }),
  });
  await createField(c, "option_ids", {
    type: "json",
    schema: { is_nullable: true },
    meta: { interface: "tags", special: ["cast-json"], width: "full", note: "The option keys after the action (empty when withdrawn)." },
  });
  await createField(c, "at", { type: "timestamp", schema: { is_nullable: false }, meta: { interface: "datetime", display: "datetime", required: true, width: "half" } });
}

async function main(): Promise<void> {
  console.log(`🚀 Decisions${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_members", "the members setup");
  await extendPolls();
  await extendUnits();
  await createOptions();
  await createOptionFiles("hoa_poll_options_images", "images", "images, at most 6");
  await createOptionFiles("hoa_poll_options_attachments", "attachments", "PDF attachments, at most 5");
  await createEligibleUnits();
  await extendVotes();
  await createVoteLog();
  console.log("\n🔐 Permissions: none. No policy reads or writes the new collections.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm migrate:poll-options, pnpm setup:permissions:audit, then pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
