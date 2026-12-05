/**
 * The pages routes (docs/spec-pages.md, "Routes", "Who sees a page", "Who may
 * edit", "Limits"; Decided 2–5): the list and the pinned pages, one page by
 * its slug (a page the caller may not open is the same 404 as a missing one),
 * drafts for editors only, preview as an audience, create with the author in
 * a second write and the limit, every PATCH rule (slug, nav slot and
 * visibility together, `live_block_on_public`, `bad_ref`, `bad_file`, first
 * publish), order, delete with its files given back.
 * Against the in-memory community (__fixtures__/pages-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, FOLDER, ORG, OTHER, TOKEN_USER, WHO, ev, pagesDb, stubPageGlobals, type PageState } from "./__fixtures__/pages-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/pages-db")).pagesSdkMock());

type Handler = (e: any) => Promise<any>;
const state: PageState = { who: WHO.admin, db: pagesDb(), storage: {}, requests: [] };
const h: Record<string, Handler> = {};

beforeAll(async () => {
  stubPageGlobals(state);
  h.list = (await import("#core/server/api/org/pages/index.get")).default as Handler;
  h.get = (await import("#core/server/api/org/pages/by-slug/[pageSlug].get")).default as Handler;
  h.create = (await import("#core/server/api/org/pages/index.post")).default as Handler;
  h.patch = (await import("#core/server/api/org/pages/[id].patch")).default as Handler;
  h.remove = (await import("#core/server/api/org/pages/[id].delete")).default as Handler;
  h.order = (await import("#core/server/api/org/pages/order.put")).default as Handler;
  h.folders = (await import("#core/server/api/org/pages/folders.get")).default as Handler;
});

beforeEach(() => {
  state.db = pagesDb();
  state.who = WHO.admin;
  state.requests = [];
  state.storage = {};
});

const list = (query: Record<string, unknown> = { orgId: ORG }) => h.list!(ev({ query }));
const one = (pageSlug: string, query: Record<string, unknown> = {}) => h.get!(ev({ params: { pageSlug }, query: { orgId: ORG, ...query } }));
const create = (body: Record<string, unknown>) => h.create!(ev({ body: { orgId: ORG, ...body } }));
const patch = (id: string, body: Record<string, unknown>) => h.patch!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const remove = (id: string) => h.remove!(ev({ params: { id }, query: { orgId: ORG } }));
const order = (ids: unknown) => h.order!(ev({ body: { orgId: ORG, ids } }));
const row = (id: string) => state.db.hoa_pages!.find((p) => p.id === id);
const as = (who: keyof typeof WHO) => (state.who = WHO[who]);

describe("GET / — the pages list", () => {
  it("401 without a session", async () => {
    as("nobody");
    await expect(list()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("a member: the published pages they reach with a nav slot, in order, no bodies; the pinned ones apart", async () => {
    as("owner");
    const answer = await list();
    expect(answer.pages.map((p: any) => p.slug)).toEqual(["about", "garage", "owners", "parking"]);
    expect(answer.pinned.map((p: any) => p.slug)).toEqual(["garage", "parking"]);
    expect(answer.canEdit).toBe(false);
    expect(answer.edit).toBeUndefined();
    expect(Object.keys(answer.pages[1]).sort()).toEqual(["id", "intro", "nav_icon", "nav_slot", "slug", "sort", "title"]);
    expect(JSON.stringify(answer)).not.toContain("blocks");
  });

  it("each visibility reaches its own: a tenant the tenants' page, a board seat none of the residents' pages but not the draft", async () => {
    as("tenant");
    expect((await list()).pages.map((p: any) => p.slug)).toEqual(["about", "garage", "tenants", "parking"]);
    as("board");
    expect((await list()).pages.map((p: any) => p.slug)).toEqual(["about", "garage", "parking"]);
    as("pastTenant");
    expect((await list()).pages.map((p: any) => p.slug)).toEqual(["about", "garage", "parking"]);
  });

  it("a pending member and an outsider: public pages only", async () => {
    for (const who of ["pending", "outsider"] as const) {
      as(who);
      const answer = await list();
      expect(answer.pages.map((p: any) => p.slug), who).toEqual(["about"]);
      expect(answer.pinned).toEqual([]);
    }
  });

  it("an editor: every page with status, visibility, block count, author and dates, and the count against the limit; drafts stay off the nav list", async () => {
    as("editor");
    const answer = await list();
    expect(answer.canEdit).toBe(true);
    expect(answer.pages.map((p: any) => p.slug)).not.toContain("board-notes");
    expect(answer.pinned.map((p: any) => p.slug)).toEqual(["garage", "parking"]);
    expect(answer.edit).toMatchObject({ count: 7, limit: 12 });
    const board = answer.edit.pages.find((p: any) => p.slug === "board-notes");
    expect(board).toMatchObject({ status: "draft", visibility: "board", blockCount: 1, author: { id: "uEd", name: "Eve Editor" }, published_at: null });
    expect(answer.edit.pages.find((p: any) => p.slug === "about")).toMatchObject({ blockCount: 2, cover: { id: FILE.cover } });
    expect(JSON.stringify(answer)).not.toContain("About Elm");
  });

  it("a board seat alone does not edit", async () => {
    as("board");
    expect((await list()).canEdit).toBe(false);
  });

  it("one request: the pages ride with the role context; by slug as well as by id", async () => {
    as("owner");
    await list({ slug: "oak" });
    expect(state.requests).toEqual(["batch+context"]);
  });
});

describe("GET /by-slug/:pageSlug", () => {
  it("401 without a session", async () => {
    as("nobody");
    await expect(one("garage")).rejects.toMatchObject({ statusCode: 401 });
  });

  it("a page the caller may not open answers exactly as one that does not exist", async () => {
    const answers: string[] = [];
    const cases: Array<[keyof typeof WHO, string]> = [
      ["tenant", "owners"], ["owner", "tenants"], ["owner", "board-notes"], ["board", "board-notes"],
      ["pending", "garage"], ["outsider", "garage"], ["owner", "no-such-page"], ["admin", "no-such-page"],
    ];
    for (const [who, slug] of cases) {
      as(who);
      const e = await one(slug).catch((x) => x);
      answers.push(JSON.stringify({ s: e.statusCode, m: e.message, d: e.data ?? null }));
    }
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!)).toMatchObject({ s: 404 });
  });

  it("another community's page of the same slug is never found here", async () => {
    as("owner");
    const { page } = await one("about");
    expect(page).toMatchObject({ id: "p-about", title: "About the building" });
  });

  it("drafts: whoever edits pages opens them, nobody else", async () => {
    as("editor");
    await expect(one("board-notes")).resolves.toMatchObject({ page: { id: "p-board", status: "draft" }, canEdit: true });
    as("admin");
    await expect(one("board-notes")).resolves.toMatchObject({ page: { status: "draft" } });
  });

  it("a public page gives written blocks only, to a signed-in member and to an editor", async () => {
    for (const who of ["owner", "editor", "outsider"] as const) {
      as(who);
      const { blocks } = await one("about");
      expect(blocks.map((b: any) => b.type), who).toEqual(["content", "faq"]);
    }
  });

  it("a member gets no editor fields: no body, no missing, no status", async () => {
    as("owner");
    const answer = await one("garage");
    expect(answer.canEdit).toBe(false);
    expect(answer.body).toBeUndefined();
    expect(answer.missing).toBeUndefined();
    expect(answer.page.status).toBeUndefined();
  });

  it("an editor gets the stored body, switched-off blocks included, and the blocks whose record is gone", async () => {
    as("editor");
    const answer = await one("garage");
    expect(answer.body.map((b: any) => b.id)).toContain("b-off");
    expect(answer.missing).toEqual(["b-dec-gone"]);
    expect(answer.blocks.map((b: any) => b.id)).not.toContain("b-off");
  });

  it("preview: only an editor, only a known audience", async () => {
    as("owner");
    await expect(one("garage", { preview: "owners" })).rejects.toMatchObject({ statusCode: 403 });
    as("editor");
    await expect(one("garage", { preview: "everyone" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_preview" } });
  });

  it("preview as an audience: live blocks as samples, a decision only where that audience would see it", async () => {
    as("editor");
    const tenants = await one("garage", { preview: "tenants" });
    expect(tenants.preview).toEqual({ audience: "tenants", opens: true });
    const ids = tenants.blocks.map((b: any) => b.id);
    expect(ids).toEqual(["b-intro", "b-dec-all", "b-dec-closed", "b-ideas-amen", "b-ideas-all", "b-docs-rules", "b-docs-minutes", "b-map"]);
    expect(tenants.blocks.filter((b: any) => b.type !== "content").every((b: any) => b.sample === true)).toBe(true);
    // Samples carry the block's settings, never the record.
    expect(JSON.stringify(tenants.blocks)).not.toContain("Repaint the garage?");
    const owners = await one("garage", { preview: "owners" });
    expect(owners.blocks.map((b: any) => b.id)).toContain("b-dec-owners");
  });

  it("preview as an audience the page does not reach: opens false, no blocks", async () => {
    as("editor");
    const answer = await one("owners", { preview: "tenants" });
    expect(answer.preview).toEqual({ audience: "tenants", opens: false });
    expect(answer.blocks).toEqual([]);
  });
});

describe("POST / — a new page", () => {
  it("a draft for members, listed once published, last in order; slug from the title, made unique", async () => {
    as("editor");
    const { page } = await create({ title: "  About " });
    expect(page).toMatchObject({ title: "About", slug: "about-2", status: "draft", visibility: "members", nav_slot: "pages", sort: 8, blockCount: 0 });
    expect(row(page.id)).toMatchObject({ organization: ORG, blocks: [], published_at: null });
  });

  it("the author is the editor, set in a second write after Directus stamps the token's user", async () => {
    as("editor");
    const { page } = await create({ title: "Pool" });
    expect(row(page.id)!.user_created).toBe("uEd");
    expect(row(page.id)!.user_created).not.toBe(TOKEN_USER);
    expect(page.author).toMatchObject({ id: "uEd" });
    expect(state.requests).toEqual(["batch+context", "create:hoa_pages", "update:hoa_pages"]);
  });

  it("a slug sent must be a slug and free", async () => {
    as("editor");
    await expect(create({ title: "Pool", pageSlug: "Pool Rules!" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_slug" } });
    await expect(create({ title: "Pool", pageSlug: "garage" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate_slug" } });
    await expect(create({ title: "Pool", pageSlug: "POOL" })).resolves.toMatchObject({ page: { slug: "pool" } });
    // The other community's "about" is no conflict here, nor ours there.
    await expect(create({ title: "x", pageSlug: "about", orgId: OTHER })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("a title is required and at most 80 characters", async () => {
    as("editor");
    await expect(create({ title: "  " })).rejects.toMatchObject({ statusCode: 400, data: { reason: "empty_title" } });
    await expect(create({ title: "x".repeat(81) })).rejects.toMatchObject({ statusCode: 400, data: { reason: "title_too_long" } });
  });

  it("the 13th page is refused with the count, drafts counted", async () => {
    as("admin");
    for (let i = 0; i < 5; i++) await create({ title: `Page ${i}` });
    const e = await create({ title: "One too many" }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 409, data: { reason: "page_limit", count: 12, limit: 12 } });
    expect(state.db.hoa_pages!.filter((p) => p.organization === ORG)).toHaveLength(12);
  });

  it("403 for anyone who does not edit pages: a member, a board seat, a pending member", async () => {
    for (const who of ["owner", "board", "pending", "outsider"] as const) {
      as(who);
      await expect(create({ title: "Mine" }), who).rejects.toMatchObject({ statusCode: 403 });
    }
  });
});

describe("PATCH /:id", () => {
  it("edits the text fields; a slug another page has is 409, one of another community is free", async () => {
    as("editor");
    await expect(patch("p-garage", { title: "Garage works", intro: "  Phase 2.  ", navIcon: "lucide:warehouse" })).resolves.toMatchObject({
      page: { title: "Garage works", intro: "Phase 2.", nav_icon: "warehouse" },
    });
    await expect(patch("p-garage", { pageSlug: "owners" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate_slug" } });
    await expect(patch("p-garage", { pageSlug: "bad slug" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_slug" } });
    await expect(patch("p-garage", { pageSlug: "garage-works" })).resolves.toMatchObject({ page: { slug: "garage-works" } });
    await expect(patch("p-quiet", { pageSlug: "about" })).rejects.toMatchObject({ statusCode: 409 });
    await expect(patch("p-garage", { navIcon: "<svg>" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_icon" } });
    await expect(patch("p-garage", { intro: "x".repeat(601) })).rejects.toMatchObject({ statusCode: 400, data: { reason: "intro_too_long" } });
  });

  it("unknown visibility, status or nav slot is refused", async () => {
    as("editor");
    await expect(patch("p-quiet", { visibility: "everyone" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_visibility" } });
    await expect(patch("p-quiet", { status: "live" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_status" } });
    await expect(patch("p-quiet", { navSlot: "footer" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_nav_slot" } });
  });

  it("the public menu is for public pages; a menu page turning members-only must move its slot in the same write", async () => {
    as("editor");
    await expect(patch("p-quiet", { navSlot: "public_menu" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "menu_needs_public" } });
    await expect(patch("p-about", { visibility: "members" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "menu_needs_public" } });
    expect(row("p-about")!.visibility).toBe("public");
    await expect(patch("p-about", { visibility: "members", navSlot: "pages" })).resolves.toMatchObject({ page: { visibility: "members", nav_slot: "pages" } });
  });

  it("at most 3 pinned", async () => {
    as("editor");
    await expect(patch("p-quiet", { navSlot: "pinned" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "pin_limit" } });
    await patch("p-board", { navSlot: "pages" });
    await expect(patch("p-quiet", { navSlot: "pinned" })).resolves.toMatchObject({ page: { nav_slot: "pinned" } });
  });

  it("live_block_on_public: a body with a live block on a public page, and only the visibility moving to public over a stored live block", async () => {
    as("editor");
    await expect(patch("p-about", { blocks: [{ id: "x", type: "decision", enabled: true, pollId: "dec-all" }] })).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: "live_block_on_public" },
    });
    await expect(patch("p-garage", { visibility: "public" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "live_block_on_public" } });
    await expect(patch("p-garage", { visibility: "public", blocks: [{ id: "c", type: "content", body: "Hi" }] })).resolves.toMatchObject({
      page: { visibility: "public", blockCount: 1 },
    });
    // Without live blocks, a members' page may turn public alone.
    await expect(patch("p-quiet", { visibility: "public" })).resolves.toMatchObject({ page: { visibility: "public" } });
  });

  it("too many blocks or too large is refused, not truncated", async () => {
    as("editor");
    const many = Array.from({ length: 41 }, (_, i) => ({ id: `c${i}`, type: "content", body: "x" }));
    await expect(patch("p-quiet", { blocks: many })).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_many_blocks" } });
    const big = [{ id: "c", type: "content", body: "x".repeat(210 * 1024) }];
    await expect(patch("p-quiet", { blocks: big })).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_large" } });
  });

  it("bad_ref: a record of another community or one that does not exist; a block with no record yet is fine", async () => {
    as("editor");
    const live = (b: Record<string, unknown>) => patch("p-quiet", { blocks: [{ id: "l", enabled: true, ...b }] });
    for (const b of [
      { type: "decision", pollId: "dec-foreign" },
      { type: "decision", pollId: "dec-nope" },
      { type: "ideas", categoryId: "c-foreign" },
      { type: "documents", categoryId: "dc-foreign" },
      { type: "documents", folderId: FOLDER.foreignFolder },
      { type: "space_map", mapId: "map-foreign" },
    ]) {
      await expect(live(b), JSON.stringify(b)).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_ref" } });
    }
    for (const b of [
      { type: "decision", pollId: null },
      { type: "decision", pollId: "dec-draft" },
      { type: "ideas", categoryId: null },
      { type: "ideas", categoryId: "c-park" },
      { type: "documents", folderId: FOLDER.minutes },
      { type: "space_map", mapId: "map-side" },
    ]) {
      await expect(live(b), JSON.stringify(b)).resolves.toBeTruthy();
    }
  });

  it("a ref the stored body already had stays, even when its record is gone", async () => {
    as("editor");
    const blocks = row("p-garage")!.blocks.map((b: any) => (b.id === "b-intro" ? { ...b, title: "Renovation" } : b));
    await expect(patch("p-garage", { blocks })).resolves.toMatchObject({ page: { blockCount: 13 } });
  });

  it("checks the sent refs in the same request as the role context", async () => {
    as("editor");
    await patch("p-quiet", { blocks: [{ id: "l", type: "decision", enabled: true, pollId: "dec-all" }] });
    expect(state.requests.filter((r) => r.startsWith("batch"))).toEqual(["batch+context"]);
  });

  it("published_at is set on the first publish only", async () => {
    as("editor");
    await patch("p-board", { status: "published" });
    const first = row("p-board")!.published_at;
    expect(first).toBeTruthy();
    await patch("p-board", { status: "draft" });
    expect(row("p-board")!.published_at).toBe(first);
    row("p-board")!.published_at = "2026-01-01T00:00:00.000Z";
    await patch("p-board", { status: "published" });
    expect(row("p-board")!.published_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("bad_file: a cover or block image that is not this community's page upload", async () => {
    as("editor");
    for (const file of [FILE.foreign, FILE.plain, "00000000-0000-4000-8000-000000000999"]) {
      await expect(patch("p-quiet", { cover: file }), file).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_file" } });
      await expect(patch("p-quiet", { blocks: [{ id: "c", type: "content", images: [{ file }] }] }), file).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_file" } });
    }
    await expect(patch("p-quiet", { cover: FILE.loose })).resolves.toMatchObject({ page: { cover: { id: FILE.loose } } });
  });

  it("a file the page stops naming, and no other page names, is deleted and its bytes given back", async () => {
    as("editor");
    await patch("p-about", { cover: null });
    expect(state.db.directus_files!.some((f) => f.id === FILE.cover)).toBe(false);
    expect(state.storage[ORG]).toBe(-4000);
    // The block image stays: the body still names it.
    expect(state.db.directus_files!.some((f) => f.id === FILE.block)).toBe(true);
    // A file another page names too stays.
    row("p-quiet")!.cover = FILE.membersImg;
    await patch("p-garage", { blocks: [] });
    expect(state.db.directus_files!.some((f) => f.id === FILE.membersImg)).toBe(true);
  });

  it("403 for a non-editor, 404 for another community's page", async () => {
    as("owner");
    await expect(patch("p-garage", { title: "Mine" })).rejects.toMatchObject({ statusCode: 403 });
    as("board");
    await expect(patch("p-garage", { title: "Mine" })).rejects.toMatchObject({ statusCode: 403 });
    as("admin");
    await expect(patch("p-foreign", { title: "Mine" })).rejects.toMatchObject({ statusCode: 404 });
    expect(row("p-foreign")!.title).toBe("About Elm");
  });
});

describe("PUT /order", () => {
  it("every page once, in its new order; only moved rows written", async () => {
    as("editor");
    const ids = ["p-quiet", "p-about", "p-garage", "p-owners", "p-tenants", "p-board", "p-pinned2"];
    await expect(order(ids)).resolves.toEqual({ ids });
    expect(ids.map((id) => row(id)!.sort)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    as("owner");
    expect((await list()).pages.map((p: any) => p.slug)).toEqual(["about", "garage", "owners", "parking"]);
  });

  it("refused unless it names exactly this community's pages", async () => {
    as("editor");
    for (const ids of [["p-about"], [...Array(7).fill("p-about")], ["p-quiet", "p-about", "p-garage", "p-owners", "p-tenants", "p-board", "p-foreign"], "p-about"]) {
      await expect(order(ids)).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_order" } });
    }
    as("owner");
    await expect(order([])).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("DELETE /:id", () => {
  it("deletes the page and its files, giving the bytes back", async () => {
    as("editor");
    await expect(remove("p-about")).resolves.toEqual({ id: "p-about" });
    expect(row("p-about")).toBeUndefined();
    expect(state.db.directus_files!.some((f) => f.id === FILE.cover || f.id === FILE.block)).toBe(false);
    expect(state.storage[ORG]).toBe(-7000);
    // The decision its blocks named is untouched.
    expect(state.db.hoa_polls!.some((p) => p.id === "dec-all")).toBe(true);
  });

  it("403 for a non-editor; 404 for another community's page", async () => {
    as("tenant");
    await expect(remove("p-garage")).rejects.toMatchObject({ statusCode: 403 });
    as("admin");
    await expect(remove("p-foreign")).rejects.toMatchObject({ statusCode: 404 });
    expect(row("p-foreign")).toBeTruthy();
  });
});

describe("GET /folders — the documents block's folder picker", () => {
  const folders = () => h.folders!(ev({ query: { orgId: ORG } }));

  it("the library tree under this community's root, subfolders included, Records and other communities left out", async () => {
    as("editor");
    state.db.directus_folders!.push({ id: "f-sub", parent: FOLDER.minutes, name: "2026" });
    const answer = await folders();
    expect(answer.root).toBe(FOLDER.root);
    expect(answer.folders).toEqual([
      { id: FOLDER.minutes, name: "Minutes", parent: FOLDER.root },
      { id: "f-sub", name: "2026", parent: FOLDER.minutes },
    ]);
  });

  it("for whoever edits pages only", async () => {
    as("owner");
    await expect(folders()).rejects.toMatchObject({ statusCode: 403 });
    as("nobody");
    await expect(folders()).rejects.toMatchObject({ statusCode: 401 });
  });
});
