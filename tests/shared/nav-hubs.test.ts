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
  NAV_ENTRIES,
  NAV_LAYOUTS,
  ROUTE_ONLY_GATES,
  ROUTE_ONLY_PAGES,
  SETUP_HUB,
  coveredPrefixes,
  isHub,
  layoutFor,
  navEntriesFor,
  pillsOf,
  visiblePills,
  type CommunityState,
  type NavContext,
} from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";
import { SECTION_ROOT_ROUTES, sectionHomeFor } from "#core/app/composables/useSectionNav";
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
  it("offers Today, Work, Money, Community, Homes, Board and Setup; the queue first with the manager hat", () => {
    expect(dockFor("running")).toEqual(["dashboard", "requests", "payments", "community", "people", "board-hub", "settings"]);
    expect(dockFor("running", true)).toEqual(["queue", "dashboard", "requests", "payments", "community", "people", "board-hub", "settings"]);
    const labels = navEntriesFor("admin", admin()).map((e) => e.label);
    expect(labels).toEqual(["Today", "Work", "Money", "Community", "Homes", "Board", "Setup"]);
  });

  // §3.2's pills, in its order; what the table has no page for (Reports,
  // Leases, Sales) waits for its page.
  it.each([
    ["dashboard", ["overview", "building"]],
    ["requests", ["requests-admin", "projects-admin", "tasks-admin", "approvals-admin", "leads"]],
    ["payments", ["payments-admin", "receivables-admin", "bank-admin", "quickbooks-admin", "expenses", "money-approvals-admin", "financial-reports-admin"]],
    ["community", ["email", "channels", "polls-admin", "ideas-admin", "pages-admin", "meetings-admin", "documents-admin", "storage", "moderation"]],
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
      people: "/admin/members",
      "board-hub": "/admin/boardroom",
      settings: "/admin/settings",
    });
  });

  it("every hub is an operate entry except Setup, and every pill matches its hub's kind", () => {
    for (const id of NAV_LAYOUTS.admin.filter((x) => isHub(x))) {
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
    expect(NAV_LAYOUTS.setup.filter((id) => id !== "queue" && id !== "setup-home")).toEqual(ids(pillsOf(SETUP_HUB)));
  });

  it("holds only setup entries, and no operate hub", () => {
    for (const id of NAV_LAYOUTS.setup.filter((id) => id !== "queue")) {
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
  const RETIRED = { comms: "community", records: "board-hub" } as const;

  it("keeps every entry's needs as they were", () => {
    const now = Object.fromEntries(NAV_ENTRIES.map((e) => [e.id, JSON.parse(JSON.stringify(e.needs))]));
    for (const [id, needs] of Object.entries(BASELINE.needs)) {
      if (id in RETIRED) {
        expect(now[id], `${id} is retired`).toBeUndefined();
        continue;
      }
      expect(now[id], id).toEqual(needs);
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
