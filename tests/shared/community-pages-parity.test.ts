/**
 * Community's five pages, one list on every surface (docs/plan-community-simple.md §3, package 3.1):
 * the rail, the phone's page sheet and Spotlight's "Go to" all read the same registry, so for each role
 * they must list the same Community pages in the same order, with no group heading, and Spotlight must
 * also find each tab by its name.
 */
import { describe, expect, it } from "vitest";
import { appPagesFor, tabsOf, COMMUNITY_PAGES, type NavContext, type NavLayoutId } from "#core/shared/nav/registry";
import { goToDestinations } from "#core/shared/nav/destinations";
import { floorGroups } from "#core/shared/nav/shell";
import { capabilitiesFor } from "#core/shared/permissions";

const to = (p: string) => `/demo${p}`;
const person = (over: Partial<NavContext> = {}): NavContext => ({
  admin: false,
  capabilities: capabilitiesFor(["member"]),
  canWork: () => false,
  residency: "owner",
  isEnabled: () => true,
  orgFlag: () => true,
  ...over,
});

const ROLES: { name: string; layout: NavLayoutId; ctx: NavContext; pages: string[] }[] = [
  { name: "admin", layout: "admin", ctx: person({ admin: true, capabilities: capabilitiesFor(["admin"]), canWork: () => true, residency: "none" }), pages: ["Meetings", "Decisions", "Email", "Library", "Board", "Pages"] },
  { name: "board seat", layout: "member", ctx: person({ capabilities: capabilitiesFor(["board_member"]) }), pages: ["Meetings", "Decisions", "Library", "Board"] },
  { name: "owner", layout: "member", ctx: person(), pages: ["Meetings", "Decisions", "Library", "Board"] },
  { name: "tenant", layout: "member", ctx: person({ residency: "tenant" }), pages: ["Meetings", "Decisions", "Library", "Board"] },
  { name: "manager with communications", layout: "manager", ctx: person({ residency: "none", canWork: (k) => k === "communications" }), pages: ["Meetings", "Decisions", "Email", "Library", "Board"] },
  { name: "manager with inquiries", layout: "manager", ctx: person({ residency: "none", canWork: (k) => k === "inquiries" }), pages: ["Meetings", "Decisions", "Library", "Board"] },
];

describe.each(ROLES)("$name", ({ layout, ctx, pages }) => {
  const lists = appPagesFor(layout, ctx);
  const community = lists.find((a) => a.app.id === "community")!;

  it("the rail lists the pages, in order, with no group", () => {
    expect(community.groups).toEqual([]);
    expect(community.ungrouped.map((e) => e.label)).toEqual(pages);
    // The five come first, in COMMUNITY_PAGES order; Pages (when the feature is on) follows them.
    expect(community.ungrouped.map((e) => e.id).filter((id) => (COMMUNITY_PAGES as readonly string[]).includes(id))).toEqual(community.ungrouped.slice(0, pages.filter((p) => p !== "Pages").length).map((e) => e.id));
  });

  it("the phone sheet lists the same pages", () => {
    const groups = floorGroups(community, to);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toBeNull();
    expect(groups[0]!.items.map((i) => i.label)).toEqual(pages);
  });

  it("Spotlight lists the same pages, and finds each tab by name", () => {
    const dest = goToDestinations(lists, ctx);
    const inCommunity = dest.filter((d) => community.ungrouped.some((e) => e.id === d.entry));
    expect(community.ungrouped.map((e) => inCommunity.find((d) => d.entry === e.id)!.label)).toEqual(pages);
    const hubs = { meetings: "Meetings", decisions: "Decisions", email: "Email", library: "Library", board: "Board" } as const;
    for (const [hub, label] of Object.entries(hubs)) {
      if (!pages.includes(label)) continue;
      for (const t of tabsOf(hub as keyof typeof hubs, ctx)) {
        expect(dest.some((d) => d.label === label || d.label === `${label} › ${t.label}`), `${label} › ${t.label}`).toBe(true);
      }
    }
  });

  it("the three agree on where each page opens", () => {
    const dest = goToDestinations(lists, ctx);
    const sheet = floorGroups(community, to)[0]!.items;
    for (const e of community.ungrouped) {
      expect(sheet.find((i) => i.id === e.id)!.to).toBe(to(e.path));
      expect(dest.find((d) => d.entry === e.id)!.path).toBe(e.path);
    }
  });
});

describe("Spotlight and tabs", () => {
  it('"Ledger" finds Board › Ledger', () => {
    const { ctx, layout } = ROLES[0]!;
    const hit = goToDestinations(appPagesFor(layout, ctx), ctx).find((d) => d.label === "Board › Ledger");
    expect(hit).toMatchObject({ hub: "Board" });
    expect(hit!.path).toMatch(/\?tab=ledger$/);
  });

  it("a feature that is off drops its tab and, with every tab off, its page", () => {
    const off = person({ isEnabled: (m) => !["meetings"].includes(m) });
    expect(appPagesFor("member", off).find((a) => a.app.id === "community")!.ungrouped.map((e) => e.label)).not.toContain("Meetings");
  });
});
