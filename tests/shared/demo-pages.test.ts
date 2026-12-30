import { describe, expect, it, vi } from "vitest";
// The crop is sharp's (photo-crop.ts); these bytes are not a photo, so it hands them back as they are.
vi.mock("../../core/shared/demo/photo-crop", () => ({ cropPhoto: async (bytes: Uint8Array) => bytes }));
import { DEMO_PAGE_SLUGS, canonicalJson, demoPageId, planDemoPages, seedDemoPages, type DemoPageRefs } from "../../core/shared/demo/pages";
import { demoSpaceMapId } from "../../core/shared/demo/spaces";
import { DEMO_BIKE_ROOM_POLL_TITLE, DEMO_OWNERS_POLL_TITLE } from "../../core/shared/demo/scenario";
import { categorySeedName } from "../../core/shared/ideas/records";
import { ideaCategorySeedId } from "../../core/server/utils/idea-ids";
import { checkPageBody, isLivePageBlock, pageBlockFileIds } from "../../core/shared/pages/blocks";
import { checkPageNavSlot, isPageSlug, MAX_PINNED_PAGES } from "../../core/shared/pages/records";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-04T12:00:00Z");
const REFS: DemoPageRefs = { bikeRoomPoll: "poll-bike", ownersPoll: "poll-owners", ideasCategory: "cat-building", documentsCategory: "doc-fin", garageMap: "map-garage" };
const plan = (photo: string | null = "file-photo") => planDemoPages({ orgId: ORG, adminUserId: "user-admin", now: NOW, refs: REFS, photo });
const page = (slug: string) => plan().pages.find((p) => p.slug === slug)!;

describe("planDemoPages", () => {
  it("the three pages, with the spec'd visibility, status, nav slot and icon", () => {
    const rows = plan().pages.map((p) => [p.slug, p.visibility, p.status, p.nav_slot, p.nav_icon]);
    expect(rows).toEqual([
      ["about-the-building", "public", "published", "public_menu", "building-2"],
      ["garage-renovation", "members", "published", "pinned", "hammer"],
      ["board-handbook", "board", "draft", "pages", "book-open"],
    ]);
    for (const p of plan().pages) expect(isPageSlug(p.slug)).toBe(true);
  });

  it("every body passes the PATCH route's check unchanged; the public page holds no live block", () => {
    for (const p of plan().pages) {
      const checked = checkPageBody(p.blocks, p.visibility);
      expect("blocks" in checked ? checked.blocks : checked).toEqual(p.blocks);
    }
    expect(page("about-the-building").blocks.map((b: any) => b.type)).toEqual(["banner", "content", "content", "faq", "info_cards", "option_cards", "compare"]);
  });

  it("the garage page names every live block's record", () => {
    const live = page("garage-renovation").blocks.filter(isLivePageBlock);
    expect(live.map((b: any) => [b.type, b.pollId ?? b.categoryId ?? b.mapId])).toEqual([
      ["decision", "poll-bike"],
      ["decision", "poll-owners"],
      ["ideas", "cat-building"],
      ["documents", "doc-fin"],
      ["space_map", "map-garage"],
    ]);
  });

  it("the nav slots are allowed together (menu needs public, at most 3 pinned)", () => {
    const pages = plan().pages;
    for (const p of pages) expect(checkPageNavSlot(p.nav_slot, p.visibility, pages, p.id)).toEqual({ ok: true, slot: p.nav_slot });
    expect(pages.filter((p) => p.nav_slot === "pinned").length).toBeLessThanOrEqual(MAX_PINNED_PAGES);
  });

  it("the photo is the About cover and its block image; no photo, no image", () => {
    expect(page("about-the-building").cover).toBe("file-photo");
    expect(pageBlockFileIds(page("about-the-building").blocks)).toEqual(["file-photo"]);
    const bare = plan(null).pages[0]!;
    expect(bare.cover).toBeNull();
    expect(pageBlockFileIds(bare.blocks)).toEqual([]);
  });

  it("a draft has no published_at; ids are per community and stable", () => {
    expect(page("board-handbook").published_at).toBeNull();
    expect(Date.parse(page("garage-renovation").published_at)).toBeLessThan(NOW.getTime());
    expect(plan()).toEqual(plan());
    expect(demoPageId(ORG, "about")).not.toBe(demoPageId("22222222-2222-4222-8222-222222222222", "about"));
  });

  it("canonicalJson ignores key order", () => {
    expect(canonicalJson({ b: 1, a: [{ y: 2, x: null }] })).toBe(canonicalJson({ a: [{ x: null, y: 2 }], b: 1 }));
  });
});

// ── The writer, against an in-memory Directus ────────────────────────────────

type Row = Record<string, any>;
function fakeDirectus(extra: Partial<Record<string, Row[]>> = {}) {
  const t: Record<string, Row[]> = {
    hoa_organizations: [{ id: ORG, is_demo: true, folder: "root", storage_used_bytes: 1000 }],
    hoa_polls: [
      { id: "poll-bike", organization: ORG, title: DEMO_BIKE_ROOM_POLL_TITLE },
      { id: "poll-owners", organization: ORG, title: DEMO_OWNERS_POLL_TITLE },
    ],
    hoa_idea_categories: [{ id: ideaCategorySeedId(categorySeedName(ORG, "building")), organization: ORG }],
    hoa_document_categories: [{ id: "doc-fin", organization: ORG, slug: "financials" }],
    hoa_space_maps: [{ id: demoSpaceMapId(ORG, "garage"), organization: ORG }],
    hoa_pages: [],
    folders: [{ id: "root", name: "Harborview Lofts", parent: null }],
    files: [],
    ...extra,
  } as Record<string, Row[]>;
  const writes: { method: string; path: string }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) => ("_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : true));
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") return { data: {} };
    if (seg[0] === "assets") return new Uint8Array(100);
    const name = seg[0] === "items" ? seg[1]! : seg[0]!;
    const id = seg[0] === "items" ? seg[2] : seg[1];
    const rows = tab(name);
    if (method !== "GET") writes.push({ method, path: url.pathname });
    if (method === "GET") {
      if (id) return { data: rows.find((r) => r.id === id) ?? null };
      return { data: rows.filter((r) => match(r, JSON.parse(url.searchParams.get("filter") || "{}"))) };
    }
    if (method === "POST") {
      if (options.body instanceof FormData) {
        const file = options.body.get("file") as Blob;
        const row = { id: `file-${++n}`, folder: options.body.get("folder"), description: options.body.get("description"), filesize: file.size };
        rows.push(row);
        return { data: row };
      }
      const body = JSON.parse(String(options.body));
      const list = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: r.id ?? `id-${++n}`, ...r }));
      rows.push(...list);
      return { data: Array.isArray(body) ? list : list[0] };
    }
    if (method === "PATCH") {
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`fake: PATCH ${endpoint}: no row`);
      Object.assign(row, JSON.parse(String(options.body)));
      return { data: row };
    }
    if (method === "DELETE") {
      const ids = JSON.parse(String(options.body));
      t[name] = rows.filter((r) => !ids.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const findOne = async (collection: string, filter: any) => tab(collection).find((r) => match(r, filter)) ?? null;
  const bytes = async () => new Uint8Array(2048);
  return { t, writes, ctx: (dry = false, now = NOW) => ({ dx, findOne, dry, log: () => {}, now, bytes }) };
}

const target = { orgId: ORG, adminUserId: "user-admin", heroImageId: "hero" };

describe("seedDemoPages", () => {
  it("writes the three pages with the found records, the photo as a record-page file in Records › Pages, the author second", async () => {
    const d = fakeDirectus();
    await seedDemoPages(d.ctx(), target);
    expect(d.t.hoa_pages!.map((p) => p.slug)).toEqual(Object.values(DEMO_PAGE_SLUGS));
    expect(d.t.hoa_pages!.every((p) => p.user_created === "user-admin")).toBe(true);
    const photo = d.t.files![0]!;
    expect(photo.description).toBe("record-page");
    const pagesFolder = d.t.folders!.find((f) => f.name === "Pages")!;
    expect(photo.folder).toBe(pagesFolder.id);
    expect(d.t.folders!.find((f) => f.id === pagesFolder.parent)!.name).toBe("Records");
    expect(d.t.hoa_pages![0]!.cover).toBe(photo.id);
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(1000 + 2048);
    const live = d.t.hoa_pages![1]!.blocks.filter(isLivePageBlock).map((b: any) => b.pollId ?? b.categoryId ?? b.mapId);
    expect(live).toEqual(["poll-bike", "poll-owners", ideaCategorySeedId(categorySeedName(ORG, "building")), "doc-fin", demoSpaceMapId(ORG, "garage")]);
  });

  it("a second run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoPages(d.ctx(), target);
    const before = d.writes.length;
    await seedDemoPages(d.ctx(), target);
    expect(d.writes.slice(before)).toEqual([]);
  });

  it("removes hand-made and visitors' pages with the files only they named, and puts back what was changed", async () => {
    const d = fakeDirectus({
      hoa_pages: [{ id: "hand-made", organization: ORG, slug: "about-the-building", title: "About", cover: "old-cover", blocks: [] }],
      files: [{ id: "old-cover", description: "record-page", filesize: 500 }],
    });
    await seedDemoPages(d.ctx(), target);
    expect(d.t.hoa_pages!.map((p) => p.id)).toEqual(Object.keys(DEMO_PAGE_SLUGS).map((k) => demoPageId(ORG, k as any)));
    expect(d.t.files!.map((f) => f.id)).not.toContain("old-cover");
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(1000 - 500 + 2048);
    // A visitor's edit is put back.
    const garage = d.t.hoa_pages!.find((p) => p.slug === "garage-renovation")!;
    garage.visibility = "public";
    garage.blocks = [];
    await seedDemoPages(d.ctx(), target);
    expect(garage.visibility).toBe("members");
    expect(garage.blocks).toHaveLength(7);
  });

  it("a record the demo lacks leaves its block with no ref", async () => {
    const d = fakeDirectus({ hoa_space_maps: [] });
    await seedDemoPages(d.ctx(), target);
    expect(d.t.hoa_pages![1]!.blocks.find((b: any) => b.type === "space_map").mapId).toBeNull();
  });

  it("a dry run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoPages(d.ctx(true), target);
    expect(d.writes).toEqual([]);
  });

  it("refuses a community that is not a demo", async () => {
    const d = fakeDirectus({ hoa_organizations: [{ id: ORG, is_demo: false }] });
    await expect(seedDemoPages(d.ctx(), target)).rejects.toThrow(/not a demo/);
  });
});
