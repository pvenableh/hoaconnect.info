/**
 * Pages (docs/spec-pages.md, "The records"): a community's own pages, each a
 * titled, ordered list of blocks with a visibility, a status and a place in
 * the nav.
 *
 *   hoa_pages   one page: title, slug (its address /[slug]/p/<slug>), intro,
 *               cover (a record file, record-page), visibility, status,
 *               nav_slot, nav_icon, the body as JSON (PageBlock[],
 *               core/shared/pages/blocks.ts), sort, published_at
 *
 * The body is JSON, not rows, as the landing's sections already are: a page is
 * read and saved whole and nothing queries inside a block.
 *
 * No permissions here: no Directus policy reads or writes it. Every read and
 * write is a route under /api/org/pages (or /api/public/pages for a published
 * public page) with the app's token, so the collection stays at permission
 * level none. app-token creates are authored as the token's user, so the
 * create route sets user_created in a second write.
 *
 * Run with: pnpm create:pages   (add --dry-run to report only)
 * Then:     pnpm generate:types
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token), hoa_organizations.
 * Idempotent: everything is created only when absent.
 */
import {
  DEFAULT_PAGE_NAV_SLOT,
  DEFAULT_PAGE_STATUS,
  DEFAULT_PAGE_VISIBILITY,
  MAX_PAGE_BLOCKS,
  MAX_PAGE_INTRO_LENGTH,
  MAX_PAGE_NAV_ICON_LENGTH,
  MAX_PAGE_SLUG_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
  PAGE_NAV_SLOTS,
  PAGE_STATUSES,
  PAGE_VISIBILITIES,
} from "../core/shared/pages/records";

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

async function addDateCreated(collection: string): Promise<void> {
  await createField(collection, "date_created", { type: "timestamp", meta: { special: ["date-created"], interface: "datetime", readonly: true, hidden: true } });
}

const longText = (note: string) => ({
  type: "text",
  schema: { is_nullable: true },
  meta: { interface: "input-multiline", width: "full", note },
});

async function addDateUpdated(collection: string): Promise<void> {
  await createField(collection, "date_updated", { type: "timestamp", meta: { special: ["date-updated"], interface: "datetime", readonly: true, hidden: true } });
}

// ── hoa_pages ───────────────────────────────────────────────────────────────

async function createPages(): Promise<void> {
  const c = "hoa_pages";
  console.log(`\n📄 ${c}`);
  await createCollection(c, {
    collection: c,
    icon: "article",
    note: "A community's own page: written blocks and live blocks (a decision, the ideas board, a document list, a space map). Read and written only through /api/org/pages and /api/public/pages.",
    display_template: "{{title}}",
    sort_field: "sort",
    hidden: true,
  });
  await addOrgField(c);
  await createField(c, "title", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_PAGE_TITLE_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: `The page heading and its tab title. At most ${MAX_PAGE_TITLE_LENGTH} characters.` },
  });
  await createField(c, "slug", {
    type: "string",
    schema: { is_nullable: false, max_length: MAX_PAGE_SLUG_LENGTH },
    meta: { interface: "input", required: true, width: "half", note: "Lowercase letters, digits and dashes; unique in the community (checked by the route). The address is /[slug]/p/<slug>." },
  });
  await createField(c, "intro", longText(`A line under the title. At most ${MAX_PAGE_INTRO_LENGTH} characters.`));
  await createField(c, "cover", {
    type: "uuid",
    schema: { is_nullable: true },
    meta: { interface: "file-image", special: ["file"], width: "half", note: "Optional header image: a record file (record-page) in Records › Pages, served through the asset proxy." },
  });
  await createRelation({ collection: c, field: "cover", related_collection: "directus_files", meta: { one_field: null, sort_field: null }, schema: { on_delete: "SET NULL" } });
  await createField(c, "visibility", {
    type: "string",
    schema: { is_nullable: false, default_value: DEFAULT_PAGE_VISIBILITY },
    meta: dropdown(choicesOf(PAGE_VISIBILITIES), { required: true, note: "Who may open it. Members, owners, tenants and board reach whom a meeting with that audience reaches; public adds anyone." }),
  });
  await createField(c, "status", {
    type: "string",
    schema: { is_nullable: false, default_value: DEFAULT_PAGE_STATUS },
    meta: dropdown(choicesOf(PAGE_STATUSES), { required: true, note: "A draft is seen only by those who edit pages." }),
  });
  await createField(c, "nav_slot", {
    type: "string",
    schema: { is_nullable: false, default_value: DEFAULT_PAGE_NAV_SLOT },
    meta: dropdown(choicesOf(PAGE_NAV_SLOTS), { required: true, note: "None: by its link only. Pages: in the pages list. Pinned: also its own nav entry (3 at most). Public menu: a link in the public site's nav (public pages only)." }),
  });
  await createField(c, "nav_icon", {
    type: "string",
    schema: { is_nullable: true, max_length: MAX_PAGE_NAV_ICON_LENGTH },
    meta: { interface: "input", width: "half", note: "A lucide icon name for a pinned or menu link. Checked by the route." },
  });
  await createField(c, "blocks", {
    type: "json",
    schema: { is_nullable: true },
    meta: { interface: "input-code", options: { language: "json" }, special: ["cast-json"], width: "full", note: `The body, in order: PageBlock[] (core/shared/pages/blocks.ts). At most ${MAX_PAGE_BLOCKS} blocks and 200 KB. Live blocks name a record, never copy it.` },
  });
  await createField(c, "sort", { type: "integer", schema: { is_nullable: true }, meta: { interface: "input", width: "half", hidden: true } });
  await createField(c, "published_at", {
    type: "timestamp",
    schema: { is_nullable: true },
    meta: { interface: "datetime", readonly: true, width: "half", note: "First publish. Kept when the page goes back to draft." },
  });
  // App-token creates are authored as the token's user: the create route sets the author in a second write.
  await createField(c, "user_created", { type: "uuid", meta: { special: ["user-created"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_created", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateCreated(c);
  await createField(c, "user_updated", { type: "uuid", meta: { special: ["user-updated"], interface: "select-dropdown-m2o", display: "user", readonly: true, hidden: true } });
  await createRelation({ collection: c, field: "user_updated", related_collection: "directus_users", schema: { on_delete: "SET NULL" } });
  await addDateUpdated(c);
}

async function main(): Promise<void> {
  console.log(`🚀 Pages${DRY_RUN ? " (dry run)" : ""}`);
  await requireCollection("hoa_organizations", "the organizations setup");
  await createPages();
  console.log("\n🔐 Permissions: none. No policy reads or writes hoa_pages.");
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done. Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
