/**
 * An in-memory community for the pages routes (docs/spec-pages.md), on the
 * spaces fixture's units, maps and people (spaces-db.ts, itself on the ideas
 * fixture's small Directus): an admin, a board seat, a `pages` helper (who
 * edits pages and holds no unit), the owner of 101, the owner of 102 and its
 * tenant, a past tenant, a plain member with no unit, a pending member, an
 * outsider, a signed-out visitor, and a second community.
 *
 * Records the live blocks name:
 *   decisions  dec-all (open, everyone), dec-owners (open, owners only),
 *              dec-draft, dec-closed (closed, results after close), and
 *              dec-foreign (the other community's)
 *   ideas      in Amenities: Bike racks (3 supports), Pool hours (anonymous,
 *              by 102's owner, 5), Rude idea (hidden, 102's owner's), Garden
 *              (1); in Parking: Visitor spots; elsewhere: Theirs
 *   documents  Rules (published, a draft, an older one), Minutes in folder
 *              f-minutes, and the other community's
 *   maps       map-plan (101's P-1, 102's P-2 and P-3), map-side (103 only)
 *
 * Pages:
 *   p-about    public, published, in the public menu; a content block with
 *              FILE.block, an FAQ; cover FILE.cover
 *   p-garage   members, published, pinned; every live block, a switched-off
 *              one, one with no record yet, one whose decision is gone
 *   p-owners   owners, published · p-tenants tenants, published
 *   p-board    board, a draft, pinned · p-quiet members, published, nav none
 *   p-pinned2  members, published, pinned · p-foreign the other community's
 *              public "about" page (the same slug)
 *
 * Files: record-page uploads in Records › Pages of each community; a loose
 * one no page names; a plain library image.
 */
import { vi } from "vitest";
import { ORG, OTHER, WHO as SPACE_WHO, spacesDb, stringsIn } from "./spaces-db";
import { RELATIONS, project, readSpec, stubIdeaGlobals, type IdeaState } from "./ideas-db";

export { ev, JPEG_BYTES } from "./ideas-db";
export { ORG, OTHER, stringsIn };
/** The user Directus stamps on a create made with the app's token. */
export const TOKEN_USER = "app-token-user";

Object.assign(RELATIONS, {
  hoa_pages: { organization: "hoa_organizations", cover: "directus_files", user_created: "directus_users" },
  hoa_organizations: { folder: "directus_folders" },
  directus_files: { folder: "directus_folders" },
  directus_folders: { parent: "directus_folders" },
  hoa_documents: { organization: "hoa_organizations", document_category: "hoa_document_categories", file: "directus_files", folder: "directus_folders" },
  hoa_document_categories: { organization: "hoa_organizations" },
});

export interface PageWho {
  userId: string | null;
  memberId: string | null;
  first_name?: string;
  last_name?: string;
  status: "active" | "pending" | "inactive" | null;
  residency?: "owner" | "tenant" | "none";
  admin?: boolean;
  board?: boolean;
  /** Works the `pages` area. */
  pages?: boolean;
}

export const WHO = {
  admin: { ...SPACE_WHO.admin, residency: "none" },
  board: { ...SPACE_WHO.board, residency: "none" },
  editor: { userId: "uEd", memberId: "mEd", first_name: "Eve", last_name: "Editor", status: "active", residency: "none", pages: true },
  owner: { ...SPACE_WHO.owner, residency: "owner" },
  neighbour: { ...SPACE_WHO.neighbour, residency: "owner" },
  tenant: { ...SPACE_WHO.tenant, residency: "tenant" },
  pastTenant: { ...SPACE_WHO.pastTenant, residency: "none" },
  side: { ...SPACE_WHO.side, residency: "owner" },
  plain: { ...SPACE_WHO.plain, residency: "none" },
  pending: { ...SPACE_WHO.pending, residency: "none" },
  outsider: { ...SPACE_WHO.outsider },
  nobody: { ...SPACE_WHO.nobody },
} satisfies Record<string, PageWho>;

const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const FILE = {
  cover: uuidOf(701),
  block: uuidOf(702),
  membersImg: uuidOf(703),
  loose: uuidOf(704),
  foreign: uuidOf(705),
  plain: uuidOf(706),
  boardImg: uuidOf(707),
  minutes: uuidOf(708),
  rules: uuidOf(709),
};

export const FOLDER = { root: "root-org-1", records: "rec-org-1", pages: "pages-org-1", minutes: "f-minutes", otherRoot: "root-org-2", otherRecords: "rec-org-2", otherPages: "pages-org-2", foreignFolder: "f-foreign" };

const content = (id: string, title: string, file?: string) => ({
  id, type: "content", enabled: true, title, body: `<p>${title}</p>`, layout: "text",
  ...(file ? { images: [{ file, alt: title }] } : {}),
});

/** The live blocks of the members' garage page, in order. */
export const GARAGE_BLOCKS = [
  content("b-intro", "Garage renovation", FILE.membersImg),
  { id: "b-dec-all", type: "decision", enabled: true, pollId: "dec-all" },
  { id: "b-dec-owners", type: "decision", enabled: true, pollId: "dec-owners" },
  { id: "b-dec-draft", type: "decision", enabled: true, pollId: "dec-draft" },
  { id: "b-dec-closed", type: "decision", enabled: true, pollId: "dec-closed" },
  { id: "b-dec-none", type: "decision", enabled: true, pollId: null },
  { id: "b-dec-gone", type: "decision", enabled: true, pollId: "dec-gone" },
  { id: "b-ideas-amen", type: "ideas", enabled: true, categoryId: "c-amen", limit: 3, sort: "supported" },
  { id: "b-ideas-all", type: "ideas", enabled: true, categoryId: null, limit: 6, sort: "new" },
  { id: "b-docs-rules", type: "documents", enabled: true, categoryId: "dc-rules", folderId: null, limit: 6 },
  { id: "b-docs-minutes", type: "documents", enabled: true, categoryId: null, folderId: FOLDER.minutes, limit: 6 },
  { id: "b-map", type: "space_map", enabled: true, mapId: "map-plan" },
  { id: "b-off", type: "decision", enabled: false, pollId: "dec-owners" },
];

const opts = (poll: string, org = ORG) => [
  { id: `${poll}-oa`, poll, organization: org, key: "a", sort: 1, label: "Option A" },
  { id: `${poll}-ob`, poll, organization: org, key: "b", sort: 2, label: "Option B" },
];

const FUTURE = "2099-01-01T00:00:00.000Z";

export function pagesDb(): Record<string, any[]> {
  const base = spacesDb();
  const people = Object.values(WHO as Record<string, PageWho>).filter((w) => w.userId);
  const links = base.hoa_member_units!;
  const page = (id: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, intro: null, cover: null, nav_icon: null, blocks: [], published_at: "2026-11-01T00:00:00.000Z",
    user_created: "uEd", date_created: "2026-11-01T00:00:00.000Z", date_updated: "2026-11-02T00:00:00.000Z", ...extra,
  });
  const file = (id: string, folder: string | null, description: string | null, filesize = 1000) => ({
    id, folder, description, type: "image/jpeg", filename_download: "page-image.jpg", filesize, width: 1200, height: 800,
  });
  return {
    ...base,
    directus_users: people.map((w) => ({ id: w.userId, first_name: w.first_name ?? null, last_name: w.last_name ?? null, avatar: null })),
    hoa_members: people
      .filter((w) => w.memberId)
      .map((w) => ({
        id: w.memberId, user: w.userId, organization: ORG, status: w.status,
        first_name: w.first_name ?? null, last_name: w.last_name ?? null, member_type: null,
        // The o2m the decision read expands (meSpec): the member's unit links.
        units: links.filter((l) => l.member_id === w.memberId).map((l) => ({ unit_id: l.unit_id, member_type: l.member_type, end_date: l.end_date, is_primary_unit: true })),
      })),
    hoa_organizations: [
      { id: ORG, slug: "oak", timezone: "America/New_York", folder: FOLDER.root, modules: { ideas: true } },
      { id: OTHER, slug: "elm", timezone: "America/Los_Angeles", folder: FOLDER.otherRoot, modules: null },
    ],
    directus_folders: [
      { id: FOLDER.root, parent: null, name: "Oak" },
      { id: FOLDER.records, parent: FOLDER.root, name: "Records" },
      { id: FOLDER.pages, parent: FOLDER.records, name: "Pages" },
      { id: FOLDER.minutes, parent: FOLDER.root, name: "Minutes" },
      { id: FOLDER.otherRoot, parent: null, name: "Elm" },
      { id: FOLDER.otherRecords, parent: FOLDER.otherRoot, name: "Records" },
      { id: FOLDER.otherPages, parent: FOLDER.otherRecords, name: "Pages" },
      { id: FOLDER.foreignFolder, parent: FOLDER.otherRoot, name: "Theirs" },
    ],
    directus_files: [
      ...base.directus_files!,
      file(FILE.cover, FOLDER.pages, "record-page", 4000),
      file(FILE.block, FOLDER.pages, "record-page", 3000),
      file(FILE.membersImg, FOLDER.pages, "record-page", 2000),
      file(FILE.boardImg, FOLDER.pages, "record-page", 1500),
      file(FILE.loose, FOLDER.pages, "record-page", 500),
      file(FILE.foreign, FOLDER.otherPages, "record-page", 700),
      file(FILE.plain, FOLDER.root, null, 800),
      { id: FILE.minutes, folder: FOLDER.minutes, description: null, type: "application/pdf", filename_download: "minutes-nov.pdf", filesize: 9000 },
      { id: FILE.rules, folder: FOLDER.root, description: null, type: "application/pdf", filename_download: "rules.pdf", filesize: 8000 },
    ],
    hoa_polls: [
      { id: "dec-all", kind: "poll", status: "open", title: "Repaint the garage?", organization: ORG, target_audience: "all", closes_at: FUTURE, date_created: "2026-11-01T00:00:00.000Z" },
      { id: "dec-owners", kind: "poll", status: "open", title: "Owners: new gate", organization: ORG, target_audience: "owners", closes_at: FUTURE, date_created: "2026-11-01T00:00:00.000Z" },
      { id: "dec-draft", kind: "poll", status: "draft", title: "Draft question", organization: ORG, target_audience: "all", date_created: "2026-11-01T00:00:00.000Z" },
      { id: "dec-closed", kind: "poll", status: "closed", title: "Closed question", organization: ORG, target_audience: "all", results_visibility: "after_close", closed_at: "2026-11-20T00:00:00.000Z", date_created: "2026-10-01T00:00:00.000Z" },
      { id: "dec-foreign", kind: "poll", status: "open", title: "Elsewhere vote", organization: OTHER, target_audience: "all", closes_at: FUTURE },
    ],
    hoa_poll_options: [...["dec-all", "dec-owners", "dec-draft", "dec-closed"].flatMap((p) => opts(p)), ...opts("dec-foreign", OTHER)],
    hoa_poll_votes: [
      { id: "v-1", poll: "dec-all", organization: ORG, option_id: "dec-all-oa", user: "uN", unit: null, cast_by: "mN", date_created: "2026-11-03T00:00:00.000Z" },
      { id: "v-2", poll: "dec-all", organization: ORG, option_id: "dec-all-ob", user: "uO", unit: null, cast_by: "mO", date_created: "2026-11-03T00:00:00.000Z" },
      { id: "v-3", poll: "dec-closed", organization: ORG, option_id: "dec-closed-oa", user: "uN", unit: null, cast_by: "mN", date_created: "2026-10-03T00:00:00.000Z" },
    ],
    hoa_poll_eligible_units: [],
    hoa_poll_vote_log: [],
    hoa_poll_options_images: [],
    hoa_poll_options_attachments: [],
    hoa_idea_categories: [
      { id: "c-amen", organization: ORG, label: "Amenities", sort: 1, archived: false },
      { id: "c-park", organization: ORG, label: "Parking", sort: 2, archived: false },
      { id: "c-foreign", organization: OTHER, label: "Theirs", sort: 1, archived: false },
    ],
    hoa_ideas: [
      { id: "i-bike", organization: ORG, title: "Bike racks", body: "By the gate.", category: "c-amen", status: "submitted", is_anonymous: false, is_hidden: false, support_count: 3, comment_count: 0, user_created: "uO", date_created: "2026-11-01T10:00:00.000Z", date_updated: "2026-11-01T10:00:00.000Z" },
      { id: "i-pool", organization: ORG, title: "Pool hours", body: "Later on Fridays.", category: "c-amen", status: "under_review", is_anonymous: true, is_hidden: false, support_count: 5, comment_count: 0, user_created: "uN", date_created: "2026-11-02T10:00:00.000Z", date_updated: "2026-11-02T10:00:00.000Z" },
      { id: "i-rude", organization: ORG, title: "Rude idea", body: "…", category: "c-amen", status: "submitted", is_anonymous: false, is_hidden: true, hidden_reason: "Offensive", support_count: 9, comment_count: 0, user_created: "uN", date_created: "2026-11-03T10:00:00.000Z", date_updated: "2026-11-03T10:00:00.000Z" },
      { id: "i-garden", organization: ORG, title: "Garden", body: "Raised beds.", category: "c-amen", status: "approved", is_anonymous: false, is_hidden: false, support_count: 1, comment_count: 0, user_created: "uO", date_created: "2026-10-01T10:00:00.000Z", date_updated: "2026-10-01T10:00:00.000Z" },
      { id: "i-visit", organization: ORG, title: "Visitor spots", body: "Two more.", category: "c-park", status: "submitted", is_anonymous: false, is_hidden: false, support_count: 0, comment_count: 0, user_created: "uT", date_created: "2026-11-04T10:00:00.000Z", date_updated: "2026-11-04T10:00:00.000Z" },
      { id: "i-foreign", organization: OTHER, title: "Theirs idea", body: "…", category: "c-foreign", status: "submitted", is_anonymous: false, is_hidden: false, support_count: 0, comment_count: 0, user_created: "uX", date_created: "2026-11-05T10:00:00.000Z", date_updated: "2026-11-05T10:00:00.000Z" },
    ],
    hoa_idea_supports: [{ id: "s-1", idea: "i-pool", organization: ORG, member: "mO", user: "uO", date_created: "2026-11-03T12:00:00.000Z" }],
    hoa_ideas_images: [],
    hoa_idea_events: [],
    hoa_idea_reports: [],
    hoa_comments: [],
    hoa_projects: [],
    hoa_board_members: [],
    hoa_document_categories: [
      { id: "dc-rules", organization: ORG, name: "Rules", status: "published" },
      { id: "dc-foreign", organization: OTHER, name: "Theirs", status: "published" },
    ],
    hoa_documents: [
      { id: "d-rules", organization: ORG, title: "House rules", status: "published", document_category: "dc-rules", folder: FOLDER.root, file: FILE.rules, date_published: "2026-09-01T00:00:00.000Z", date_created: "2026-09-01T00:00:00.000Z" },
      { id: "d-rules-old", organization: ORG, title: "House rules 2025", status: "published", document_category: "dc-rules", folder: FOLDER.root, file: null, date_published: "2025-09-01T00:00:00.000Z", date_created: "2025-09-01T00:00:00.000Z" },
      { id: "d-rules-draft", organization: ORG, title: "Draft rules", status: "draft", document_category: "dc-rules", folder: FOLDER.root, file: null, date_published: null, date_created: "2026-11-01T00:00:00.000Z" },
      { id: "d-minutes", organization: ORG, title: "November minutes", status: "published", document_category: null, folder: FOLDER.minutes, file: FILE.minutes, date_published: "2026-11-20T00:00:00.000Z", date_created: "2026-11-20T00:00:00.000Z" },
      { id: "d-foreign", organization: OTHER, title: "Their bylaws", status: "published", document_category: "dc-foreign", folder: FOLDER.foreignFolder, file: null, date_published: "2026-11-01T00:00:00.000Z", date_created: "2026-11-01T00:00:00.000Z" },
    ],
    hoa_pages: [
      page("p-about", {
        title: "About the building", slug: "about", intro: "Who we are.", cover: FILE.cover, visibility: "public", status: "published", nav_slot: "public_menu", sort: 1,
        // A live block a public page should never hold (written past the editor): the reads drop it.
        blocks: [content("b-about", "Our story", FILE.block), { id: "b-faq", type: "faq", enabled: true, title: "Questions", items: [{ question: "Pets?", answer: "Yes." }] }, { id: "b-sneak", type: "decision", enabled: true, pollId: "dec-all" }],
      }),
      page("p-garage", { title: "Garage renovation", slug: "garage", intro: "The plan.", visibility: "members", status: "published", nav_slot: "pinned", nav_icon: "car", sort: 2, blocks: GARAGE_BLOCKS }),
      page("p-owners", { title: "Owners' corner", slug: "owners", visibility: "owners", status: "published", nav_slot: "pages", sort: 3 }),
      page("p-tenants", { title: "Tenants' corner", slug: "tenants", visibility: "tenants", status: "published", nav_slot: "pages", sort: 4 }),
      page("p-board", { title: "Board notes", slug: "board-notes", visibility: "board", status: "draft", nav_slot: "pinned", sort: 5, published_at: null, blocks: [content("b-board", "Notes", FILE.boardImg)] }),
      page("p-quiet", { title: "Quiet page", slug: "quiet", visibility: "members", status: "published", nav_slot: "none", sort: 6 }),
      page("p-pinned2", { title: "Parking rules", slug: "parking", visibility: "members", status: "published", nav_slot: "pinned", sort: 7 }),
      { ...page("p-foreign", { title: "About Elm", slug: "about", visibility: "public", status: "published", nav_slot: "public_menu", sort: 1, cover: FILE.foreign, blocks: [content("b-elm", "Elm", FILE.foreign)] }), organization: OTHER },
    ],
  };
}

/** The role context resolveRoleContext would give `who` (the fields pages, decisions, ideas and spaces read). */
export function pagesContextOf(who: PageWho, orgId: string) {
  const here = orgId === ORG && !!who.memberId;
  const active = here && who.status === "active";
  const admin = here && !!who.admin;
  const board = active && !!who.board;
  return {
    orgId,
    membershipId: here ? who.memberId : null,
    active,
    residency: active ? (who.residency ?? "none") : "none",
    hats: { admin, board, manager: false },
    areas: {
      pages: { canWork: admin || (active && !!who.pages), isNotified: false },
      feedback: { canWork: admin, isNotified: false },
      spaces: { canWork: admin, isNotified: false },
      projects: { canWork: admin, isNotified: false },
    },
  };
}

export type PageState = Omit<IdeaState, "who"> & { who: PageWho };

/**
 * The ideas fixture's globals (the small Directus, sessions, storage), with
 * the pages role context, the storage folders, the folder walk, a readFile
 * that honours `fields`, and Directus's `user-created` stamp on a page.
 */
export function stubPageGlobals(state: PageState) {
  const fixture = stubIdeaGlobals(state as unknown as IdeaState);
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    state.requests.push("batch+context");
    // The real getRoleContextWith refuses a key in its own rc_ namespace.
    for (const k of Object.keys(specs)) {
      if (k.startsWith("rc_")) throw new Error(`batch key ${k} uses the reserved rc_ prefix`);
    }
    const context = pagesContextOf(state.who, orgId);
    const rows = Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, readSpec(state.db, spec)]));
    const here = orgId === ORG && !!state.who.memberId;
    return { context, allowed: here && (state.who.status === "active" || state.who.status === "pending"), rows };
  });
  vi.stubGlobal("ensureOrgStorage", async (orgId: string) =>
    orgId === ORG
      ? { rootId: FOLDER.root, map: { "records/pages": FOLDER.pages } }
      : { rootId: FOLDER.otherRoot, map: { "records/pages": FOLDER.otherPages } }
  );
  vi.stubGlobal("isWithinOrgRoot", async (rootId: string, folderId: string | null | undefined) => {
    let current: string | null = folderId ?? null;
    for (let i = 0; i < 10 && current; i++) {
      if (current === rootId) return true;
      current = (state.db.directus_folders ?? []).find((f) => f.id === current)?.parent ?? null;
    }
    return false;
  });
  const base = (globalThis as any).getTypedDirectus as () => { request: (cmd: any) => Promise<any> };
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (cmd: any) => {
      if (cmd?.cmd === "readFile" && cmd.query?.fields) {
        state.requests.push("readFile:directus_files");
        const file = (state.db.directus_files ?? []).find((f) => f.id === cmd.id);
        if (!file) throw Object.assign(new Error("not found"), { statusCode: 404 });
        return project(state.db, "directus_files", file, cmd.query.fields);
      }
      if (cmd?.cmd === "create" && cmd.collection === "hoa_pages") {
        // Directus's `user-created` special: the app token's own user.
        return base().request({ ...cmd, data: { ...cmd.data, user_created: TOKEN_USER } });
      }
      return base().request(cmd);
    },
  }));
  return fixture;
}

/** The SDK, as the ideas fixture builds its commands, with readFile's query and readFiles. */
export async function pagesSdkMock() {
  const base = (await import("./ideas-db")).sdkMock();
  return {
    ...base,
    readFile: (id: string, query?: any) => ({ cmd: "readFile", id, query }),
    readFiles: (query: any) => ({ cmd: "read", collection: "directus_files", query }),
    readFolders: (query: any) => ({ cmd: "read", collection: "directus_folders", query }),
  };
}

/** What another unit's or community's records would show if they leaked. */
export const OTHERS_SECRETS = [
  // 102's spaces (spaces-db.ts NEIGHBOUR_SECRETS, the ones a 101 owner must not see)
  "P-2", "P-3", "s-p2", "s-p3", "u102", "Neighbour's note", "Low clearance",
  // the other community
  "Elsewhere vote", "dec-foreign", "Theirs idea", "i-foreign", "Their bylaws", "d-foreign", "About Elm", "c-foreign", "dc-foreign",
];
