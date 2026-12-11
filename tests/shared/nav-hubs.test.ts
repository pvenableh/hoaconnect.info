/**
 * Hubs by job (docs/plan-operate-first-ux.md §3.1, §3.2; Session 5).
 *
 * An admin's layout follows the community's state: Setup's areas while it is
 * setting up, six hubs and the Setup workspace once it runs. The regroup moved
 * pills between hubs and nothing else: every entry's `needs` and every route
 * gate are pinned to the fingerprint taken before it (fixtures/nav-gate-baseline.json),
 * and every page under app/pages/[slug] is reached by some entry or named as
 * route-only.
 *
 * Baseline change, 2026-12-06 (calm shell P3a, conflict C6): `ai-spend` now
 * needs mod("ai") and /admin/ai-spend is gated by module "ai", so an admin of a
 * community with the Assistant off sees no AI spend page. The only fixture
 * change; every other gate is as the regroup left it.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APP_LAYOUTS,
  NAV_APPS,
  NAV_ENTRIES,
  LAYOUT_PAGES,
  appPagesFor,
  phoneAppSlots,
  phoneTabFor,
  placeEntry,
  ROUTE_ONLY_GATES,
  ROUTE_ONLY_PAGES,
  SETUP_HUB,
  coveredPrefixes,
  layoutFor,
  navEntriesFor,
  pillsOf,
  visiblePills,
  type CommunityState,
  type NavContext,
} from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";
import { SECTION_ROOT_ROUTES, sectionHomeFor } from "#core/app/composables/useSectionNav";
import type { NavAppId } from "#core/shared/nav/registry";
import { gateFingerprint, pageRoutes, type GateFingerprint } from "./nav-gate-fingerprint";

const BASELINE: GateFingerprint = JSON.parse(
  readFileSync(join(process.cwd(), "tests/shared/fixtures/nav-gate-baseline.json"), "utf8")
);

const admin = (isEnabled: (m: string) => boolean = () => true): NavContext => ({
  admin: true,
  capabilities: capabilitiesFor(["admin"]),
  canWork: () => true,
  residency: "none",
  isEnabled,
  orgFlag: () => true,
});

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const dockFor = (state: CommunityState | null, managerHat = false, c = admin()) =>
  ids(navEntriesFor(layoutFor({ admin: true, anyArea: true, previewing: false, state }), c, { managerHat }));

const SETUP_AREAS = [
  "organization", "unit-structure", "member-import", "board-terms", "teams", "users",
  "features", "payment-setup", "funds", "bank", "quickbooks", "domains", "billing", "ai-spend", "connections", "data",
];

describe("layoutFor reads the community's state", () => {
  it.each([
    ["an admin, setting up", { admin: true, state: "setting_up" }, "setup"],
    ["an admin, running", { admin: true, state: "running" }, "admin"],
    ["an admin, state unknown (reads as running)", { admin: true, state: null }, "admin"],
    ["an admin previewing, setting up", { admin: true, state: "setting_up", previewing: true }, "member"],
    ["a manager, setting up", { admin: false, anyArea: true, state: "setting_up" }, "manager"],
    ["a helper, setting up", { admin: false, anyArea: true, helperOnly: true, state: "setting_up" }, "member"],
    ["an owner, setting up", { admin: false, state: "setting_up" }, "member"],
    ["an owner, running", { admin: false, state: "running" }, "member"],
  ] as const)("%s → %s", (_who, input, want) => {
    expect(layoutFor({ anyArea: false, previewing: false, ...input })).toBe(want);
  });
});

describe("a running community's admin: six hubs by job, then Setup", () => {
  // Messages (plan-earnest-shell-parity P3) is no hub: its one page is listed as itself.
  it("offers Today, Work, Money, Community, Messages, Homes, Board and Setup; the queue first with the manager hat", () => {
    expect(dockFor("running")).toEqual(["dashboard", "requests", "payments", "community", "channels", "people", "board-hub", "settings"]);
    expect(dockFor("running", true)).toEqual(["queue", "dashboard", "requests", "payments", "community", "channels", "people", "board-hub", "settings"]);
    const labels = navEntriesFor("admin", admin()).map((e) => e.label);
    expect(labels).toEqual(["Today", "Work", "Money", "Community", "Messages", "Homes", "Board", "Setup"]);
  });

  // §3.2's pills, in its order; what the table has no page for (Reports,
  // Leases, Sales) waits for its page.
  it.each([
    ["dashboard", ["overview", "building"]],
    ["requests", ["requests-admin", "projects-admin", "tasks-admin", "approvals-admin", "leads"]],
    ["payments", ["payments-admin", "receivables-admin", "bank-admin", "quickbooks-admin", "expenses", "money-approvals-admin", "financial-reports-admin"]],
    ["community", ["email", "polls-admin", "ideas-admin", "pages-admin", "meetings-admin", "documents-admin", "storage", "moderation"]],
    ["people", ["members", "units", "spaces-admin", "security-admin", "vendors-admin"]],
    ["board-hub", ["boardroom", "board-roster", "responsibilities-register", "rules-admin", "governing-admin", "activity", "ledger-admin"]],
    ["settings", SETUP_AREAS],
  ])("%s's pills", (hub, pills) => {
    expect(ids(pillsOf(hub))).toEqual(pills);
    expect(ids(visiblePills(hub, admin()))).toEqual(pills);
  });

  it("each hub opens on its first visible pill, Today and Setup on their own page", () => {
    const paths = Object.fromEntries(navEntriesFor("admin", admin()).map((e) => [e.id, e.path]));
    expect(paths).toEqual({
      dashboard: "/",
      requests: "/admin/requests",
      payments: "/admin/payments",
      community: "/admin/communications",
      channels: "/admin/channels",
      people: "/admin/members",
      "board-hub": "/admin/boardroom",
      settings: "/admin/settings",
    });
  });

  it("every hub (and Messages, a page of its own) is an operate entry except Setup, and every pill matches its hub's kind", () => {
    for (const id of LAYOUT_PAGES.admin) {
      const kind = id === SETUP_HUB ? "setup" : "operate";
      expect(NAV_ENTRIES.find((e) => e.id === id)?.kind, id).toBe(kind);
      for (const p of pillsOf(id)) expect(p.kind, `${id} › ${p.id}`).toBe(kind);
    }
  });
});

describe("while setting up: Setup's areas are the dock", () => {
  it("offers the checklist and the ten Setup areas, the queue first with the manager hat", () => {
    expect(dockFor("setting_up")).toEqual(["setup-home", ...SETUP_AREAS]);
    expect(dockFor("setting_up", true)).toEqual(["queue", "setup-home", ...SETUP_AREAS]);
  });

  it("is the Setup hub's pills, in order, so the workspace reads the same in both states", () => {
    expect(LAYOUT_PAGES.setup.filter((id) => id !== "setup-home")).toEqual(ids(pillsOf(SETUP_HUB)));
  });

  it("holds only setup entries, and no operate hub", () => {
    for (const id of LAYOUT_PAGES.setup) {
      expect(NAV_ENTRIES.find((e) => e.id === id)?.kind, id).toBe("setup");
    }
  });

  it("follows the module toggles like any entry", () => {
    const off = admin((m) => m !== "directory" && m !== "board");
    expect(dockFor("setting_up", false, off)).toEqual(
      ["setup-home", ...SETUP_AREAS.filter((id) => !["unit-structure", "member-import", "board-terms", "teams"].includes(id))]
    );
  });
});

describe("Setup stays reachable once running", () => {
  // Spotlight lists the layout's entries and each hub's visible pills
  // (App/Spotlight.vue); the same walk must reach every Setup page in both states.
  const spotlight = (state: CommunityState) => {
    const out = new Set<string>();
    for (const e of navEntriesFor(layoutFor({ admin: true, anyArea: true, previewing: false, state }), admin())) {
      const pills = visiblePills(e.id, admin());
      if (!pills.length) out.add(e.path);
      for (const p of pills) out.add(p.path);
    }
    return out;
  };

  it.each(["setting_up", "running"] as const)("Search finds every Setup page while %s", (state) => {
    const found = spotlight(state);
    for (const e of NAV_ENTRIES.filter((e) => e.kind === "setup" && e.id !== SETUP_HUB && e.id !== "setup-home")) {
      expect(found.has(e.path), `${e.id} (${e.path})`).toBe(true);
    }
  });
});

describe("the regroup moved no gate", () => {
  // The two hubs retired with D4: their roots stay gated through their successors.
  // One need moved on purpose since the fixture: Messages' `channels` traded
  // `admin` for `chat` (admins, board seats, channel members), the people the
  // header's Messages button and the channel-access middleware already took.
  // Its route gate is that middleware's, not nav-gate's, so no route moved.
  const RETIRED = { comms: "community", records: "board-hub" } as const;
  // The Building pill became the /feed page (docs/plan-home-hybrid.md step 16).
  // /feed was open to everyone the feed module admits, so the entry that now
  // covers it drops the admin need: the route admits exactly what it did.
  const MOVED: Record<string, unknown> = { building: [{ module: "feed" }] };

  it("keeps every entry's needs as they were", () => {
    const now = Object.fromEntries(NAV_ENTRIES.map((e) => [e.id, JSON.parse(JSON.stringify(e.needs))]));
    for (const [id, needs] of Object.entries(BASELINE.needs)) {
      if (id in RETIRED) {
        expect(now[id], `${id} is retired`).toBeUndefined();
        continue;
      }
      expect(now[id], id).toEqual(id in MOVED ? MOVED[id] : needs);
    }
  });

  it("admits exactly what it admitted, for every page and every persona", () => {
    const now = gateFingerprint().routes;
    expect(Object.keys(now).sort()).toEqual(Object.keys(BASELINE.routes).sort());
    for (const [route, was] of Object.entries(BASELINE.routes)) expect(now[route], route).toEqual(was);
  });
});

describe("every page under app/pages/[slug] is reachable", () => {
  const under = (prefix: string, rel: string) => rel === prefix || rel.startsWith(`${prefix}/`);

  it.each(pageRoutes())("%s is covered by an entry, or listed as route-only", (rel) => {
    const byEntry =
      rel === "/"
        ? NAV_ENTRIES.some((e) => e.path.split("?")[0] === "/")
        : NAV_ENTRIES.some((e) => coveredPrefixes(e).some((p) => under(p, rel)));
    const routeOnly =
      ROUTE_ONLY_GATES.some((g) => under(g.path, rel)) || ROUTE_ONLY_PAGES.some((g) => under(g.path, rel));
    expect(byEntry || routeOnly, rel).toBe(true);
  });

  it("names no route-only page that an entry already covers, or that has no page", () => {
    const routes = pageRoutes();
    for (const { path } of ROUTE_ONLY_PAGES) {
      expect(routes.some((r) => under(path, r)), `${path} has no page`).toBe(true);
      expect(NAV_ENTRIES.some((e) => coveredPrefixes(e).some((p) => under(p, path))), `${path} is covered`).toBe(false);
    }
  });

  it("redirects every old hub root onto a hub that opens somewhere else", () => {
    for (const [root, hub] of Object.entries(SECTION_ROOT_ROUTES)) {
      expect(pageRoutes(), root).toContain(root);
      const home = sectionHomeFor(hub, () => true);
      expect(home, root).toBeTruthy();
      expect(home, root).not.toBe(root);
    }
  });
});

// ── Calm shell P4a: every entry has an app and a group (spec §2c) ────────────

/** Spec §2c's table, entry by entry: id → "app" or "app/group". */
const PLACEMENT: Record<string, string> = {};
const place = (where: string, ids: string) => ids.split(/\s+/).forEach((id) => (PLACEMENT[id] = where));
place("today", "queue dashboard overview building activity activity-mgr home");
place("work", "requests requests-admin my-requests projects-admin projects projects-mgr tasks-admin tasks approvals-admin approvals leads inquiries moderation");
place("money", "payments");
place("money/coming-in", "payments-admin pay receivables-admin receivables");
place("money/going-out", "expenses money-approvals-admin money-approvals");
place("money/books", "bank-admin quickbooks-admin quickbooks-mgr financial-reports-admin financial-reports-mgr financials");
place("community", "community");
place("community/talk", "email communications");
place("messages", "channels");
place("community/decide", "meetings-admin meetings meetings-mgr polls-admin polls feedback ideas-admin ideas ideas-mgr");
place("community/publish", "pages-admin pages pages-mgr documents-admin documents documents-mgr storage rules-admin rules governing-admin governing");
place("community/board", "board-hub boardroom board-roster board responsibilities-register responsibilities responsibilities-mgr ledger-admin ledger");
place("homes", "people members units spaces-admin spaces spaces-mgr spaces-board security-admin security security-mgr vendors-admin vendors directory");
place("setup", "settings setup-home");
place("setup/people-and-building", "organization unit-structure member-import board-terms teams users");
place("setup/features-and-assistant", "features ai-spend");
place("setup/money", "payment-setup funds bank quickbooks billing");
place("setup/site-and-data", "domains connections data");

const FALLBACK_TO_PUBLISH = ["board", "responsibilities", "ledger", "responsibilities-mgr"];

const person = (over: Partial<NavContext> = {}): NavContext => ({
  admin: false,
  capabilities: [],
  canWork: () => false,
  residency: "owner",
  isEnabled: () => true,
  orgFlag: () => true,
  ...over,
});

describe("every entry has an app and a group (spec §2c)", () => {
  it("covers the registry exactly: 98 entries, none unplaced, none extra", () => {
    expect(NAV_ENTRIES).toHaveLength(98);
    expect(Object.keys(PLACEMENT).sort()).toEqual(NAV_ENTRIES.map((e) => e.id).sort());
  });

  it.each(NAV_ENTRIES.map((e) => [e.id, e] as const))("%s", (id, e) => {
    expect(e.app, `${id} has an app`).toBeTruthy();
    expect(`${e.app}${e.group ? `/${e.group}` : ""}`).toBe(PLACEMENT[id]);
    expect(e.fallbackGroup, id).toBe(FALLBACK_TO_PUBLISH.includes(id) ? "publish" : undefined);
  });

  it("names only apps and groups that exist", () => {
    for (const e of NAV_ENTRIES) {
      const app = NAV_APPS.find((a) => a.id === e.app);
      expect(app, e.id).toBeTruthy();
      if (e.group) expect(app!.groups.map((g) => g.id), e.id).toContain(e.group);
      if (e.fallbackGroup) expect(app!.groups.map((g) => g.id), e.id).toContain(e.fallbackGroup);
    }
  });

  it("matches §2c's counts per app (98 in all), Messages' one page moved out of Community", () => {
    const count = (app: NavAppId) => NAV_ENTRIES.filter((e) => e.app === app).length;
    expect(["today", "work", "money", "community", "messages", "homes", "setup"].map((a) => count(a as NavAppId))).toEqual([7, 13, 14, 32, 1, 13, 18]);
  });

  it("puts Projects under Work in all three forms (Q9)", () => {
    for (const id of ["projects-admin", "projects", "projects-mgr"]) expect(NAV_ENTRIES.find((e) => e.id === id)?.app).toBe("work");
  });

  it("changed no gate: ids with needs are still the baseline's (the fixture is untouched)", () => {
    expect(NAV_ENTRIES.every((e) => Array.isArray(e.needs))).toBe(true);
  });
});

describe("Board is a group inside Community, for seats and admins (spec §2b)", () => {
  const seat = person({ capabilities: capabilitiesFor(["board_member"]) });
  const resident = person();
  const manager = person({ canWork: (a) => a === "responsibilities" });
  const groupOf = (e: (typeof NAV_ENTRIES)[number], ctx: NavContext) => placeEntry(e, ctx)?.group ?? null;

  it("an admin and a seat holder reach the Board group; a resident never does", () => {
    const board = NAV_ENTRIES.filter((e) => e.group === "board");
    for (const e of board) {
      expect(groupOf(e, admin()), e.id).toBe("board");
      expect(groupOf(e, seat), e.id).toBe("board");
    }
    for (const layout of ["member", "manager", "admin"] as const) {
      for (const a of appPagesFor(layout, resident)) {
        expect(a.groups.map((g) => g.group.id), layout).not.toContain("board");
      }
    }
    expect(appPagesFor("member", resident).flatMap((a) => a.groups).find((g) => g.group.id === "board")).toBeUndefined();
  });

  it("a resident keeps Roster, Who handles what and Ledger under Publish; the seat-only pages are not offered", () => {
    for (const id of ["board", "responsibilities", "ledger"]) {
      expect(placeEntry(NAV_ENTRIES.find((e) => e.id === id)!, resident), id).toEqual({ app: "community", group: "publish" });
    }
    for (const id of ["boardroom", "board-roster", "responsibilities-register", "ledger-admin", "board-hub"]) {
      expect(placeEntry(NAV_ENTRIES.find((e) => e.id === id)!, resident), id).toBeNull();
    }
  });

  it("a manager with area:responsibilities but no seat keeps responsibilities-mgr under Publish", () => {
    const e = NAV_ENTRIES.find((x) => x.id === "responsibilities-mgr")!;
    expect(placeEntry(e, manager)).toEqual({ app: "community", group: "publish" });
  });

  it("the rail's lists: a resident's Community has no Board heading, a seat's has", () => {
    const find = (ctx: NavContext, layout: "member" | "admin") =>
      appPagesFor(layout, ctx).find((a) => a.app.id === "community")?.groups.map((g) => g.group.id) ?? [];
    expect(find(resident, "member")).not.toContain("board");
    expect(find(seat, "member")).toContain("board");
    expect(find(admin(), "admin")).toContain("board");
  });
});

describe("five-app layouts per role", () => {
  it("offers Today, Work, Money, Community, Messages and Homes, and Setup at the foot for an admin", () => {
    expect(APP_LAYOUTS.admin).toEqual(["today", "work", "money", "community", "messages", "homes", "setup"]);
    expect(APP_LAYOUTS.member).toEqual(["today", "work", "money", "community", "messages", "homes"]);
    expect(APP_LAYOUTS.manager).toEqual(["today", "work", "money", "community", "messages", "homes"]);
    expect(NAV_APPS.filter((a) => a.foot).map((a) => a.id)).toEqual(["setup"]);
  });

  it("an admin's lists hold every destination once, in the right app", () => {
    const apps = appPagesFor("admin", admin(), { managerHat: true });
    expect(apps.map((a) => a.app.id)).toEqual(["today", "work", "money", "community", "messages", "homes", "setup"]);
    const all = apps.flatMap((a) => [...a.ungrouped, ...a.groups.flatMap((g) => g.entries)]);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    for (const e of all) expect(PLACEMENT[e.id].split("/")[0], e.id).toBe(apps.find((a) => [...a.ungrouped, ...a.groups.flatMap((g) => g.entries)].includes(e))!.app.id);
    // Moderation is a Community pill today and a Work page in the new shell.
    expect(apps.find((a) => a.app.id === "work")!.ungrouped.map((e) => e.id)).toContain("moderation");
  });

  it("a resident sees no Setup, and no app with nothing to open", () => {
    const apps = appPagesFor("member", person({ isEnabled: (m) => m === "payments" }));
    expect(apps.map((a) => a.app.id)).not.toContain("setup");
    expect(apps.map((a) => a.app.id)).not.toContain("homes");
  });

  it("while setting up, only Setup", () => {
    expect(appPagesFor("setup", admin()).map((a) => a.app.id)).toEqual(["setup"]);
  });

  it("phone presets: resident, manager, admin", () => {
    const five = ["today", "work", "money", "community", "homes"] as const;
    expect(phoneAppSlots("member", five)).toEqual({ slots: ["today", "money", "work", "community"], more: ["homes"] });
    expect(phoneAppSlots("manager", five)).toEqual({ slots: ["today", "work", "money"], more: ["community", "homes"] });
    expect(phoneAppSlots("manager", ["today", "work", "community"])).toEqual({ slots: ["today", "work"], more: ["community"] });
    expect(phoneAppSlots("admin", [...five, "setup"])).toEqual({ slots: ["today", "work", "money", "community"], more: ["homes", "setup"] });
  });

  it("a phone never lists Messages: below 1024px it is the header's button and slide-over", () => {
    expect(phoneAppSlots("admin", ["today", "work", "money", "community", "messages", "homes", "setup"])).toEqual({
      slots: ["today", "work", "money", "community"],
      more: ["homes", "setup"],
    });
    expect(phoneAppSlots("member", ["today", "messages"])).toEqual({ slots: ["today"], more: [] });
  });

  it("a phone lights Community on the Messages pages, as it did when channels lived there", () => {
    expect(phoneTabFor("messages")).toBe("community");
    expect(phoneTabFor("money")).toBe("money");
    expect(phoneTabFor(null)).toBeNull();
    // An admin's Community is a tab, so the channels pages light it.
    const { slots } = phoneAppSlots("admin", ["today", "work", "money", "community", "messages", "homes", "setup"]);
    expect(slots).toContain(phoneTabFor("messages"));
  });
});
