/**
 * Pinned pages as member nav entries (docs/spec-pages.md, "Nav"; Decided 5).
 */
import { describe, expect, it } from "vitest";
import { pinnedPageEntries, pageEntryId, pagePath, isPageEntryId, type PinnedPage } from "#core/shared/nav/page-entries";
import { NAV_ENTRIES, meets, type NavContext } from "#core/shared/nav/registry";

const pinned = (slug: string, over: Partial<PinnedPage> = {}): PinnedPage => ({ slug, title: slug.toUpperCase(), nav_slot: "pinned", nav_icon: null, sort: null, intro: null, ...over });

/** A tenant with no hats, in a community whose `off` modules are switched off. */
const tenant = (off: string[] = []): NavContext => ({
  admin: false,
  capabilities: [],
  canWork: () => false,
  residency: "tenant",
  isEnabled: (m) => !off.includes(m),
  orgFlag: () => true,
});

describe("pinnedPageEntries", () => {
  it("turns a pinned page into a member entry on /p/<slug>, needing the pages module", () => {
    const [entry] = pinnedPageEntries([pinned("garage", { title: "Garage renovation", nav_icon: "hammer", intro: " Works on P1 " })]);
    expect(entry).toEqual({
      id: "page:garage",
      kind: "operate",
      label: "Garage renovation",
      icon: "hammer",
      path: "/p/garage",
      needs: [{ module: "pages" }],
      description: "Works on P1",
      app: "community",
      group: "publish",
    });
    expect(pageEntryId("garage")).toBe(entry.id);
    expect(pagePath("garage")).toBe(entry.path);
    expect(isPageEntryId(entry.id)).toBe(true);
  });

  it("gives at most 3, in sort order", () => {
    const entries = pinnedPageEntries([
      pinned("d", { sort: 4 }),
      pinned("a", { sort: 1 }),
      pinned("c", { sort: 3 }),
      pinned("b", { sort: 2 }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["page:a", "page:b", "page:c"]);
  });

  it("leaves out pages that are not pinned, bad slugs and repeats", () => {
    const entries = pinnedPageEntries([
      pinned("list", { nav_slot: "pages" }),
      pinned("menu", { nav_slot: "public_menu" }),
      pinned("Bad Slug"),
      pinned("ok"),
      pinned("ok", { title: "Again" }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(["page:ok"]);
  });

  it("falls back to a default icon and the slug for a label", () => {
    const [e] = pinnedPageEntries([pinned("rules", { title: "  ", nav_icon: " " })]);
    expect(e.icon).toBe("file-text");
    expect(e.label).toBe("rules");
    expect(e).not.toHaveProperty("description");
  });

  it("is offered only while the pages module is on", () => {
    const [e] = pinnedPageEntries([pinned("garage")]);
    expect(meets(e, tenant())).toBe(true);
    expect(meets(e, tenant(["pages"]))).toBe(false);
    expect(meets(e, tenant(["ideas"]))).toBe(true);
  });

  it("never collides with a registry entry", () => {
    const [e] = pinnedPageEntries([pinned("home")]);
    expect(NAV_ENTRIES.some((r) => r.id === e.id)).toBe(false);
    expect(NAV_ENTRIES.some((r) => isPageEntryId(r.id))).toBe(false);
  });

  it("is empty with no pages", () => {
    expect(pinnedPageEntries([])).toEqual([]);
  });
});
