/**
 * A page's body: the normalizer and the write checks (docs/spec-pages.md,
 * "PageBlock"; Decided 1, 2).
 */
import { describe, expect, it } from "vitest";
import {
  checkPageBody,
  DEFAULT_IDEAS_LIMIT,
  liveBlockOnPublic,
  MAX_IDEAS_LIMIT,
  MIN_IDEAS_LIMIT,
  normalizePageBlocks,
  normalizePageBlocksWithReport,
  pageBlockFileIds,
  pageBlockRefs,
  pageBodyBytes,
  writtenBlocksOnly,
  type PageBlock,
} from "#core/shared/pages/blocks";
import { MAX_PAGE_BLOCKS, MAX_PAGE_JSON_BYTES } from "#core/shared/pages/records";
import { normalizeLandingConfig } from "#core/shared/utils/landing";

const content = (over: Record<string, unknown> = {}) => ({ id: "c1", type: "content", enabled: true, title: "Welcome", body: "Hello", ...over });
const LIVE = [
  { id: "d1", type: "decision", enabled: true, pollId: "poll-1" },
  { id: "i1", type: "ideas", enabled: true, categoryId: "cat-1", limit: 6, sort: "supported" },
  { id: "doc1", type: "documents", enabled: true, folderId: "folder-1", limit: 5 },
  { id: "m1", type: "space_map", enabled: true, mapId: "map-1" },
];

describe("normalizePageBlocks", () => {
  it("is empty for anything that is not a list", () => {
    expect(normalizePageBlocks(null)).toEqual([]);
    expect(normalizePageBlocks({ blocks: [] })).toEqual([]);
    expect(normalizePageBlocks("[]")).toEqual([]);
  });

  it("normalizes a content block exactly as the landing does", () => {
    const raw = content({ layout: "nope", images: [{ file: "f1", fit: "weird" }, {}], stats: [{ value: 3, label: "Floors" }] });
    const [block] = normalizePageBlocks([raw]);
    const landing = normalizeLandingConfig({ blocks: [raw] }).blocks[0];
    expect(block).toEqual(landing);
    expect(block.type).toBe("content");
  });

  it("keeps an faq block's items inline, dropping half-written ones", () => {
    const [block] = normalizePageBlocks([
      { id: "f", type: "faq", title: " Common questions ", items: [{ question: "Pets?", answer: "Yes." }, { question: "No answer" }, null] },
    ]);
    expect(block).toEqual({ id: "f", type: "faq", enabled: true, title: "Common questions", items: [{ question: "Pets?", answer: "Yes." }] });
  });

  it("keeps every live block as a ref, never a copy", () => {
    const blocks = normalizePageBlocks(LIVE.map((b) => ({ ...b, question: "copied?", options: [1, 2] })));
    expect(blocks).toEqual([
      { id: "d1", type: "decision", enabled: true, pollId: "poll-1" },
      { id: "i1", type: "ideas", enabled: true, categoryId: "cat-1", limit: 6, sort: "supported" },
      { id: "doc1", type: "documents", enabled: true, categoryId: null, folderId: "folder-1", limit: 5 },
      { id: "m1", type: "space_map", enabled: true, mapId: "map-1" },
    ]);
  });

  it("drops unknown types and the reserved connection feed", () => {
    const { blocks, dropped } = normalizePageBlocksWithReport([
      content(),
      { id: "x", type: "about" },
      { id: "y", type: "connection_feed", enabled: true },
      { id: "z" },
      "text",
      [content()],
    ]);
    expect(blocks.map((b) => b.id)).toEqual(["c1"]);
    expect(dropped).toEqual({ unknown: 4, reserved: 1, liveOnPublic: 0, overLimit: 0 });
  });

  it("drops live blocks from a public page, keeping written ones", () => {
    const raw = [content(), ...LIVE, { id: "f", type: "faq", items: [] }];
    const { blocks, dropped } = normalizePageBlocksWithReport(raw, { visibility: "public" });
    expect(blocks.map((b) => b.type)).toEqual(["content", "faq"]);
    expect(dropped.liveOnPublic).toBe(4);
    for (const visibility of ["members", "owners", "tenants", "board"]) {
      expect(normalizePageBlocks(raw, { visibility })).toHaveLength(6);
    }
  });

  it("keeps at most 40 blocks, in order", () => {
    const raw = Array.from({ length: MAX_PAGE_BLOCKS + 5 }, (_, i) => content({ id: `c${i}` }));
    const { blocks, dropped } = normalizePageBlocksWithReport(raw);
    expect(blocks).toHaveLength(MAX_PAGE_BLOCKS);
    expect(blocks.at(-1)?.id).toBe(`c${MAX_PAGE_BLOCKS - 1}`);
    expect(dropped.overLimit).toBe(5);
  });

  it("gives every block a unique id", () => {
    const blocks = normalizePageBlocks([content({ id: "" }), content({ id: "a" }), content({ id: "a" }), { type: "faq", id: "  " }]);
    const ids = blocks.map((b) => b.id);
    expect(ids).toEqual(["pb_content_0", "a", "pb_content_2", "pb_faq_3"]);
  });

  it("clamps the ideas limit to 3–12 and its sort to the board's", () => {
    const ideas = (over: Record<string, unknown>) => normalizePageBlocks([{ id: "i", type: "ideas", ...over }])[0] as Extract<PageBlock, { type: "ideas" }>;
    expect(ideas({}).limit).toBe(DEFAULT_IDEAS_LIMIT);
    expect(ideas({ limit: 1 }).limit).toBe(MIN_IDEAS_LIMIT);
    expect(ideas({ limit: 99 }).limit).toBe(MAX_IDEAS_LIMIT);
    expect(ideas({ limit: "8" }).limit).toBe(8);
    expect(ideas({ sort: "updated" }).sort).toBe("new");
    expect(ideas({}).categoryId).toBeNull();
  });

  it("a documents block takes one source: a folder over a category", () => {
    const [both] = normalizePageBlocks([{ id: "d", type: "documents", categoryId: "c", folderId: "f" }]);
    expect(both).toMatchObject({ categoryId: null, folderId: "f" });
    const [cat] = normalizePageBlocks([{ id: "d", type: "documents", categoryId: "c" }]);
    expect(cat).toMatchObject({ categoryId: "c", folderId: null });
  });

  it("keeps a live block whose record is not chosen yet, and a switched-off one", () => {
    const blocks = normalizePageBlocks([{ id: "d", type: "decision" }, { id: "m", type: "space_map", mapId: "m1", enabled: false }]);
    expect(blocks).toEqual([
      { id: "d", type: "decision", enabled: true, pollId: null },
      { id: "m", type: "space_map", enabled: false, mapId: "m1" },
    ]);
  });

  it("keeps a heading, trimmed and capped", () => {
    const [b] = normalizePageBlocks([{ id: "d", type: "decision", pollId: "p", heading: `  ${"h".repeat(200)} ` }]);
    expect((b as { heading?: string }).heading).toHaveLength(120);
  });
});

describe("liveBlockOnPublic (the PATCH refusal)", () => {
  it("is true only for a public page holding a live block", () => {
    expect(liveBlockOnPublic([content(), LIVE[0]], "public")).toBe(true);
    expect(liveBlockOnPublic([content(), LIVE[3]], "public")).toBe(true);
    expect(liveBlockOnPublic([content()], "public")).toBe(false);
    expect(liveBlockOnPublic([content(), LIVE[0]], "members")).toBe(false);
    expect(liveBlockOnPublic([{ type: "connection_feed" }], "public")).toBe(false);
    expect(liveBlockOnPublic(null, "public")).toBe(false);
  });
});

describe("checkPageBody", () => {
  it("refuses live blocks on a public page", () => {
    expect(checkPageBody([content(), LIVE[1]], "public")).toEqual({ ok: false, reason: "live_block_on_public" });
  });

  it("refuses more than 40 blocks", () => {
    const raw = Array.from({ length: MAX_PAGE_BLOCKS + 1 }, (_, i) => content({ id: `c${i}` }));
    expect(checkPageBody(raw, "members")).toEqual({ ok: false, reason: "too_many_blocks" });
    expect(checkPageBody(raw.slice(0, MAX_PAGE_BLOCKS), "members").ok).toBe(true);
  });

  it("refuses more than 200 KB of JSON", () => {
    const big = [content({ body: "é".repeat(MAX_PAGE_JSON_BYTES / 2) })];
    expect(pageBodyBytes(big)).toBeGreaterThan(MAX_PAGE_JSON_BYTES);
    expect(checkPageBody(big, "members")).toEqual({ ok: false, reason: "too_large" });
  });

  it("returns the normalized blocks to store", () => {
    const res = checkPageBody([content(), { type: "about" }, ...LIVE], "members");
    expect(res.ok && res.blocks.map((b) => b.id)).toEqual(["c1", "d1", "i1", "doc1", "m1"]);
  });
});

describe("refs and files", () => {
  const blocks = normalizePageBlocks([
    content({ images: [{ file: "img-1" }, { file: "img-2" }, { file: "img-1" }] }),
    ...LIVE,
    { id: "d2", type: "decision", pollId: "poll-1" },
    { id: "d3", type: "decision", pollId: "poll-off", enabled: false },
    { id: "i2", type: "ideas" },
    { id: "doc2", type: "documents", categoryId: "dcat-1" },
  ]);

  it("collects every ref once, so one batch reads them", () => {
    expect(pageBlockRefs(blocks)).toEqual({
      polls: ["poll-1", "poll-off"],
      ideaCategories: ["cat-1"],
      allIdeas: true,
      documentCategories: ["dcat-1"],
      documentFolders: ["folder-1"],
      maps: ["map-1"],
    });
    expect(pageBlockRefs(blocks, true).polls).toEqual(["poll-1"]);
  });

  it("names the content images", () => {
    expect(pageBlockFileIds(blocks)).toEqual(["img-1", "img-2"]);
  });

  it("writtenBlocksOnly leaves no live block", () => {
    expect(writtenBlocksOnly(blocks).map((b) => b.type)).toEqual(["content"]);
  });
});
