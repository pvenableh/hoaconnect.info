import { describe, it, expect } from "vitest";
import { ref } from "vue";
import { makeKindBlock, useLandingBuilder } from "#core/app/composables/useLandingBuilder";
import { defaultLandingConfig, narrativeSections, normalizeLandingBlock, type LandingBlock, type LandingConfig } from "#core/shared/utils/landing";
import { CONTENT_KINDS, applyContentKind, contentKind, itemsForLook, keepJoined, repeatedNumberIds } from "#core/shared/landing/section-kinds";
import { LANDING_ICONS, iconLabel, iconSrc, searchIcons, suggestIcons } from "#core/shared/landing/icons";
import { isBulletLine, linesToItems, listingFromUrl, pullBullets, splitLead } from "#core/shared/landing/paste";

describe("the icon list", () => {
  it("names each icon once, in words", () => {
    expect(new Set(LANDING_ICONS.map((x) => x.name)).size).toBe(LANDING_ICONS.length);
    expect(new Set(LANDING_ICONS.map((x) => x.label)).size).toBe(LANDING_ICONS.length);
  });
  it.each([
    ["pool", "waves"],
    ["gate", "fence"],
    ["dog", "dog"],
    ["parking", "car"],
    ["cameras", "cctv"],
    ["wi-fi", "wifi"],
    ["café", "coffee"],
    ["park", "car"],
    ["the roof", "hard-hat"],
  ])("finds %s", (q, name) => {
    expect(searchIcons(q).slice(0, 3).map((x) => x.name)).toContain(name);
  });
  it("finds nothing for nonsense or an empty box", () => {
    expect(searchIcons("zzxq")).toEqual([]);
    expect(searchIcons("  ")).toEqual([]);
  });
  it("suggests up to three from an item's own words, and none from filler", () => {
    expect(suggestIcons("New roof and security cameras in the parking garage")).toHaveLength(3);
    expect(suggestIcons("24-hour security cameras").map((x) => x.name)).toContain("cctv");
    expect(suggestIcons("for all of you")).toEqual([]);
    expect(suggestIcons("24-hour cameras", 1)[0]!.name).toBe("cctv");
    expect(suggestIcons("Dogs welcome", 1)[0]!.name).toBe("dog");
  });
  it("reads every stored spelling", () => {
    expect(iconSrc("lucide:sun")).toBe("lucide:sun");
    expect(iconSrc("sun")).toBe("lucide:sun");
    expect(iconSrc("i-lucide-sun")).toBe("lucide:sun");
    expect(iconSrc("i-heroicons-home-modern")).toBe("heroicons:home-modern");
    expect(iconSrc("i-heroicons-outline-home")).toBe("heroicons-outline:home");
    expect(iconSrc(null)).toBe("");
    expect(iconLabel("lucide:waves")).toBe("Water");
    expect(iconLabel("i-heroicons-home-modern")).toBe("Current icon");
  });
});

describe("pasted lines", () => {
  it("knows a bullet from a word", () => {
    expect(["• a", "•a", "- a", "* a", "  - a"].every(isBulletLine)).toBe(true);
    expect(["-5 degrees", "**bold**", "a - b", "-", ""].some(isBulletLine)).toBe(false);
  });
  it("makes one item per line", () => {
    expect(linesToItems("• New roof\r\n\n- Lobby\n* Gate\nPlain\n-")).toEqual(["New roof", "Lobby", "Gate", "Plain"]);
  });
  it("takes a body's bullets out and keeps the rest", () => {
    expect(pullBullets("Intro.\n\n• One\n• Two\n\nOutro.")).toEqual({ body: "Intro.\n\nOutro.", items: ["One", "Two"] });
    expect(pullBullets("Intro\n- only one")).toBeNull();
    expect(pullBullets(undefined)).toBeNull();
  });
  it("splits a lead from its text", () => {
    expect(splitLead("Rooftop pool: heated all year")).toEqual({ title: "Rooftop pool", text: "heated all year" });
    expect(splitLead("Gym — open 24 hours")).toEqual({ title: "Gym", text: "open 24 hours" });
    expect(splitLead("Well-kept lobby")).toBeNull();
  });
});

describe("a pasted listing", () => {
  it.each([
    ["https://www.zillow.com/b/lenox-plaza", "Zillow"],
    ["redfin.com/FL/Miami-Beach", "Redfin"],
    ["https://www.trulia.com/home/x", "Trulia"],
    ["https://www.realtor.com/x", "Realtor.com"],
    ["https://www.apartments.com/x", "Apartments.com"],
    ["https://streeteasy.com/building/x", "StreetEasy"],
  ])("names %s", (url, title) => {
    const l = listingFromUrl(url)!;
    expect(l).toMatchObject({ title, known: true });
    expect(l.description).not.toBe("");
    expect(LANDING_ICONS.map((x) => `lucide:${x.name}`)).toContain(l.icon);
  });
  it("tells rent from sale", () => {
    expect(listingFromUrl("https://www.apartments.com/x")!.type).toBe("rental");
    expect(listingFromUrl("https://www.zillow.com/miami/rentals/")!.type).toBe("rental");
    expect(listingFromUrl("https://www.zillow.com/brentwood/")!.type).toBe("sale");
  });
  it("is not fooled by a lookalike, and keeps an unknown site by its address", () => {
    expect(listingFromUrl("https://notzillow.com/x")).toMatchObject({ title: "notzillow.com", known: false });
    expect(listingFromUrl("https://zillow.com.evil.io/")!.known).toBe(false);
  });
  it("refuses what is not a web address", () => {
    for (const bad of ["", "hello", "two words.com", "javascript:alert(1)", "mailto:a@b.co", "ftp://a.com"]) expect(listingFromUrl(bad)).toBeNull();
  });
});

describe("kinds of section", () => {
  it.each(CONTENT_KINDS.map((k) => k.kind))("%s reads back as itself, saved and loaded", (kind) => {
    const block = makeKindBlock(kind);
    expect(contentKind(block)).toBe(kind);
    expect(contentKind(normalizeLandingBlock(JSON.parse(JSON.stringify(block)), 0))).toBe(kind);
  });
  it("keeps words, photos and items when the kind changes", () => {
    const block = makeKindBlock("spaces");
    Object.assign(block, { title: "T", images: [{ file: "f" }] });
    block.lists![0]!.items = [{ title: "Pool", text: "heated" }];
    applyContentKind(block, "checklist");
    expect(block.lists![0]).toMatchObject({ look: "bullets", items: [{ title: "", text: "Pool: heated" }] });
    applyContentKind(block, "story");
    expect(block).toMatchObject({ title: "T", layout: "text-image", images: [{ file: "f" }] });
    expect(block.lists![0]!.items).toHaveLength(1);
  });
  it("moves words to where a look draws them, and back", () => {
    const items = [{ title: "Pool", text: "heated" }, { title: "Gym", text: "" }];
    const dots = itemsForLook(items, "bullets");
    expect(dots.map((x) => x.text)).toEqual(["Pool: heated", "Gym"]);
    expect(itemsForLook(dots, "cards").map((x) => [x.title, x.text])).toEqual([["Pool", "heated"], ["Gym", ""]]);
    expect(itemsForLook(items, "list").map((x) => [x.title, x.text])).toEqual([["Pool", "heated"], ["", "Gym"]]);
  });
});

describe("numbers follow the order", () => {
  const block = (id: string, extra: Partial<LandingBlock> = {}): LandingBlock => ({ id, type: "content", enabled: true, category: id, number_label: "", ...extra });
  const make = (blocks: LandingBlock[]) => {
    const landing = ref({ ...defaultLandingConfig(), blocks });
    return { landing, builder: useLandingBuilder(landing) };
  };
  const numbers = (l: { value: LandingConfig }) => narrativeSections(l.value).map((s) => `${s.block.id} ${s.number}`.trim());
  const stored = () => [block("a", { number_label: "01" }), block("b", { number_label: "02" }), block("c", { number_label: "03" })];

  it("knows a number that repeats its place from one that was chosen", () => {
    expect(repeatedNumberIds([...stored().slice(0, 2), block("c", { number_label: "09" })])).toEqual(["a", "b"]);
    expect(repeatedNumberIds([block("a", { category: "", number_label: "01" })])).toEqual([]);
    expect(repeatedNumberIds([block("a", { number_label: "01" }), block("b", { number_label: "02", enabled: false })])).toEqual(["a", "b"]);
  });
  it("leaves stored numbers alone until the order changes", () => {
    const { landing } = make(stored());
    landing.value.blocks[0]!.title = "Changed";
    landing.value.blocks[0]!.category = "Renamed";
    expect(landing.value.blocks.map((b) => b.number_label)).toEqual(["01", "02", "03"]);
  });
  it("renumbers on reorder, remove, hide and join", () => {
    const moved = make(stored());
    moved.builder.moveBlock("c", "up");
    expect(numbers(moved.landing)).toEqual(["a 01", "c 02", "b 03"]);
    const removed = make(stored());
    removed.builder.removeBlock("a");
    expect(numbers(removed.landing)).toEqual(["b 01", "c 02"]);
    const hidden = make(stored());
    hidden.landing.value.blocks[0]!.enabled = false;
    expect(numbers(hidden.landing)).toEqual(["b 01", "c 02"]);
    const joined = make(stored());
    joined.landing.value.blocks[1]!.continues = true;
    expect(numbers(joined.landing)).toEqual(["a 01", "b", "c 02"]);
  });
  it("keeps a chosen number, even one typed to match its place", () => {
    const { landing, builder } = make([block("a", { number_label: "07" }), block("b"), block("c")]);
    builder.pinnedNumbers.add("b");
    landing.value.blocks[1]!.number_label = "02";
    builder.moveBlock("c", "up");
    expect(numbers(landing)).toEqual(["a 07", "c 02", "b 02"]);
  });
  it("adds where it is asked to", () => {
    const { landing, builder } = make(stored());
    const id = builder.addKind("story", 1);
    builder.addBuiltinBlock("faq", 0);
    expect(landing.value.blocks.map((b) => b.id)).toEqual(["b_faq", "a", id, "b", "c"]);
  });
});

describe("joined sections", () => {
  // "B+" is joined to the one above it.
  const list = (s: string) => s.split(" ").map((x) => ({ id: x[0]!, continues: x.endsWith("+") }));
  const drag = (before: string, after: string, id: string) => {
    const r = keepJoined(list(before), list(after), id);
    return [r.blocks.map((b) => b.id).join(""), r.loose];
  };
  it("move with the section they are joined to", () => {
    expect(drag("A B+ C+ D", "B+ C+ D A", "A")).toEqual(["DABC", null]);
    expect(drag("D A B+ C+", "A D B+ C+", "A")).toEqual(["ABCD", null]);
  });
  it("are not split by another section", () => {
    expect(drag("X A B+ C+ D", "A B+ X C+ D", "X")).toEqual(["ABCXD", null]);
  });
  it("can swap among themselves, and stand alone when dragged out", () => {
    expect(drag("A B+ C+ D", "A C+ B+ D", "C")).toEqual(["ACBD", null]);
    expect(drag("A B+ C+ D", "A C+ D B+", "B")).toEqual(["ACDB", "B"]);
  });
  it("leave a plain reorder as it was dropped", () => {
    expect(drag("A B C", "C A B", "C")).toEqual(["CAB", null]);
  });
  it("stand on their own when the section above is removed", () => {
    const landing = ref({ ...defaultLandingConfig(), blocks: [makeKindBlock("story"), { ...makeKindBlock("story"), id: "a" }, { ...makeKindBlock("numbers"), id: "b", continues: true }] });
    useLandingBuilder(landing).removeBlock("a");
    expect(landing.value.blocks[1]).toMatchObject({ id: "b", continues: false });
  });
});
