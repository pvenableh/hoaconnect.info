/**
 * Package 2.3: the Library hub. Old Storage, Rules and Governing paths land on their tab (admin or
 * member hub, query kept), tabs follow role and feature, one search labels results by tab, and
 * posted reports and minutes are linked.
 */
import { describe, it, expect } from "vitest";
import { libraryTarget } from "#core/shared/nav/library-redirect";
import { tabsOf, type NavContext } from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";
import {
  documentHit, governingHit, groupHits, libraryLinks, libraryRouteOpen, ruleHit, searchableTabsOf,
} from "#core/shared/library/hub";
import { GOVERNANCE_CATEGORIES } from "#core/app/composables/useGovernance";

const ctx = (o: { admin?: boolean; areas?: string[]; off?: string[]; caps?: string[] } = {}): NavContext => ({
  admin: !!o.admin,
  capabilities: capabilitiesFor(["member"]),
  canWork: (a: string) => !!o.admin || (o.areas ?? []).includes(a),
  residency: "owner",
  isEnabled: (m) => !(o.off ?? []).includes(m),
  orgFlag: () => true,
});
const keys = (c: NavContext) => tabsOf("library", c).map((t) => t.key);

describe("old Library paths", () => {
  it("send Rules and Governing to the admin hub for an admin, the member hub for others", () => {
    expect(libraryTarget("harborview", "rules", true)).toEqual({ path: "/harborview/admin/documents", query: { tab: "rules" } });
    expect(libraryTarget("harborview", "rules", false)).toEqual({ path: "/harborview/documents", query: { tab: "rules" } });
    expect(libraryTarget("harborview", "governing", false)).toEqual({ path: "/harborview/documents", query: { tab: "governing" } });
  });
  it("sends Storage to the admin Files tab, and keeps the query", () => {
    expect(libraryTarget("c", "files", true, { folder: "f1", tab: "x" })).toEqual({
      path: "/c/admin/documents", query: { folder: "f1", tab: "files" },
    });
  });
});

describe("tabs by role and feature", () => {
  it("an admin sees all four, Files last", () => {
    expect(keys(ctx({ admin: true }))).toEqual(["documents", "governing", "rules", "files"]);
  });
  it("a member sees three: Files is admin only (spec §7.4), even for a documents manager", () => {
    expect(keys(ctx())).toEqual(["documents", "governing", "rules"]);
    expect(keys(ctx({ areas: ["documents"] }))).toEqual(["documents", "governing", "rules"]);
  });
  it("a tab hides when its feature is off", () => {
    expect(keys(ctx({ admin: true, off: ["rules"] }))).toEqual(["documents", "governing", "files"]);
    expect(keys(ctx({ admin: true, off: ["documents", "governing"] }))).toEqual(["rules", "files"]);
    expect(keys(ctx({ admin: true, off: ["files"] }))).toEqual(["documents", "governing", "rules"]);
  });
});

describe("the hub opens when any tab's feature is on", () => {
  const on = (off: string[]) => (m: string) => !off.includes(m);
  it("opens the documents route with Documents off but Rules on", () => {
    expect(libraryRouteOpen("/documents", on(["documents"]))).toBe(true);
    expect(libraryRouteOpen("/admin/documents", on(["documents", "governing", "rules"]))).toBe(true); // Files
  });
  it("stays shut when every tab's feature is off, and Files never opens the member route", () => {
    expect(libraryRouteOpen("/admin/documents", on(["documents", "governing", "rules", "files"]))).toBe(false);
    expect(libraryRouteOpen("/documents", on(["documents", "governing", "rules"]))).toBe(false);
  });
  it("does not widen the document pages", () => {
    expect(libraryRouteOpen("/documents/abc", on(["documents"]))).toBe(false);
  });
});

describe("one search, results labelled by tab", () => {
  it("covers the first three tabs only, and none that is hidden", () => {
    expect(searchableTabsOf(ctx({ admin: true })).map((t) => t.key)).toEqual(["documents", "governing", "rules"]);
    expect(searchableTabsOf(ctx({ off: ["governing"] })).map((t) => t.key)).toEqual(["documents", "rules"]);
  });
  it("groups hits under each tab's name, in strip order, leaving empty tabs out", () => {
    const order = searchableTabsOf(ctx());
    const hits = [
      ruleHit("House rules", { id: "r1", title: "Pets", section_number: "4.1" }),
      documentHit("Documents", { id: "d1", title: "Pet form", category: "Forms" }),
      governingHit("Governing documents", { provision: { id: "p1", citation: "By-Law 3.5", heading: "Pets" }, document: { title: "By-Laws" } }),
    ];
    const g = groupHits(hits, order);
    expect(g.map((x) => x.label)).toEqual(["Documents", "Governing documents", "House rules"]);
    expect(g[1].hits[0]).toMatchObject({ title: "By-Law 3.5 · Pets", meta: "By-Laws", path: "/governing/provisions/p1" });
    expect(g[2].hits[0]).toMatchObject({ title: "4.1 Pets", path: null });
    expect(groupHits([hits[1]], order).map((x) => x.tab)).toEqual(["documents"]);
  });
});

describe("posted reports and minutes are linked, not copied", () => {
  it("point an admin at Reports and Meetings, a member at Posted reports and Meetings", () => {
    expect(libraryLinks(ctx({ admin: true, off: [] })).map((l) => l.key)).toEqual(["reports", "minutes"]);
    const m = libraryLinks(ctx());
    expect(m.find((l) => l.key === "minutes")?.path).toBe("/meetings?tab=past");
    expect(m.find((l) => l.key === "reports")?.path).toBe("/financials");
  });
  it("drop a link whose feature is off", () => {
    expect(libraryLinks(ctx({ off: ["meetings"] })).map((l) => l.key)).not.toContain("minutes");
  });
});

describe("house rules categories", () => {
  it("are Rules, Policies and Guidelines", () => {
    expect(GOVERNANCE_CATEGORIES.map((c) => c.label)).toEqual(["Rules", "Policies", "Guidelines"]);
  });
});
