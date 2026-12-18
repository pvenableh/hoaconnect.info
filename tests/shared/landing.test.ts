import { describe, it, expect } from "vitest";
import {
  normalizeLandingConfig,
  defaultLandingConfig,
  enabledLandingWidgets,
  LANDING_WIDGET_REGISTRY,
  narrativeSections,
  resolveLocationConfig,
  hasLocationContent,
  NARRATIVE_BLOCK_TYPES,
  listColumns,
  resolvedListColumns,
  lastItemSpans,
  listingCardKind,
  listingShowsIcon,
  legacyFeatureStyle,
  BUILTIN_BLOCK_TYPES,
  type LandingConfig,
} from "#core/shared/utils/landing";

describe("normalizeLandingConfig — location & gallery", () => {
  it("defaults location and gallery to null when absent", () => {
    const cfg = normalizeLandingConfig(null);
    expect(cfg.location).toBeNull();
    expect(cfg.gallery).toBeNull();
  });

  it("normalizes a stored location blob, coercing scores and dropping empty highlights", () => {
    const cfg = normalizeLandingConfig({
      location: {
        heading: "On the Park",
        intro: "Steps from everything.",
        walk_score: "94",
        bike_score: 80,
        transit_score: "",
        highlights: [
          { name: "The Beach", walk_time: "6 min", distance: "0.4 mi" },
          { name: "" }, // dropped (no name)
          { walk_time: "x" }, // dropped (no name)
        ],
        stats: [{ value: "12", unit: "min", label: "to the beach" }, { label: "" /* still kept: has label?  */ }],
      },
    });
    expect(cfg.location).not.toBeNull();
    expect(cfg.location!.walk_score).toBe(94);
    expect(cfg.location!.bike_score).toBe(80);
    expect(cfg.location!.transit_score).toBeNull();
    expect(cfg.location!.highlights).toHaveLength(1);
    expect(cfg.location!.highlights[0]).toEqual({
      name: "The Beach",
      walk_time: "6 min",
      distance: "0.4 mi",
    });
    expect(cfg.location!.stats).toHaveLength(1);
  });

  it("coerces gallery source to manual unless explicitly folder, and filters non-string ids", () => {
    const manual = normalizeLandingConfig({ gallery: { source: "weird", images: ["a", 5, null, "b"] } });
    expect(manual.gallery!.source).toBe("manual");
    expect(manual.gallery!.images).toEqual(["a", "b"]);

    const folder = normalizeLandingConfig({ gallery: { source: "folder", folder: "f1" } });
    expect(folder.gallery!.source).toBe("folder");
    expect(folder.gallery!.folder).toBe("f1");
    expect(folder.gallery!.images).toEqual([]);
  });
});

describe("BUILTIN_BLOCK_TYPES", () => {
  it("includes the new location and gallery built-ins", () => {
    expect(BUILTIN_BLOCK_TYPES).toContain("location");
    expect(BUILTIN_BLOCK_TYPES).toContain("gallery");
  });
});

describe("resolveLocationConfig — places fallback", () => {
  it("falls back to legacy places data when location is unset", () => {
    const cfg = normalizeLandingConfig({
      places: {
        neighborhood: "Flamingo Park",
        walk_score: 94,
        bike_score: 70,
        items: [{ name: "Library", walk_time: "3 min" }],
      },
    });
    const loc = resolveLocationConfig(cfg);
    expect(loc.walk_score).toBe(94);
    expect(loc.bike_score).toBe(70);
    expect(loc.heading).toBe("The Flamingo Park Neighborhood");
    expect(loc.highlights).toHaveLength(1);
    expect(loc.highlights[0].name).toBe("Library");
  });

  it("prefers explicit location data over places", () => {
    const cfg = normalizeLandingConfig({
      places: { neighborhood: "Old", walk_score: 50, bike_score: 50, items: [{ name: "Old place" }] },
      location: {
        heading: "Custom Heading",
        walk_score: 99,
        highlights: [{ name: "New place" }],
        stats: [],
      },
    });
    const loc = resolveLocationConfig(cfg);
    expect(loc.heading).toBe("Custom Heading");
    expect(loc.walk_score).toBe(99);
    // bike_score not set on location → falls back to places
    expect(loc.bike_score).toBe(50);
    expect(loc.highlights[0].name).toBe("New place");
  });
});

describe("hasLocationContent", () => {
  it("is true when geo is present even with empty config", () => {
    const empty = resolveLocationConfig(defaultLandingConfig());
    expect(hasLocationContent(empty, true)).toBe(true);
    expect(hasLocationContent(empty, false)).toBe(false);
  });

  it("is true when any score or highlight exists", () => {
    const loc = resolveLocationConfig(
      normalizeLandingConfig({ places: { walk_score: 80, items: [], neighborhood: "" } })
    );
    expect(hasLocationContent(loc, false)).toBe(true);
  });
});

describe("narrativeSections — numbered editorial flow", () => {
  function cfgWith(types: string[]): LandingConfig {
    const base = defaultLandingConfig();
    base.blocks = types.map((type, i) => ({
      id: `b${i}`,
      type: type as any,
      enabled: true,
      ...(type === "content" ? { category: "Design" } : {}),
    }));
    return base;
  }

  it("gives an unlabelled content section no number, and does not use one up", () => {
    const cfg = cfgWith(["content", "content", "faq"]);
    cfg.blocks[0]!.category = "";
    expect(narrativeSections(cfg).map((e) => e.number)).toEqual(["", "01", "02"]);
  });

  it("numbers only narrative-capable sections, sequentially, two-digit padded", () => {
    const cfg = cfgWith(["about", "content", "amenities", "location", "gallery", "listings", "faq", "contact"]);
    const out = narrativeSections(cfg);
    const numbers = out.map((e) => e.number);
    // about/amenities/contact carry no number; the narrative types do
    expect(numbers).toEqual(["", "01", "", "02", "03", "04", "05", ""]);
    NARRATIVE_BLOCK_TYPES.forEach((t) => {
      const entry = out.find((e) => e.block.type === t);
      expect(entry?.number).toMatch(/^\d\d$/);
    });
  });

  it("skips disabled blocks", () => {
    const cfg = cfgWith(["content", "location", "gallery"]);
    cfg.blocks[1].enabled = false;
    const out = narrativeSections(cfg);
    expect(out.map((e) => e.block.type)).toEqual(["content", "gallery"]);
    expect(out.map((e) => e.number)).toEqual(["01", "02"]);
  });

  it("lets a content block's own number_label win over the sequential number", () => {
    const cfg = cfgWith(["content", "content"]);
    cfg.blocks[0] = { ...cfg.blocks[0], type: "content", number_label: "07" } as any;
    const out = narrativeSections(cfg);
    expect(out[0].number).toBe("07");
    expect(out[1].number).toBe("02");
  });

  it("alternates the background among content sections only", () => {
    const cfg = cfgWith(["content", "amenities", "content", "content"]);
    const out = narrativeSections(cfg);
    const contentAlts = out.filter((e) => e.block.type === "content").map((e) => e.alt);
    expect(contentAlts).toEqual([true, false, true]);
  });
});

describe("normalizeLandingConfig — location & gallery blocks survive a round-trip", () => {
  it("keeps stored location and gallery blocks (regression: they were being dropped)", () => {
    const cfg = normalizeLandingConfig({
      blocks: [
        { id: "b_about", type: "about", enabled: true },
        { id: "b_location", type: "location", enabled: true },
        { id: "b_gallery", type: "gallery", enabled: false },
      ],
    });
    expect(cfg.blocks.map((b) => b.type)).toEqual(["about", "location", "gallery"]);
    expect(cfg.blocks.find((b) => b.type === "gallery")?.enabled).toBe(false);
  });
});

describe("normalizeLandingConfig — public light/dark mode", () => {
  it("defaults to light, so no existing site changes appearance on deploy", () => {
    expect(defaultLandingConfig().mode).toBe("light");
    expect(normalizeLandingConfig(null).mode).toBe("light");
    // Every org stored before `mode` existed has a blob without the key.
    expect(normalizeLandingConfig({ widgets: [], blocks: [] }).mode).toBe("light");
  });

  it("only the literal string 'dark' turns a site dark", () => {
    expect(normalizeLandingConfig({ mode: "dark" }).mode).toBe("dark");
    for (const junk of ["Dark", "DARK", true, 1, "night", "", null, undefined, {}]) {
      expect(normalizeLandingConfig({ mode: junk }).mode).toBe("light");
    }
  });

  it("survives a round-trip through JSON, which is how it is stored", () => {
    const cfg = normalizeLandingConfig({ mode: "dark" });
    expect(normalizeLandingConfig(JSON.parse(JSON.stringify(cfg))).mode).toBe("dark");
  });
});

describe("normalizeLandingConfig — palette", () => {
  it("defaults to the style's own ramp", () => {
    expect(defaultLandingConfig().palette).toBe("default");
    expect(normalizeLandingConfig(null).palette).toBe("default");
    expect(normalizeLandingConfig({ widgets: [], blocks: [] }).palette).toBe("default");
  });

  it("keeps a known palette and nothing else", () => {
    expect(normalizeLandingConfig({ palette: "gold" }).palette).toBe("gold");
    expect(normalizeLandingConfig({ palette: "harbour" }).palette).toBe("harbour");
    expect(normalizeLandingConfig({ palette: "cyan" }).palette).toBe("cyan");
    for (const junk of ["Gold", "GOLD", "warm", true, 1, null, undefined, {}]) {
      expect(normalizeLandingConfig({ palette: junk }).palette).toBe("default");
    }
  });

  it("is independent of mode — either palette works in either mode", () => {
    const darkGold = normalizeLandingConfig({ mode: "dark", palette: "gold" });
    expect(darkGold.mode).toBe("dark");
    expect(darkGold.palette).toBe("gold");
  });
});

describe("normalizeLandingConfig — hero CTA", () => {
  it("is opt-OUT, so no existing site loses its only way in", () => {
    expect(defaultLandingConfig().hero_cta).toBe(true);
    expect(normalizeLandingConfig(null).hero_cta).toBe(true);
    expect(normalizeLandingConfig({ widgets: [], blocks: [] }).hero_cta).toBe(true);
  });

  it("only an explicit false turns it off", () => {
    expect(normalizeLandingConfig({ hero_cta: false }).hero_cta).toBe(false);
    // Not falsy-checked: an absent or junk value must still show the buttons.
    for (const junk of [0, "", null, undefined, "false"]) {
      expect(normalizeLandingConfig({ hero_cta: junk }).hero_cta).toBe(true);
    }
  });
});

describe("normalizeBlock — the numbered label is not content-only", () => {
  it("keeps number_label and category on a built-in block", () => {
    // The reference site numbers its FAQ "09 / FAQ". These used to sit below an
    // early return, so any label on a non-content block was dropped silently.
    const cfg = normalizeLandingConfig({
      blocks: [{ id: "f", type: "faq", number_label: "09", category: "FAQ" }],
    });
    const faq = cfg.blocks.find((b) => b.type === "faq")!;
    expect(faq.number_label).toBe("09");
    expect(faq.category).toBe("FAQ");
  });

  it("still keeps them on a content block", () => {
    const cfg = normalizeLandingConfig({
      blocks: [{ id: "c", type: "content", number_label: "01", category: "Philosophy" }],
    });
    expect(cfg.blocks[0]!.number_label).toBe("01");
    expect(cfg.blocks[0]!.category).toBe("Philosophy");
  });

  it("defaults them to empty, so an unlabelled section shows no number", () => {
    const cfg = normalizeLandingConfig({ blocks: [{ id: "f", type: "faq" }] });
    expect(cfg.blocks[0]!.number_label).toBe("");
    expect(cfg.blocks[0]!.category).toBe("");
  });
});

describe("narrativeSections — a block that continues the section above", () => {
  const cfg = (blocks: any[]) => normalizeLandingConfig({ blocks });

  it("takes no number of its own and does not advance the sequence", () => {
    const out = narrativeSections(
      cfg([
        { id: "a", type: "content", category: "Design", title: "Location" },
        { id: "b", type: "content", category: "Design", title: "Walk times", continues: true },
        { id: "c", type: "content", category: "Design", title: "Design" },
      ])
    );
    expect(out.map((e) => e.number)).toEqual(["01", "", "02"]);
    expect(out.map((e) => e.continues)).toEqual([false, true, false]);
  });

  it("inherits the band it joins, so the pair reads as one section", () => {
    const out = narrativeSections(
      cfg([
        { id: "a", type: "content", category: "Design" }, // alt true (first band is tinted)
        { id: "b", type: "content", category: "Design" }, // alt false
        { id: "c", type: "content", category: "Design", continues: true }, // must stay with b
        { id: "d", type: "content", category: "Design" }, // alt true — rhythm resumes
      ])
    );
    expect(out.map((e) => e.alt)).toEqual([true, false, false, true]);
  });

  it("ignores `continues` on the first block — nothing above it to join", () => {
    const out = narrativeSections(cfg([{ id: "a", type: "content", category: "Design", continues: true }]));
    expect(out[0]!.continues).toBe(false);
    expect(out[0]!.number).toBe("01");
  });

  it("an explicit number_label still wins over the auto sequence", () => {
    const out = narrativeSections(
      cfg([
        { id: "a", type: "content", number_label: "01" },
        { id: "b", type: "content", continues: true },
        { id: "c", type: "content", number_label: "02" },
      ])
    );
    expect(out.map((e) => e.number)).toEqual(["01", "", "02"]);
  });
});

describe("normalizeLandingConfig — image-below and per-image aspect", () => {
  it("accepts image-below as a content layout", () => {
    const cfg = normalizeLandingConfig({
      blocks: [{ id: "a", type: "content", layout: "image-below" }],
    });
    expect(cfg.blocks[0]!.layout).toBe("image-below");
  });

  it("keeps a known aspect and drops an unknown one", () => {
    const cfg = normalizeLandingConfig({
      blocks: [
        {
          id: "a",
          type: "content",
          images: [
            { file: "f1", aspect: "16/9" },
            { file: "f2", aspect: "banana" },
            { file: "f3" },
          ],
        },
      ],
    });
    const imgs = cfg.blocks[0]!.images!;
    expect(imgs[0]!.aspect).toBe("16/9");
    // Unknown and absent both fall back to the layout's default at render time.
    expect(imgs[1]!.aspect).toBeUndefined();
    expect(imgs[2]!.aspect).toBeUndefined();
  });
});

describe("landing widgets — the announcements chip", () => {
  it("is in the registry", () => {
    const def = LANDING_WIDGET_REGISTRY.find((w) => w.key === "announcements");
    expect(def).toBeTruthy();
    expect(def!.label).toBe("Announcements");
  });

  it("is appended DISABLED to a config saved before it existed", () => {
    // Every org already has a stored widget list. A new chip must not appear on
    // their public site on deploy — they opt in.
    const cfg = normalizeLandingConfig({
      widgets: [
        { key: "greeting", enabled: true },
        { key: "weather", enabled: true },
      ],
    });
    const ann = cfg.widgets.find((w) => w.key === "announcements");
    expect(ann).toBeTruthy();
    expect(ann!.enabled).toBe(false);
    expect(enabledLandingWidgets(cfg)).not.toContain("announcements");
  });

  it("keeps the saved order and only appends what it has not seen", () => {
    const cfg = normalizeLandingConfig({
      widgets: [
        { key: "weather", enabled: true },
        { key: "greeting", enabled: true },
      ],
    });
    // Saved order preserved ahead of the appended ones.
    expect(cfg.widgets.slice(0, 2).map((w) => w.key)).toEqual(["weather", "greeting"]);
  });

  it("is enabled when the org has opted in", () => {
    const cfg = normalizeLandingConfig({
      widgets: [
        { key: "greeting", enabled: true },
        { key: "announcements", enabled: true },
      ],
    });
    expect(enabledLandingWidgets(cfg)).toContain("announcements");
  });
});

describe("normalizeLandingConfig — appending a brand-new widget", () => {
  it("leaves an org with a saved list opted OUT of anything new", () => {
    // The whole registry except the newest key, all on — what a live org looks
    // like the moment before a new widget ships.
    const saved = LANDING_WIDGET_REGISTRY.filter((w) => w.key !== "announcements").map((w) => ({
      key: w.key,
      enabled: true,
    }));
    const cfg = normalizeLandingConfig({ widgets: saved });
    const enabled = enabledLandingWidgets(cfg);
    // Everything they had chosen survives...
    for (const w of saved) expect(enabled).toContain(w.key);
    // ...and the new one does not switch itself on for them.
    expect(enabled).not.toContain("announcements");
  });

  it("still gives an org with NO saved list the full default set", () => {
    // A fresh org should not start with an empty hero.
    const enabled = enabledLandingWidgets(normalizeLandingConfig(null));
    expect(enabled).toContain("announcements");
    expect(enabled).toContain("weather");
  });

  it("always appends the always-available ones", () => {
    const cfg = normalizeLandingConfig({ widgets: [{ key: "weather", enabled: true }] });
    // `greeting` is alwaysAvailable — it needs no data and is hero furniture.
    expect(enabledLandingWidgets(cfg)).toContain("greeting");
  });
});

describe("normalizeLandingConfig — section callout", () => {
  it("keeps an eyebrow and body", () => {
    const cfg = normalizeLandingConfig({
      blocks: [
        {
          id: "a",
          type: "content",
          callout: { eyebrow: "Get Involved", body: "We welcome professionals…" },
        },
      ],
    });
    expect(cfg.blocks[0]!.callout).toEqual({
      eyebrow: "Get Involved",
      body: "We welcome professionals…",
    });
  });

  it("is null when absent, so no section grows an empty card", () => {
    expect(normalizeLandingConfig({ blocks: [{ id: "a", type: "content" }] }).blocks[0]!.callout).toBeNull();
  });

  it("is null for an empty object — the builder saves one of those", () => {
    const cfg = normalizeLandingConfig({
      blocks: [
        { id: "a", type: "content", callout: {} },
        { id: "b", type: "content", callout: { eyebrow: "", body: "" } },
      ],
    });
    expect(cfg.blocks[0]!.callout).toBeNull();
    expect(cfg.blocks[1]!.callout).toBeNull();
  });

  it("survives with only one half filled in", () => {
    const cfg = normalizeLandingConfig({
      blocks: [{ id: "a", type: "content", callout: { body: "Just the note." } }],
    });
    expect(cfg.blocks[0]!.callout).toEqual({ eyebrow: "", body: "Just the note." });
  });
});

describe("lists — legacy shape loads into lists[0]", () => {
  const block = (raw: any) =>
    normalizeLandingConfig({ blocks: [{ id: "c", type: "content", ...raw }] }).blocks[0]!;

  it("loads features / feature_style / feature_columns as one list", () => {
    const b = block({
      features: [{ text: "One", icon: "lucide:a" }, { text: "Two" }],
      feature_style: "tiles",
      feature_columns: 3,
    });
    expect(b.lists).toHaveLength(1);
    expect(b.lists![0]).toMatchObject({ look: "tiles", columns: 3 });
    expect(b.lists![0]!.items.map((i) => i.text)).toEqual(["One", "Two"]);
  });

  it("yields no lists when there are no features", () => {
    expect(block({ feature_style: "cards" }).lists).toEqual([]);
  });

  it("leaves columns unset when none was stored", () => {
    expect(block({ features: [{ text: "x" }] }).lists![0]!.columns).toBeUndefined();
  });
});

describe("lists — new shape", () => {
  const block = (raw: any) =>
    normalizeLandingConfig({ blocks: [{ id: "c", type: "content", ...raw }] }).blocks[0]!;
  const lists = [
    { look: "tiles", items: [{ title: "A", text: "a" }, { title: "B", text: "b" }] },
    { look: "ruled", heading: "Recent Capital Improvements", columns: 2, items: [{ text: "Roof" }] },
  ];

  it("round-trips through normalize twice unchanged", () => {
    const once = block({ lists });
    const twice = block(JSON.parse(JSON.stringify(once)));
    expect(twice.lists).toEqual(once.lists);
    expect(once.lists![1]).toMatchObject({ look: "ruled", heading: "Recent Capital Improvements", columns: 2 });
    expect(once.lists![0]!.heading).toBeUndefined();
  });

  it("mirrors lists[0] into the legacy fields", () => {
    const b = block({ lists });
    expect(b.features!.map((f) => f.title)).toEqual(["A", "B"]);
    expect(b.feature_style).toBe("tiles");
    expect(b.feature_columns).toBe(2);
  });

  it("maps a ruled first list to bullets in the mirror", () => {
    const b = block({ lists: [lists[1]] });
    expect(b.feature_style).toBe("bullets");
    expect(b.feature_columns).toBe(2);
    expect(legacyFeatureStyle("ruled")).toBe("bullets");
    expect(legacyFeatureStyle("cards")).toBe("cards");
  });

  it("lets lists win over legacy fields when both are stored", () => {
    const b = block({ lists, features: [{ text: "old" }], feature_style: "cards" });
    expect(b.lists).toHaveLength(2);
    expect(b.features![0]!.title).toBe("A");
    expect(b.feature_style).toBe("tiles");
  });

  it("coerces a bad look and a bad column count", () => {
    const b = block({ lists: [{ look: "nope", columns: 9, items: [{ text: "x" }] }] });
    expect(b.lists![0]).toEqual({ look: "list", items: [{ icon: undefined, title: undefined, text: "x", wide: false }] });
  });

  it("an emptied lists array clears the mirror too", () => {
    const b = block({ lists: [], features: [{ text: "old" }] });
    expect(b.lists).toEqual([]);
    expect(b.features).toEqual([]);
    expect(b.feature_style).toBe("list");
    expect(b.feature_columns).toBe(2);
  });
});

describe("narrativeSections — listings and faq join the sequence and the bands", () => {
  const cfg = (blocks: any[]) => normalizeLandingConfig({ blocks });

  it("numbers listings and faq in order; a stored number_label still wins", () => {
    const out = narrativeSections(
      cfg([
        { id: "a", type: "content", category: "Story", full_width: true },
        { id: "b", type: "content", category: "Design" },
        { id: "f", type: "faq" },
        { id: "l", type: "listings" },
        { id: "c", type: "contact" },
        { id: "z", type: "faq", number_label: "99" },
      ])
    );
    expect(out.map((e) => e.number)).toEqual(["01", "02", "03", "04", "", "99"]);
    expect(NARRATIVE_BLOCK_TYPES).toEqual(expect.arrayContaining(["listings", "faq"]));
  });

  it("renumbers when a section moves", () => {
    const out = narrativeSections(
      cfg([
        { id: "l", type: "listings" },
        { id: "a", type: "content", category: "Story" },
      ])
    );
    expect(out.map((e) => [e.block.id, e.number])).toEqual([["l", "01"], ["a", "02"]]);
  });

  it("the first banded section is tinted and listings and faq alternate with content", () => {
    const out = narrativeSections(
      cfg([
        { id: "a", type: "content" },
        { id: "b", type: "content" },
        { id: "f", type: "faq" },
        { id: "l", type: "listings" },
        { id: "g", type: "gallery" },
        { id: "m", type: "contact" },
      ])
    );
    expect(out.map((e) => e.alt)).toEqual([true, false, true, false, false, false]);
  });
});

describe("listings block — narrative text and card fields", () => {
  it("keeps category, title, body and tagline on a listings block", () => {
    const b = normalizeLandingConfig({
      blocks: [{ id: "l", type: "listings", category: "Availability", title: "Available Units", body: "Look.", tagline: "Next." }],
    }).blocks[0]!;
    expect(b).toMatchObject({ category: "Availability", title: "Available Units", body: "Look.", tagline: "Next." });
  });

  it("keeps a listing's description and icon", () => {
    const cfg = normalizeLandingConfig({
      listings: [{ type: "sale", title: "Zillow", url: "https://z.com", description: "Browse", icon: "lucide:home" }, { title: "x", url: "u" }],
    });
    expect(cfg.listings[0]).toMatchObject({ description: "Browse", icon: "lucide:home" });
    expect(cfg.listings[1]!.description).toBeUndefined();
  });
});

describe("contact block — the closing look", () => {
  const contact = (raw: object) => normalizeLandingConfig({ blocks: [{ id: "c", type: "contact", ...raw }] }).blocks[0]!;

  it("leaves the look absent (the map) unless it is closing", () => {
    expect(contact({}).look).toBeUndefined();
    expect(contact({ look: "map" }).look).toBeUndefined();
    expect(contact({ look: "banner" }).look).toBeUndefined();
    expect(contact({ look: "closing" }).look).toBe("closing");
  });

  it("keeps its words and one photo, whichever look is chosen", () => {
    const raw = { title: "One.\nTwo.", body: "Welcome home.", images: [{ caption_title: "no file" }, { file: "a" }, { file: "b" }] };
    for (const look of ["closing", "map"]) {
      const c = contact({ ...raw, look });
      expect(c.title).toBe("One.\nTwo.");
      expect(c.body).toBe("Welcome home.");
      expect(c.images?.map((i) => i.file)).toEqual(["a"]);
    }
    expect(contact({}).images).toEqual([]);
  });

  it("survives a second normalize, and other blocks take no look", () => {
    const once = contact({ look: "closing", title: "T", images: [{ file: "a" }] });
    expect(contact(once)).toEqual(once);
    expect(normalizeLandingConfig({ blocks: [{ type: "board", look: "closing" }] }).blocks[0]!.look).toBeUndefined();
  });
});

describe("listColumns", () => {
  const n = (k: number) => Array.from({ length: k }, () => ({ text: "x" }));
  it("is one beside a photo, whatever the look", () => {
    for (const look of ["list", "bullets", "cards", "tiles", "ruled"] as const) {
      expect(listColumns(look, n(8), "text-image")).toBe(1);
      expect(listColumns(look, n(8), "image-text")).toBe(1);
    }
  });
  it("tiles: as many as there are, up to four", () => {
    expect([1, 2, 3, 4, 5, 9].map((k) => listColumns("tiles", n(k), "stats"))).toEqual([1, 2, 3, 4, 4, 4]);
  });
  it("cards and icon rows: two", () => {
    expect(listColumns("cards", n(5))).toBe(2);
    expect(listColumns("list", 5)).toBe(2);
  });
  it("dots and ruled: one up to six items, two above", () => {
    for (const look of ["bullets", "ruled"] as const) {
      expect(listColumns(look, n(6))).toBe(1);
      expect(listColumns(look, n(7))).toBe(2);
      expect(listColumns(look, n(11), "image-below")).toBe(2);
    }
  });
  it("resolvedListColumns honours a stored count", () => {
    const list = { look: "bullets" as const, items: n(11), columns: 1 };
    expect(resolvedListColumns(list)).toBe(1);
    expect(resolvedListColumns({ ...list, columns: undefined })).toBe(2);
  });
  it("lastItemSpans: only an odd, longest last item in a two-column icon list", () => {
    const items = [{ text: "aa" }, { text: "bb" }, { text: "a much longer last point" }];
    expect(lastItemSpans("list", items, 2)).toBe(true);
    expect(lastItemSpans("list", [...items.slice(0, 2), { text: "c" }], 2)).toBe(false);
    expect(lastItemSpans("list", items.slice(0, 2), 2)).toBe(false);
    expect(lastItemSpans("cards", items, 2)).toBe(false);
    expect(lastItemSpans("list", items, 1)).toBe(false);
  });
});

describe("listing card rule", () => {
  it("draws compact cards when no listing has a photo or a price", () => {
    expect(listingCardKind([{ image: null }, { image: null, price: " " }])).toBe("compact");
    expect(listingCardKind([])).toBe("compact");
  });
  it("draws unit cards when any listing has a photo or a price", () => {
    expect(listingCardKind([{ image: "f1" }, {}])).toBe("unit");
    expect(listingCardKind([{ price: "$1M" }])).toBe("unit");
  });
  it("a unit card without a photo shows the ringed icon; a photo card does not", () => {
    expect(listingShowsIcon("unit", { image: null })).toBe(true);
    expect(listingShowsIcon("unit", { image: "f1" })).toBe(false);
    expect(listingShowsIcon("compact", { image: "f1" })).toBe(true);
  });
});
