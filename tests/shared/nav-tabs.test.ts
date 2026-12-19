/**
 * Tabs of a hub page (plan-community-simple §3, spec §4): a tab is made from existing entries,
 * so its access is exactly theirs. Nothing here may widen who opens a page.
 */
import { describe, it, expect } from "vitest";
import { NAV_ENTRIES, NAV_TABS, meets, navEntry, tabsOf, type NavContext } from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";
import type { AreaKey } from "#core/shared/transition/grants";

function ctx(o: { admin?: boolean; areas?: AreaKey[]; residency?: NavContext["residency"]; actors?: any[]; off?: string[] } = {}): NavContext {
  const areas = new Set(o.areas ?? []);
  return {
    admin: !!o.admin,
    capabilities: capabilitiesFor(o.actors ?? ["member"]),
    canWork: (k) => !!o.admin || areas.has(k),
    residency: o.residency ?? "owner",
    isEnabled: (m) => !(o.off ?? []).includes(m),
    orgFlag: () => true,
  };
}
const keys = (hub: any, c: NavContext) => tabsOf(hub, c).map((t) => t.key);

describe("NAV_TABS", () => {
  it("names only real entries, with unique keys per hub", () => {
    for (const t of NAV_TABS) for (const id of t.entries) expect(navEntry(id), `${t.hub}/${t.key}: ${id}`).toBeTruthy();
    const seen = new Set(NAV_TABS.map((t) => `${t.hub}:${t.key}`));
    expect(seen.size).toBe(NAV_TABS.length);
    expect(NAV_ENTRIES.length).toBeGreaterThan(0);
  });
  it("an admin sees every tab of the five pages", () => {
    const a = ctx({ admin: true, actors: ["admin"] });
    expect(keys("meetings", a)).toEqual(["upcoming", "past", "presentations"]);
    expect(keys("decisions", a)).toEqual(["ideas", "open", "closed"]);
    expect(keys("library", a)).toEqual(["documents", "governing", "rules", "files"]);
    expect(keys("board", a)).toEqual(["roster", "handles", "ledger"]);
    expect(keys("email", a)).toEqual(["email"]);
  });
  it("an owner gets no Files, no Presentations, no Email", () => {
    const o = ctx();
    expect(keys("library", o)).toEqual(["documents", "governing", "rules"]);
    expect(keys("meetings", o)).toEqual(["upcoming", "past"]);
    expect(keys("email", o)).toEqual([]);
  });
  it("a module that is off hides its tabs", () => {
    expect(keys("decisions", ctx({ off: ["polls"] }))).toEqual(["ideas"]);
    expect(keys("library", ctx({ off: ["rules", "governing"] }))).toEqual(["documents"]);
  });
  it("a manager's tab follows the area, as the entry does", () => {
    const mgr = (areas: AreaKey[]) => ctx({ residency: "none", actors: ["property_manager"], areas });
    expect(keys("email", mgr(["communications"]))).toEqual(["email"]);
    expect(keys("email", mgr(["documents"]))).toEqual([]);
    expect(keys("board", mgr(["responsibilities"]))).toContain("handles");
  });
  it("a tab shows exactly when one of its entries meets", () => {
    const c = ctx({ admin: true, actors: ["admin"] });
    for (const t of NAV_TABS) expect(tabsOf(t.hub, c).some((x) => x.key === t.key)).toBe(t.entries.some((id) => meets(navEntry(id)!, c)));
  });
});
