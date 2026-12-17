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
  voteHref,
  voteState,
  writtenBlocksOnly,
  type PageBlock,
} from "#core/shared/pages/blocks";
import { CUSTOM_SECTIONS, customSectionFor } from "#core/shared/pages/custom";
import { MAX_PAGE_BLOCKS, MAX_PAGE_JSON_BYTES } from "#core/shared/pages/records";
import { normalizeLandingConfig, normalizeLinks } from "#core/shared/utils/landing";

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
    expect(dropped).toEqual({ unknown: 4, reserved: 1, liveOnPublic: 0, overLimit: 0, extraBanner: 0 });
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

describe("the written blocks of themed pages", () => {
  const one = (b: Record<string, unknown>) => normalizePageBlocks([{ id: "x", ...b }])[0] as any;
  const long = "x".repeat(3000);
  const link = { label: "Site", url: "https://example.com" };

  it("cuts the section head, and keeps an faq's only when set", () => {
    const b = one({ type: "info_cards", number_label: long, category: long, title: long, body: long, continues: true });
    expect([b.number_label.length, b.category.length, b.title.length, b.body.length, b.continues]).toEqual([8, 40, 120, 2000, true]);
    expect(one({ type: "faq", number_label: "09", items: [] })).toMatchObject({ number_label: "09" });
    expect(one({ type: "faq", items: [] })).not.toHaveProperty("number_label");
  });

  it("keeps safe links only", () => {
    const urls = ["https://a.com", "http://a.com", "mailto:a@b.com", "tel:+13055550100", "/oak/requests"];
    expect(normalizeLinks(urls.map((url) => ({ label: "L", url })), 6).map((l) => l.url)).toEqual(urls);
    const bad = ["javascript:alert(1)", "data:text/html,hi", "//evil.com", "/\\evil.com", "/a b", "https://a.com/\u0001", "ftp://a.com", "evil.com", "", "/" + long];
    expect(normalizeLinks(bad.map((url) => ({ label: "L", url })), 20)).toEqual([]);
    expect(normalizeLinks([{ url: "https://a.com" }], 6)).toEqual([]);
    expect(normalizeLinks([{ label: long, url: "/a" }], 6)[0]!.label).toHaveLength(60);
    expect(one({ type: "content", links: Array(9).fill(link) }).links).toHaveLength(6);
  });

  it("keeps one banner", () => {
    const { blocks, dropped } = normalizePageBlocksWithReport([
      { id: "a", type: "banner", eyebrow: long, tagline: long },
      { id: "b", type: "banner" },
    ]);
    expect(blocks.map((b) => b.id)).toEqual(["a"]);
    expect([(blocks[0] as any).eyebrow.length, (blocks[0] as any).tagline.length, dropped.extraBanner]).toEqual([60, 120, 1]);
  });

  it("limits info cards", () => {
    const item = { label: long, title: long, text: long, value: long, links: Array(9).fill(link) };
    const b = one({ type: "info_cards", columns: 9, items: [{ label: "only a label" }, null, ...Array(20).fill(item)] });
    expect([b.columns, b.items.length]).toEqual([3, 16]);
    const it0 = b.items[0];
    expect([it0.label.length, it0.title.length, it0.text.length, it0.value.length, it0.links.length]).toEqual([40, 80, 1000, 24, 4]);
    expect(one({ type: "info_cards" })).toMatchObject({ columns: 1, items: [] });
  });

  it("limits option cards and names their image files", () => {
    const option = {
      eyebrow: long, title: long, text: long, chips: Array(12).fill(long),
      images: [{ file: "f1", alt: long, fit: "odd" }, { file: "f2", fit: "contain" }, { file: "f3" }],
      links: Array(5).fill(link), selected: true,
    };
    const blocks = normalizePageBlocks([{ id: "o", type: "option_cards", options: [{ text: "no title" }, ...Array(12).fill(option)] }]);
    const b = blocks[0] as any;
    expect([b.columns, b.options.length]).toEqual([2, 9]);
    const o = b.options[0];
    expect([o.eyebrow.length, o.title.length, o.text.length, o.chips.length, o.chips[0].length, o.links.length, o.selected]).toEqual([30, 80, 600, 8, 40, 3, true]);
    expect(o.images).toEqual([{ file: "f1", alt: "x".repeat(120), fit: "cover" }, { file: "f2", alt: "", fit: "contain" }]);
    expect(pageBlockFileIds(blocks)).toEqual(["f1", "f2"]);
  });

  it("keeps a vote only with one plain address", () => {
    const vote = (email: string, over = {}) => one({ type: "option_cards", vote: { email, ...over } }).vote;
    for (const bad of ["", "a", "a@b", "a@b.com,c@d.com", "a@b.com?cc=c@d.com", "a@b.com&bcc=x", "a b@c.com", "a@b.com%0A", "<a@b.com>"]) {
      expect(vote(bad), bad).toBeUndefined();
    }
    expect(vote("board+vote@oak.org", { subject: long, note: long, deadline: "soon", closed: 1 })).toEqual({
      email: "board+vote@oak.org", subject: "x".repeat(120), note: "x".repeat(300), deadline: null, closed: false,
    });
    expect(vote("a@b.com", { deadline: "2026-09-28T23:59:00-04:00" }).deadline).toBe("2026-09-28T23:59:00-04:00");
  });

  it("pads or cuts a compare row's cells to its columns", () => {
    const b = one({
      type: "compare",
      columns: [long, "B", "C", "D", "E"],
      rows: [{ label: long, cells: [{ text: long, tone: "good" }, { text: "y", tone: "odd" }] }, { label: "" }, ...Array(30).fill({ label: "r" })],
      footnote: long,
    });
    expect([b.columns.length, b.columns[0].length, b.rows.length, b.footnote.length]).toEqual([4, 40, 20, 300]);
    expect(b.rows[0].label).toHaveLength(80);
    expect(b.rows[0].cells).toEqual([
      { text: "x".repeat(60), tone: "good" }, { text: "y", tone: "none" }, { text: "", tone: "none" }, { text: "", tone: "none" },
    ]);
  });

  it("keeps them on a public page and as written blocks", () => {
    const raw = ["banner", "info_cards", "option_cards", "compare"].map((type) => ({ id: type, type }));
    const blocks = normalizePageBlocks(raw, { visibility: "public" });
    expect(writtenBlocksOnly(blocks).map((b) => b.type)).toEqual(raw.map((b) => b.type));
    expect(checkPageBody(raw, "public").ok).toBe(true);
  });
});

describe("voteState and voteHref", () => {
  const now = new Date("2026-09-01T12:00:00Z");
  it("is open until switched off or past the deadline", () => {
    const deadline = "2026-09-28T23:59:00-04:00";
    expect(voteState({ closed: false, deadline: null }, now)).toEqual({ open: true, deadline: null });
    expect(voteState({ closed: false, deadline }, now)).toEqual({ open: true, deadline: new Date(deadline) });
    expect(voteState({ closed: false, deadline: "2026-08-01T00:00:00Z" }, now)).toEqual({ open: false, deadline: new Date("2026-08-01T00:00:00Z") });
    expect(voteState({ closed: true, deadline }, now)).toEqual({ open: false, deadline: null });
  });
  it("encodes the subject", () => {
    expect(voteHref({ email: "a@oak.org", subject: "Doors & halls" }, "Option A?")).toBe("mailto:a@oak.org?subject=Doors%20%26%20halls%3A%20Option%20A%3F");
  });
});

describe("custom sections", () => {
  const KEY = "1033-lenox/access-control-costs";

  it("keeps a listed section as its key only, and drops an unlisted one", () => {
    const { blocks, dropped } = normalizePageBlocksWithReport([
      { id: "c", type: "custom", key: KEY, html: "<script>", title: "ignored" },
      { id: "x", type: "custom", key: "nobody/nothing" },
      { id: "y", type: "custom" },
    ]);
    expect(blocks).toEqual([{ id: "c", type: "custom", enabled: true, key: KEY }]);
    expect(dropped.unknown).toBe(2);
  });

  it("names the section's own files for the files rule", () => {
    const blocks = normalizePageBlocks([{ id: "c", type: "custom", key: KEY }]);
    expect(pageBlockFileIds(blocks)).toEqual([...CUSTOM_SECTIONS[KEY].files]);
  });

  it("is a written block: kept on a public page, since it reads no member data", () => {
    const { blocks, dropped } = normalizePageBlocksWithReport([{ id: "c", type: "custom", key: KEY }], { visibility: "public" });
    expect(blocks).toHaveLength(1);
    expect(dropped.liveOnPublic).toBe(0);
  });

  it("is drawn only for a community it lists", () => {
    expect(customSectionFor(KEY, "1033-lenox")?.label).toBe("Access control cost calculator");
    expect(customSectionFor(KEY, "another-community")).toBeNull();
    expect(customSectionFor(KEY, "")).toBeNull();
    expect(customSectionFor("toString", "1033-lenox")).toBeNull();
  });
});
