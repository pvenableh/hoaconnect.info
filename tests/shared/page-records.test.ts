/**
 * Pages' values, limits and field rules (docs/spec-pages.md, "The records",
 * "Limits"; Decided 4, 5).
 */
import { describe, expect, it } from "vitest";
import {
  checkPageIntro,
  checkPageNavIcon,
  checkPageNavSlot,
  checkPageSlug,
  checkPageTitle,
  decidePageCreate,
  isPageSlug,
  MAX_PAGE_BLOCKS,
  MAX_PAGE_JSON_BYTES,
  MAX_PINNED_PAGES,
  PAGE_LIMIT,
  PAGE_NAV_SLOTS,
  PAGE_REFUSAL_TEXT,
  PAGE_STATUSES,
  PAGE_VISIBILITIES,
  pageLimitFor,
  slugFromTitle,
  uniquePageSlug,
} from "#core/shared/pages/records";

describe("the values and limits", () => {
  it("are the spec's", () => {
    expect(PAGE_LIMIT).toBe(12);
    expect(pageLimitFor("any-org")).toBe(12);
    expect(MAX_PAGE_BLOCKS).toBe(40);
    expect(MAX_PAGE_JSON_BYTES).toBe(200 * 1024);
    expect(MAX_PINNED_PAGES).toBe(3);
    expect([...PAGE_VISIBILITIES]).toEqual(["public", "members", "owners", "tenants", "board"]);
    expect([...PAGE_STATUSES]).toEqual(["draft", "published"]);
    expect([...PAGE_NAV_SLOTS]).toEqual(["none", "pages", "pinned", "public_menu"]);
  });
});

describe("slugs", () => {
  it("are lowercase letters, digits and single inner dashes, at most 60", () => {
    for (const ok of ["a", "garage", "garage-renovation-2027", "x".repeat(60)]) expect(isPageSlug(ok)).toBe(true);
    for (const bad of ["", "Garage", "-a", "a-", "a--b", "a b", "a_b", "é", "x".repeat(61), null, 7]) expect(isPageSlug(bad)).toBe(false);
  });

  it("come from a title", () => {
    expect(slugFromTitle("Garage Renovation — 2027")).toBe("garage-renovation-2027");
    expect(slugFromTitle("  Café & Rooftop!  ")).toBe("cafe-rooftop");
    expect(slugFromTitle("???")).toBe("page");
    expect(slugFromTitle(null)).toBe("page");
    const long = slugFromTitle(`${"word ".repeat(20)}`);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(isPageSlug(long)).toBe(true);
  });

  it("are made unique in the community", () => {
    expect(uniquePageSlug("garage", [])).toBe("garage");
    expect(uniquePageSlug("garage", ["garage"])).toBe("garage-2");
    expect(uniquePageSlug("garage", ["garage", "garage-2", null])).toBe("garage-3");
    const sixty = "x".repeat(60);
    const next = uniquePageSlug(sixty, [sixty]);
    expect(next).toBe(`${"x".repeat(58)}-2`);
    expect(isPageSlug(next)).toBe(true);
  });

  it("an editor's slug is checked, not rewritten, and unique per community", () => {
    const pages = [{ id: "p1", slug: "garage" }, { id: "p2", slug: "about" }];
    expect(checkPageSlug(" Rules ", pages)).toEqual({ ok: true, slug: "rules" });
    expect(checkPageSlug("my rules", pages)).toEqual({ ok: false, reason: "bad_slug" });
    expect(checkPageSlug("garage", pages)).toEqual({ ok: false, reason: "duplicate_slug" });
    expect(checkPageSlug("garage", pages, "p1")).toEqual({ ok: true, slug: "garage" });
  });
});

describe("text fields", () => {
  it("title: required, at most 80", () => {
    expect(checkPageTitle("  Garage   works ")).toEqual({ ok: true, title: "Garage works" });
    expect(checkPageTitle(" ")).toEqual({ ok: false, reason: "empty_title" });
    expect(checkPageTitle("t".repeat(81))).toEqual({ ok: false, reason: "title_too_long" });
    expect(checkPageTitle("t".repeat(80)).ok).toBe(true);
  });

  it("intro: optional, at most 600", () => {
    expect(checkPageIntro(null)).toEqual({ ok: true, intro: null });
    expect(checkPageIntro("  ")).toEqual({ ok: true, intro: null });
    expect(checkPageIntro("a\r\nb")).toEqual({ ok: true, intro: "a\nb" });
    expect(checkPageIntro("i".repeat(601))).toEqual({ ok: false, reason: "intro_too_long" });
  });

  it("icon: a lucide name, prefixes dropped", () => {
    expect(checkPageNavIcon("building-2")).toEqual({ ok: true, icon: "building-2" });
    expect(checkPageNavIcon("lucide:hammer")).toEqual({ ok: true, icon: "hammer" });
    expect(checkPageNavIcon("i-lucide-hammer")).toEqual({ ok: true, icon: "hammer" });
    expect(checkPageNavIcon("")).toEqual({ ok: true, icon: null });
    expect(checkPageNavIcon("<svg>")).toEqual({ ok: false, reason: "bad_icon" });
  });
});

describe("nav slots and pins", () => {
  const pages = [
    { id: "a", nav_slot: "pinned" },
    { id: "b", nav_slot: "pinned" },
    { id: "c", nav_slot: "pages" },
  ];

  it("public_menu is for public pages only", () => {
    expect(checkPageNavSlot("public_menu", "public", pages)).toEqual({ ok: true, slot: "public_menu" });
    expect(checkPageNavSlot("public_menu", "members", pages)).toEqual({ ok: false, reason: "menu_needs_public" });
    expect(checkPageNavSlot("sidebar", "members", pages)).toEqual({ ok: false, reason: "bad_nav_slot" });
  });

  it("at most 3 pinned per community", () => {
    expect(checkPageNavSlot("pinned", "members", pages, "c").ok).toBe(true);
    const three = [...pages, { id: "d", nav_slot: "pinned" }];
    expect(checkPageNavSlot("pinned", "members", three, "c")).toEqual({ ok: false, reason: "pin_limit" });
    expect(checkPageNavSlot("pinned", "members", three, "a").ok).toBe(true);
    expect(checkPageNavSlot("pinned", "members", three, null)).toEqual({ ok: false, reason: "pin_limit" });
  });
});

describe("the page limit", () => {
  it("refuses the 13th, drafts included, with the count", () => {
    expect(decidePageCreate(11)).toEqual({ ok: true });
    expect(decidePageCreate(12)).toEqual({ ok: false, reason: "page_limit", count: 12, limit: 12 });
    expect(PAGE_REFUSAL_TEXT.page_limit).toContain("12");
  });
});
