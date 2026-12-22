/**
 * The nav registry (docs/spec-capability-nav.md): one source of entries, and
 * every entry's gate matches the middleware on its route. If an entry shows,
 * its page opens for that person; if the nav hides an entry for a module, the
 * route refuses it too (module.global reads the registry's table).
 */
import { FINANCE_FEATURES, featureOn } from "#core/shared/finance/levels";
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NAV_ENTRIES,
  LAYOUT_PAGES,
  ROUTE_ONLY_GATES,
  coveredPrefixes,
  entriesForPath,
  homePathFor,
  isHub,
  layoutFor,
  meets,
  moduleForPath,
  moduleRoutePrefixes,
  moduleGatedPrefixes,
  navEntriesFor,
  navEntry,
  tabsOf,
  appPagesFor,
  pillsOf,
  previewContext,
  routeAllowed,
  visiblePills,
  type NavContext,
  type NavEntry,
} from "#core/shared/nav/registry";
import { AREAS, AREA_KEYS, MANAGER_GRANT_KEYS, type AreaKey } from "#core/shared/transition/grants";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";
import { ALL_MODULE_KEYS } from "#core/app/composables/useModules";
import { pinnedPageEntries } from "#core/shared/nav/page-entries";

const PAGES = join(process.cwd(), "app/pages/[slug]");

function pageFile(path: string): string | null {
  const rel = path.split("?")[0];
  const candidates = rel === "/" ? [join(PAGES, "index.vue")] : [join(PAGES, `${rel}.vue`), join(PAGES, rel, "index.vue")];
  return candidates.find((f) => existsSync(f)) ?? null;
}

interface PageGate {
  middleware: string[];
  managerCapability: string | null;
}

function pageGate(file: string): PageGate {
  const src = readFileSync(file, "utf8");
  const mw = src.match(/middleware:\s*\[([^\]]*)\]/);
  const names = mw ? [...mw[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]) : [];
  const capm = src.match(/managerCapability:\s*["']([a-z_]+)["']/);
  return { middleware: names, managerCapability: capm?.[1] ?? null };
}

const allOn = () => true;

function ctx(over: Partial<NavContext> & { areas?: AreaKey[]; actors?: Actor[] } = {}): NavContext {
  const areas = new Set(over.areas ?? []);
  return {
    admin: over.admin ?? false,
    capabilities: over.capabilities ?? capabilitiesFor(over.actors ?? ["member"]),
    canWork: over.canWork ?? ((k) => (over.admin ?? false) || areas.has(k)),
    residency: over.residency ?? "owner",
    isEnabled: over.isEnabled ?? allOn,
    orgFlag: over.orgFlag ?? (() => true),
    billed: over.billed,
    pagesListed: over.pagesListed,
    pinnedPages: over.pinnedPages,
    booksGrant: over.booksGrant,
  };
}

const PERSONAS: Record<string, NavContext> = {
  admin: ctx({ admin: true, actors: ["admin"] }),
  owner: ctx(),
  tenant: ctx({ residency: "tenant" }),
  director: ctx({ actors: ["member", "board_member"] }),
  treasurer: ctx({ actors: ["member", "board_treasurer"] }),
  president: ctx({ actors: ["member", "board_president"] }),
  fullService: ctx({ residency: "none", actors: ["property_manager"], areas: [...MANAGER_GRANT_KEYS] }),
  ...Object.fromEntries(
    MANAGER_GRANT_KEYS.map((k) => [`manager:${k}`, ctx({ residency: "none", actors: ["property_manager"], areas: [k] })])
  ),
};

const relOf = (e: NavEntry) => e.path.split("?")[0];

/** What each page middleware admits, modelled on core/app/middleware/*. */
function admits(gate: PageGate, rel: string, c: NavContext): boolean {
  const anyArea = AREA_KEYS.some((k) => c.canWork(k));
  return gate.middleware.every((m) => {
    switch (m) {
      case "admin":
        return c.admin;
      case "manager":
        return c.admin || (anyArea && (!gate.managerCapability || c.canWork(gate.managerCapability as AreaKey)));
      case "nav-gate":
        return routeAllowed(rel, c);
      case "channel-access": // admins, the board, and anyone invited to a channel
      case "admin-or-board":
      case "auth":
      case "subscription":
      case "section-home":
      case "settings-tab-moved": // redirects an old ?tab= link; refuses nobody
        return true;
      default:
        throw new Error(`unmodelled middleware "${m}"`);
    }
  });
}

describe("registry shape", () => {
  it("has unique ids, and every layout names a real entry", () => {
    const ids = NAV_ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const list of Object.values(LAYOUT_PAGES)) for (const id of list) expect(ids, id).toContain(id);
  });

  it("puts every pill under a hub, and a pill in a layout only where a layout means it", () => {
    // Setting up, Setup's areas ARE the dock; a board seat's register and its
    // Board Room are slots of their own in the member dock and pills of Board for an admin.
    const pillSlots: Record<string, readonly string[]> = {
      setup: pillsOf("settings").map((p) => p.id),
      member: ["boardroom", "responsibilities-register"],
    };
    for (const e of NAV_ENTRIES.filter((e) => e.section)) {
      expect(NAV_ENTRIES.some((h) => h.id === e.section && !h.section), e.id).toBe(true);
    }
    for (const [layout, list] of Object.entries(LAYOUT_PAGES)) {
      for (const id of list) {
        if (!NAV_ENTRIES.find((e) => e.id === id)?.section) continue;
        expect(pillSlots[layout] ?? [], `${id} is a pill and a ${layout} slot`).toContain(id);
      }
    }
  });

  it("names only real module keys", () => {
    // `projects` is a ModuleKey that Settings → Modules has no switch for yet.
    const known = new Set([...ALL_MODULE_KEYS, ...FINANCE_FEATURES, "projects", ...ROUTE_ONLY_GATES.map((g) => g.module)]);
    for (const e of NAV_ENTRIES)
      for (const n of e.needs)
        if ("module" in n) for (const k of typeof n.module === "string" ? [n.module] : n.module) expect(known.has(k), `${e.id}: ${k}`).toBe(true);
  });
});

describe("every entry's gate matches the middleware on its route", () => {
  // A Community page (`tabHub`) gates nothing: the entries its tabs are made from do, and are checked here.
  for (const e of NAV_ENTRIES.filter((x) => !x.tabHub)) {
    it(`${e.id} → ${e.path}`, () => {
      const file = pageFile(e.path);
      expect(file, `no page for ${e.path}`).not.toBeNull();
      const gate = pageGate(file!);
      for (const [who, c] of Object.entries(PERSONAS)) {
        if (!meets(e, c)) continue;
        expect(admits(gate, relOf(e), c), `${who} sees ${e.id} but ${gate.middleware.join(",")} refuses`).toBe(true);
      }
    });
  }

  it("an area entry on an open page is backed by that area's server gate", () => {
    for (const e of NAV_ENTRIES) {
      const areaNeed = e.needs.find((n): n is { area: AreaKey } => "area" in n && n.area !== "any");
      if (!areaNeed) continue;
      const gate = pageGate(pageFile(e.path)!);
      if (gate.middleware.includes("manager") || gate.middleware.includes("nav-gate")) continue;
      expect(AREAS.find((a) => a.key === areaNeed.area)?.gate, e.id).toBeTruthy();
    }
  });
});

describe("module gates: module.global reads the registry", () => {
  it("gates each single-module entry's route on its module", () => {
    for (const e of NAV_ENTRIES) {
      const keys = e.needs.flatMap((n) => ("module" in n && typeof n.module === "string" ? [n.module] : []));
      if (keys.length !== 1) continue;
      for (const p of moduleGatedPrefixes(e)) expect(moduleForPath(p), `${e.id} ${p}`).toBe(keys[0]);
    }
  });

  it("never maps one prefix to two modules", () => {
    const seen = new Map<string, string>();
    for (const e of NAV_ENTRIES) {
      const keys = e.needs.flatMap((n) => ("module" in n && typeof n.module === "string" ? [n.module] : []));
      if (keys.length !== 1) continue;
      for (const p of moduleGatedPrefixes(e)) {
        if (seen.has(p)) expect(seen.get(p), p).toBe(keys[0]);
        seen.set(p, keys[0]);
      }
    }
  });

  it("drops none of the gates the old route-prefix table had", () => {
    const OLD: [string, string[]][] = [
      ["feed", ["/feed"]],
      ["meetings", ["/meetings", "/admin/meetings"]],
      ["polls", ["/polls", "/admin/polls"]],
      ["documents", ["/documents", "/admin/documents"]],
      ["rules", ["/rules"]],
      ["governing", ["/governing"]],
      ["board", ["/board"]],
      ["payments", ["/payments", "/admin/payments"]],
      ["expenses", ["/admin/expenses"]],
      ["requests", ["/requests", "/admin/requests"]],
      ["projects", ["/projects", "/admin/projects"]],
      ["moderation", ["/admin/moderation"]],
      ["email", ["/admin/communications", "/admin/email"]],
      ["directory", ["/admin/members", "/admin/units", "/admin/teams"]],
      ["channels", ["/admin/channels"]],
      ["vendors", ["/vendors"]],
    ];
    for (const [module, prefixes] of OLD) for (const p of prefixes) expect(moduleForPath(`${p}/x`), p).toBe(module);
    // Gates the old table lacked, now that the table comes from the pills:
    expect(moduleForPath("/admin/files")).toBe("files");
    expect(moduleForPath("/admin/vendors")).toBe("vendors");
    // Still not module routes:
    expect(moduleForPath("/announcements/email/abc")).toBeNull();
    expect(moduleForPath("/admin/ledger")).toBeNull();
    expect(moduleRoutePrefixes().some((r) => r.prefix === "/")).toBe(false);
  });
});

describe("no grant without a gate", () => {
  it("never offers an area that cannot be granted", () => {
    for (const e of NAV_ENTRIES)
      for (const n of e.needs)
        if ("area" in n && n.area !== "any")
          for (const k of typeof n.area === "string" ? [n.area] : n.area) expect(MANAGER_GRANT_KEYS as readonly string[], e.id).toContain(k);
  });

  it("gives every grantable area an entry, or says why it waits", () => {
    // contact_platform is an action, not a destination.
    const WAITS = new Set(["contact_platform"]);
    const names = (a: string | readonly string[]) => (typeof a === "string" ? [a] : a);
    for (const k of MANAGER_GRANT_KEYS) {
      if (WAITS.has(k)) continue;
      expect(NAV_ENTRIES.some((e) => e.needs.some((n) => "area" in n && names(n.area).includes(k))), k).toBe(true);
    }
  });
});

/** The Community pages a person with no Community role of their own still reads (member twins of each tab). */
const COMMUNITY_READ = ["page-meetings", "page-decisions", "page-library", "page-board"];
const ids = (es: NavEntry[]) => es.map((e) => e.id);
const dock = (c: NavContext, managerHat = false, previewing = false) => {
  const view = previewing ? previewContext(c) : c;
  const anyArea = AREA_KEYS.some((k) => view.canWork(k));
  return ids(navEntriesFor(layoutFor({ admin: view.admin, anyArea, previewing }), view, { managerHat }));
};

describe("what each role's dock shows", () => {
  it("admin of a running community: the six hubs, Messages and Setup; the queue only with the manager hat", () => {
    expect(dock(PERSONAS.admin)).toEqual(["dashboard", "requests", "payments", "community", "inbox", "people", "board-hub", "settings"]);
    expect(dock(PERSONAS.admin, true)[0]).toBe("queue");
  });

  it("owner and tenant: the member pages", () => {
    const today = ["home", "my-requests", "projects", "pay", "finances", "financials", "page-meetings", "page-decisions", "page-library", "page-board", "spaces", "vendors", "inbox"];
    expect(dock(PERSONAS.owner)).toEqual(today);
    // A tenant pays only once billed (a fine, a fee): Payments joins then.
    // Finances is for owners (a tenant's route answers 403).
    expect(dock({ ...PERSONAS.tenant!, billed: true })).toEqual(today.filter((id) => id !== "finances"));
    expect(dock(PERSONAS.tenant)).toEqual(today.filter((id) => id !== "pay" && id !== "finances"));
  });

  it("a tenant's Payments: hidden while unknown or unbilled, never for an owner, and its route stays open", () => {
    for (const billed of [undefined, null, false]) expect(dock({ ...PERSONAS.tenant!, billed })).not.toContain("pay");
    expect(dock({ ...PERSONAS.owner!, billed: false })).toContain("pay");
    expect(routeAllowed("/payments", { ...PERSONAS.tenant!, billed: false })).toBe(true);
  });

  it("a right over the books opens Finances and Statements, for a person the money capability does not admit (walk finding 15)", () => {
    const seat = { orgFlag: (f: string) => f !== "owners_see_finances", actors: ["member"] as Actor[] };
    for (const rel of ["/finances", "/finances/statements", "/finances/year-end"]) {
      expect(routeAllowed(rel, ctx({ ...seat })), rel).toBe(false);
      expect(routeAllowed(rel, ctx({ ...seat, booksGrant: true })), rel).toBe(true);
    }
  });

  it("members and managers: one slot per destination", () => {
    const all = Object.values(PERSONAS);
    for (const p of all) {
      const es = navEntriesFor(layoutFor({ admin: p.admin, anyArea: AREA_KEYS.some((k) => p.canWork(k)), previewing: false }), p, {});
      const paths = es.map((e) => e.path);
      expect(new Set(paths).size, paths.join(" ")).toBe(paths.length);
    }
  });

  it("a board seat: Board is one page whose Who-handles-what tab is the register; Money's Approvals pill takes the approvals slot", () => {
    const d = dock(PERSONAS.treasurer);
    expect(d).toContain("page-board");
    expect(d).not.toContain("responsibilities-register");
    expect(d).not.toContain("responsibilities");
    expect(tabsOf("board", PERSONAS.treasurer!).map((t) => t.key)).toContain("handles");
    expect(d).toContain("payments");
    expect(d).not.toContain("money-approvals");
    expect(visiblePills("payments", PERSONAS.treasurer).map((p) => p.id)).toContain("money-approvals-admin");
  });

  it("board: every seat gets Money (oversight); residents and managers do not", () => {
    expect(dock(PERSONAS.treasurer)).toContain("payments");
    expect(dock(PERSONAS.president)).toContain("payments");
    expect(dock(PERSONAS.director)).toContain("payments");
    expect(dock(PERSONAS.owner)).not.toContain("payments");
    expect(dock(PERSONAS.fullService)).not.toContain("payments");
  });

  it("money approvals: every board seat after Money, admins as a Money pill; nobody else (docs/spec-money-approvals.md)", () => {
    for (const who of ["director", "treasurer", "president"] as const) {
      // The Money hub's Approvals pill is the board seat's way in (one slot per page).
      expect(dock(PERSONAS[who]), who).toContain("payments");
      expect(visiblePills("payments", PERSONAS[who]).map((p) => p.id), who).toContain("money-approvals-admin");
      expect(routeAllowed("/approvals", PERSONAS[who]), who).toBe(true);
    }
    for (const who of ["owner", "tenant", "fullService", "manager:projects"] as const) {
      expect(dock(PERSONAS[who]), who).not.toContain("money-approvals");
      expect(routeAllowed("/approvals", PERSONAS[who]), who).toBe(false);
    }
    expect(dock(PERSONAS.admin)).not.toContain("money-approvals");
    expect(visiblePills("payments", PERSONAS.admin).map((p) => p.id)).toContain("money-approvals-admin");
    expect(routeAllowed("/approvals", PERSONAS.admin)).toBe(true);
    expect(dock(PERSONAS.admin, true, true)).not.toContain("money-approvals");
  });

  it("the responsibilities register: admins and every board seat; a manager with the grant; no owner", () => {
    for (const who of ["director", "treasurer", "president"] as const) {
      expect(meets(navEntry("responsibilities-register")!, PERSONAS[who]!), who).toBe(true);
    }
    expect(visiblePills("board-hub", PERSONAS.admin).map((p) => p.id)).toContain("responsibilities-register");
    expect(dock(PERSONAS["manager:responsibilities"])).toEqual(["queue", ...COMMUNITY_READ, "tasks", "inbox"]);
    for (const who of ["owner", "tenant", "manager:inquiries", "manager:directory"] as const) {
      expect(meets(navEntry("responsibilities-register")!, PERSONAS[who]!), who).toBe(false);
      expect(meets(navEntry("responsibilities-mgr")!, PERSONAS[who]!), who).toBe(false);
    }
  });

  it("the Board Room: admins and every board seat, as /api/ai/director admits; no owner, tenant or manager", () => {
    for (const who of ["director", "treasurer", "president"] as const) {
      expect(meets(navEntry("boardroom")!, PERSONAS[who]!), who).toBe(true);
      expect(dock(PERSONAS[who]), who).not.toContain("boardroom");
      expect(routeAllowed("/admin/boardroom", PERSONAS[who]), who).toBe(true);
    }
    expect(visiblePills("board-hub", PERSONAS.admin).map((p) => p.id)).toContain("boardroom");
    for (const who of ["owner", "tenant", "manager:inquiries", "manager:directory", "manager:responsibilities"] as const) {
      expect(meets(navEntry("boardroom")!, PERSONAS[who]!), who).toBe(false);
      expect(routeAllowed("/admin/boardroom", PERSONAS[who]), who).toBe(false);
    }
  });

  it("spaces: every board seat gets the run page in the resident Spaces' slot (docs/spec-spaces.md, \"Who may do what\")", () => {
    for (const who of ["director", "treasurer", "president"] as const) {
      const d = dock(PERSONAS[who]);
      expect(d, who).toContain("spaces-board");
      expect(d, who).not.toContain("spaces");
      expect(d.find((id) => id.startsWith("spaces")), who).toBe("spaces-board");
      expect(routeAllowed("/manage/spaces", PERSONAS[who]), who).toBe(true);
      expect(routeAllowed("/manage/spaces/maps/x", PERSONAS[who]), who).toBe(true);
    }
    for (const who of ["owner", "tenant", "manager:inquiries"] as const) {
      expect(dock(PERSONAS[who]), who).not.toContain("spaces-board");
      expect(routeAllowed("/manage/spaces", PERSONAS[who]), who).toBe(false);
    }
    expect(dock(PERSONAS.owner)).toContain("spaces");
  });

  it("who handles what: every resident reads the published tab; a board seat's register is the same tab", () => {
    for (const who of ["owner", "tenant", "director", "treasurer", "president"] as const) {
      expect(tabsOf("board", PERSONAS[who]!).map((t) => t.key), who).toContain("handles");
    }
    // The module switch turns the tab off.
    const off = ctx({ isEnabled: (k) => k !== "responsibilities" });
    expect(tabsOf("board", off).map((t) => t.key)).not.toContain("handles");
    expect(moduleForPath("/responsibilities")).toBe("responsibilities");
    expect(moduleForPath("/admin/responsibilities/abc")).toBe("responsibilities");
  });

  it("the register is one door for the gate: the area and the capability both admit /admin/responsibilities", () => {
    const rel = "/admin/responsibilities";
    expect(entriesForPath(rel).map((e) => e.id).sort()).toEqual(["responsibilities-mgr", "responsibilities-register"]);
    expect(routeAllowed(rel, PERSONAS.treasurer!)).toBe(true);
    expect(routeAllowed(rel, PERSONAS["manager:responsibilities"]!)).toBe(true);
    expect(routeAllowed(rel, PERSONAS.owner!)).toBe(false);
    expect(routeAllowed(rel, PERSONAS["manager:inquiries"]!)).toBe(false);
    // The record page gates exactly as the index does.
    expect(routeAllowed(`${rel}/abc`, PERSONAS.treasurer!)).toBe(true);
    expect(routeAllowed(`${rel}/abc`, PERSONAS.owner!)).toBe(false);
  });

  it("manager: the queue and exactly the areas they can work", () => {
    expect(dock(PERSONAS["manager:inquiries"])).toEqual(["queue", "inquiries", ...COMMUNITY_READ, "tasks", "inbox"]);
    expect(dock(PERSONAS["manager:directory"])).toEqual(["queue", "approvals", ...COMMUNITY_READ, "directory", "tasks", "inbox"]);
    // The persona holds every grant key; the Full service preset does not carry `billing`.
    expect(dock(PERSONAS.fullService)).toEqual([
      "queue", "inquiries", "approvals", "projects-mgr", "page-meetings", "page-decisions", "page-email", "page-library", "page-board", "financial-reports-mgr", "past-years-mgr", "bookkeeping", "receivables", "quickbooks-mgr", "ways-to-pay-mgr", "transfers-mgr", "pages-mgr", "directory", "spaces-mgr", "security-mgr", "activity-mgr", "tasks", "inbox",
    ]);
  });

  it("an admin previewing sees the member dock, without Money", () => {
    expect(dock(PERSONAS.admin, true, true)).toEqual(dock(PERSONAS.owner));
  });

  it("follows the module toggles", () => {
    const off = (...m: string[]) => ctx({ admin: true, actors: ["admin"], isEnabled: (k) => !m.includes(k) });
    expect(dock(off("payments", "expenses", "financial_reports"))).not.toContain("payments");
    // Community holds meetings and documents too, so the three message modules alone do not hide it.
    expect(dock(off("email", "channels", "polls"))).toContain("community");
    expect(dock(off("email", "channels", "polls", "ideas", "pages", "meetings", "documents", "files", "moderation"))).not.toContain("community");
    // Board always has the Board Room and the ledger.
    expect(dock(off("board", "responsibilities", "rules", "governing"))).toContain("board-hub");
    expect(dock(ctx({ orgFlag: () => false }))).not.toContain("board");
  });

  it("opens a hub on its first visible pill", () => {
    const es = navEntriesFor("admin", ctx({ admin: true, actors: ["admin"], isEnabled: (k) => k !== "directory" }));
    expect(es.find((e) => e.id === "people")?.path).toBe("/admin/spaces");
    expect(es.find((e) => e.id === "settings")?.path).toBe("/admin/settings");
    expect(pillsOf("payments").map((p) => p.id)).toEqual(["payments-admin", "receivables-admin", "finances-admin", "budget-admin", "bank-admin", "past-years-admin", "quickbooks-admin", "ways-to-pay-admin", "transfers-admin", "expenses", "money-approvals-admin", "financial-reports-admin"]);
    expect(isHub("home")).toBe(false);
  });
});

describe("Finances for owners (docs/plan-finance-dashboard.md §4)", () => {
  it("hides when the community turns the switch off; the board's pill does not", () => {
    const off = ctx({ orgFlag: (f) => f !== "owners_see_finances" });
    expect(dock(off)).not.toContain("finances");
    expect(dock(ctx())).toContain("finances");
    const admin = ctx({ admin: true, actors: ["admin"], orgFlag: (f) => f !== "owners_see_finances" });
    expect(visiblePills("payments", admin).map((p) => p.id)).toContain("finances-admin");
  });

  it("a board seat sees the row whether or not they own a home, and with the owners' switch off; a tenant never", () => {
    const off = (over: Partial<NavContext>) => ctx({ orgFlag: (f) => f !== "owners_see_finances", ...over });
    expect(dock(off({ residency: "none", actors: ["member", "board_treasurer"] }))).toContain("finances");
    expect(dock(off({ residency: "owner", actors: ["member", "board_treasurer"] }))).toContain("finances");
    expect(dock(ctx({ residency: "tenant" }))).not.toContain("finances");
  });

  it("the owner's PDFs row reads Posted reports", () => {
    expect(NAV_ENTRIES.find((e) => e.id === "financials")?.label).toBe("Posted reports");
  });
});

describe("finance levels in the nav (docs/spec-finance-levels.md §6)", () => {
  // The level's ceiling and the toggles, as useModules' isEnabled reads them.
  const atLevel = (level: "records" | "collect" | "track", base: Partial<NavContext> = {}) =>
    ctx({ admin: true, actors: ["admin"], isEnabled: (k) => featureOn({ finance_level: level }, k), ...base });

  it("Records: the Money hub keeps Finances and Budget (months the board types) and Reports, and opens on Finances", () => {
    const c = atLevel("records");
    expect(dock(c)).toContain("payments");
    expect(visiblePills("payments", c).map((p) => p.id)).toEqual(["finances-admin", "budget-admin", "financial-reports-admin"]);
    expect(navEntriesFor("admin", c).find((e) => e.id === "payments")?.path).toBe("/finances");
  });

  it("Records with reports stored off still has Money in the dock (1033 Lenox, 2026-12-18)", () => {
    const stored = { finance_level: "records", financial_reports: false, payments: true, expenses: true };
    const c = ctx({ admin: true, actors: ["admin"], isEnabled: (k) => featureOn(stored, k) });
    expect(dock(c)).toContain("payments");
    expect(appPagesFor("admin", c).map((a) => a.app.id)).toContain("money");
    expect(visiblePills("payments", c).map((p) => p.id)).toEqual(["finances-admin", "budget-admin", "financial-reports-admin"]);
  });

  it("Collect and Track keep every Money pill; Funds and Bank are Track pills", () => {
    const money = ["payments-admin", "receivables-admin", "finances-admin", "budget-admin", "past-years-admin", "ways-to-pay-admin", "expenses", "money-approvals-admin", "financial-reports-admin"];
    expect(visiblePills("payments", atLevel("collect")).map((p) => p.id)).toEqual(money);
    expect(visiblePills("payments", atLevel("track")).map((p) => p.id)).toEqual(["payments-admin", "receivables-admin", "finances-admin", "budget-admin", "bank-admin", "past-years-admin", "quickbooks-admin", "ways-to-pay-admin", "transfers-admin", ...money.slice(6)]);
    expect(visiblePills("settings", atLevel("track")).map((p) => p.id)).toContain("bank");
    expect(visiblePills("settings", atLevel("collect")).map((p) => p.id)).not.toContain("bank");
    expect(moduleForPath("/admin/bank")).toBe("bank_feed");
    expect(moduleForPath("/admin/settings/bank")).toBe("bank_feed");
    // QuickBooks (docs/spec-quickbooks.md §6): a Track setup pill and a billing manager's door.
    expect(visiblePills("settings", atLevel("track")).map((p) => p.id)).toContain("quickbooks");
    expect(visiblePills("settings", atLevel("collect")).map((p) => p.id)).not.toContain("quickbooks");
    expect(moduleForPath("/admin/settings/quickbooks")).toBe("quickbooks");
    expect(moduleForPath("/manage/quickbooks")).toBe("quickbooks");
    // A board seat's door (§3: status read with money:read): the Money hub's QuickBooks pill, Track only.
    expect(moduleForPath("/admin/quickbooks")).toBe("quickbooks");
    expect(visiblePills("payments", atLevel("collect")).map((p) => p.id)).not.toContain("quickbooks-admin");
    const board = ctx({ actors: ["member", "board_member"], isEnabled: (k) => featureOn({ finance_level: "track" }, k) });
    expect(visiblePills("payments", board).map((p) => p.id)).toContain("quickbooks-admin");
    const pill = (level: "records" | "collect" | "track") => visiblePills("settings", atLevel(level)).map((p) => p.id);
    expect(pill("track")).toContain("funds");
    expect(pill("collect")).not.toContain("funds");
    expect(pill("records")).not.toContain("funds");
    expect(pill("collect")).toContain("payment-setup");
    expect(pill("records")).not.toContain("payment-setup");
    // A tab's module never gates the page it is a tab of.
    expect(moduleForPath("/admin/settings/organization")).toBeNull();
  });

  it("owners: Financials beside Payments; Records drops Payments and keeps Financials", () => {
    expect(dock(ctx({ isEnabled: (k) => featureOn({ finance_level: "records" }, k) }))).toEqual(expect.arrayContaining(["financials"]));
    expect(dock(ctx({ isEnabled: (k) => featureOn({ finance_level: "records" }, k) }))).not.toContain("pay");
    expect(dock(ctx({ isEnabled: (k) => featureOn({ finance_level: "collect" }, k) }))).toEqual(expect.arrayContaining(["pay", "finances", "financials"]));
  });

  it("the reports page opens for a board seat and a manager with Documents, and /financials for everyone", () => {
    expect(routeAllowed("/admin/financial-reports", PERSONAS.treasurer!)).toBe(true);
    expect(routeAllowed("/admin/financial-reports", PERSONAS["manager:documents"]!)).toBe(true);
    expect(routeAllowed("/admin/financial-reports", PERSONAS["manager:projects"]!)).toBe(false);
    expect(routeAllowed("/admin/financial-reports", PERSONAS.owner!)).toBe(false);
    expect(routeAllowed("/financials", PERSONAS.owner!)).toBe(true);
    expect(moduleForPath("/financials")).toBe("financial_reports");
    expect(moduleForPath("/admin/financial-reports")).toBe("financial_reports");
  });

  it("Receivables: a Money pill for board and admin, a manager's slot only with the billing grant, Collect and up", () => {
    expect(dock(PERSONAS["manager:billing"])).toEqual(["queue", ...COMMUNITY_READ, "receivables", "quickbooks-mgr", "ways-to-pay-mgr", "transfers-mgr", "tasks", "inbox"]);
    expect(dock(PERSONAS["manager:documents"])).not.toContain("receivables");
    for (const who of ["admin", "treasurer", "director"] as const) {
      expect(routeAllowed("/admin/receivables", PERSONAS[who]!), who).toBe(true);
    }
    expect(routeAllowed("/admin/receivables", PERSONAS.owner!)).toBe(false);
    expect(routeAllowed("/manage/receivables", PERSONAS["manager:billing"]!)).toBe(true);
    expect(routeAllowed("/manage/receivables", PERSONAS["manager:inquiries"]!)).toBe(false);
    expect(moduleForPath("/admin/receivables")).toBe("receivables");
    const at = (level: "records" | "collect" | "track") => ctx({ admin: true, actors: ["admin"], isEnabled: (k) => featureOn({ finance_level: level }, k) });
    expect(visiblePills("payments", at("records")).map((p) => p.id)).not.toContain("receivables-admin");
    expect(visiblePills("payments", at("collect")).map((p) => p.id)).toContain("receivables-admin");
  });

  it("a Documents manager gets the Reports entry", () => {
    expect(dock(PERSONAS["manager:documents"])).toContain("financial-reports-mgr");
    expect(dock(PERSONAS["manager:inquiries"])).not.toContain("financial-reports-mgr");
  });
});

describe("homePathFor", () => {
  it("sends a manager who can work something to the queue", () => {
    expect(homePathFor({ managerHat: true, anyArea: true })).toBe("/manage");
    expect(homePathFor({ managerHat: true, anyArea: false })).toBe("/");
    expect(homePathFor({ managerHat: false, anyArea: true })).toBe("/");
  });
});

describe("helpers and committees (docs/spec-delegation.md)", () => {
  // A helper's areas come from `helps`; they are never in the manager's dock.
  const helperDock = (c: NavContext, helps: AreaKey[]) => {
    const anyArea = AREA_KEYS.some((k) => c.canWork(k));
    const helperOnly = anyArea && AREA_KEYS.every((k) => !c.canWork(k) || helps.includes(k));
    return ids(navEntriesFor(layoutFor({ admin: c.admin, anyArea, helperOnly, previewing: false }), c, {}));
  };
  const owner = ["home", "my-requests", "projects", "pay", "finances", "financials", "page-meetings", "page-decisions", "page-library", "page-board", "spaces", "vendors", "inbox"];
  /** The owner's entries with `added` ones, as a set: appPagesFor places them. */
  const withAdded = (...added: string[]) => [...owner, ...added];

  it("a helper keeps the member layout, never the manager's", () => {
    expect(layoutFor({ admin: false, anyArea: true, helperOnly: true, previewing: false })).toBe("member");
    expect(layoutFor({ admin: false, anyArea: true, helperOnly: false, previewing: false })).toBe("manager");
    expect(layoutFor({ admin: false, anyArea: true, previewing: false })).toBe("manager");
  });

  it("projects: the managing entry takes the resident one's place, once", () => {
    const d = helperDock(ctx({ areas: ["projects"] }), ["projects"]);
    // The managing entry stands where the resident one was.
    expect(d.sort()).toEqual(withAdded("projects-mgr", "tasks").filter((id) => id !== "projects").sort());
    expect(d.filter((id) => id.startsWith("projects"))).toHaveLength(1);
  });

  it("the register: the editing entry is added; a board seat who helps gets one slot, not two", () => {
    // Board is one page for everyone; the helper's run controls are on its tab, not another slot.
    expect(helperDock(ctx({ areas: ["responsibilities"] }), ["responsibilities"]).sort()).toEqual(withAdded("tasks").sort());
    const seat = helperDock(ctx({ areas: ["responsibilities"], actors: ["member", "board_treasurer"] }), ["responsibilities"]);
    expect(seat.filter((id) => id === "page-board" || id === "responsibilities-register" || id === "responsibilities-mgr")).toEqual(["page-board"]);
  });

  it("inquiries or violations: the queue's page is added, once", () => {
    expect(helperDock(ctx({ areas: ["inquiries"] }), ["inquiries"]).sort()).toEqual(withAdded("inquiries", "tasks").sort());
    expect(helperDock(ctx({ areas: ["violations"] }), ["violations"]).sort()).toEqual(withAdded("inquiries", "tasks").sort());
    expect(helperDock(ctx({ areas: ["inquiries", "violations"] }), ["inquiries", "violations"]).sort()).toEqual(withAdded("inquiries", "tasks").sort());
  });

  it("meetings: the managing page takes the resident one's place, once", () => {
    const d = helperDock(ctx({ areas: ["meetings"] }), ["meetings"]);
    expect(d.sort()).toEqual(withAdded("tasks").sort());
  });

  it("communications: the email pages are added", () => {
    expect(helperDock(ctx({ areas: ["communications"] }), ["communications"]).sort()).toEqual(withAdded("tasks", "page-email").sort());
  });

  it("directory: the directory and its change approvals are added", () => {
    expect(helperDock(ctx({ areas: ["directory"] }), ["directory"]).sort()).toEqual(withAdded("approvals", "tasks", "directory").sort());
  });

  it("spaces: the run page takes the resident Spaces' place, once", () => {
    const d = helperDock(ctx({ areas: ["spaces"] }), ["spaces"]);
    expect(d.sort()).toEqual(withAdded("tasks").map((id) => (id === "spaces" ? "spaces-mgr" : id)).sort());
    // A board seat who also helps with spaces: one Spaces slot, the helper's (the same page).
    const seat = helperDock(ctx({ areas: ["spaces"], actors: ["member", "board_member"] }), ["spaces"]);
    expect(seat.filter((id) => id.startsWith("spaces"))).toEqual(["spaces-mgr"]);
    // No home, no resident Spaces: a helper with no unit still gets the run page.
    expect(helperDock(ctx({ areas: ["spaces"], residency: "none" }), ["spaces"])).toContain("spaces-mgr");
  });

  it("security: Building access joins Homes; a board seat alone never gets it (docs/spec-connections.md, Decided 3)", () => {
    expect(helperDock(ctx({ areas: ["security"] }), ["security"]).sort()).toEqual(withAdded("tasks", "security").sort());
    expect(helperDock(ctx({ actors: ["member", "board_president"] }), [])).not.toContain("security");
    expect(dock(PERSONAS.owner)).not.toContain("security");
    // The module off hides it, area or not.
    expect(helperDock(ctx({ areas: ["security"], isEnabled: (m: string) => m !== "security" }), ["security"])).not.toContain("security");
    // A manager granted it alone: the queue, Tasks and the page in the manager's layout.
    expect(dock(PERSONAS["manager:security"])).toEqual(["queue", ...COMMUNITY_READ, "security-mgr", "tasks", "inbox"]);
  });

  it("documents and feedback add only Tasks: those pages are already in the dock", () => {
    expect(helperDock(ctx({ areas: ["documents", "feedback"] }), ["documents", "feedback"]).sort()).toEqual(withAdded("tasks").sort());
  });

  it("a plain owner, a tenant and an admin previewing are unchanged", () => {
    expect(helperDock(ctx(), [])).toEqual(owner);
    expect(helperDock(ctx({ residency: "tenant", billed: true }), [])).toEqual(owner.filter((id) => id !== "finances"));
    expect(dock(PERSONAS.admin, false, true)).not.toContain("projects-mgr");
  });

  it("a manager's dock is unchanged but for Tasks", () => {
    expect(dock(PERSONAS["manager:projects"])).toEqual(["queue", "projects-mgr", ...COMMUNITY_READ, "tasks", "inbox"]);
    expect(dock(PERSONAS.fullService)).not.toContain("projects");
  });
});

describe("Messages, its own app: the inbox for every role (plan-inbox-and-presence §2.3)", () => {
  const apps = (layout: "admin" | "member" | "manager", c: NavContext) => appPagesFor(layout, c).map((a) => a.app.id);

  it("shows for everyone: threads on records are everyone's, channels on or off", () => {
    expect(apps("admin", PERSONAS.admin!)).toContain("messages");
    expect(apps("member", PERSONAS.owner!)).toContain("messages");
    expect(apps("member", { ...PERSONAS.owner!, chat: null })).toContain("messages");
    expect(apps("manager", PERSONAS["manager:inquiries"]!)).toContain("messages");
    expect(apps("admin", { ...PERSONAS.admin!, isEnabled: (m) => m !== "channels" })).toContain("messages");
  });

  it("sits after Community, and Messages' one page is the inbox", () => {
    const list = apps("member", PERSONAS.owner!);
    expect(list.indexOf("messages")).toBe(list.indexOf("community") + 1);
    const messages = appPagesFor("member", PERSONAS.owner!).find((a) => a.app.id === "messages")!;
    expect([...messages.ungrouped, ...messages.groups.flatMap((g) => g.entries)].map((e) => e.id)).toEqual(["inbox"]);
    const community = appPagesFor("admin", PERSONAS.admin!).find((a) => a.app.id === "community")!;
    expect([...community.ungrouped, ...community.groups.flatMap((g) => g.entries)].map((e) => e.id)).not.toContain("inbox");
  });

  it("the board room and direct messages keep their gate; the inbox has none", () => {
    expect(routeAllowed("/inbox", PERSONAS.owner!)).toBe(true);
    expect(routeAllowed("/admin/channels/board", PERSONAS.owner!)).toBe(false);
    expect(routeAllowed("/admin/channels/board", { ...PERSONAS.owner!, chat: true })).toBe(true);
    expect(moduleForPath("/inbox")).toBeNull();
  });
});

describe("the community's pages in the member nav (docs/spec-pages.md, \"Nav\"; Decided 5)", () => {
  const memberDock = (c: NavContext) => navEntriesFor("member", c).map((e) => e.id);
  const pinned = pinnedPageEntries([
    { slug: "garage", title: "Garage renovation", nav_icon: "hammer", nav_slot: "pinned", sort: 2, intro: null },
    { slug: "rules-faq", title: "Rules FAQ", nav_icon: null, nav_slot: "pinned", sort: 1, intro: "The short version." },
  ]);

  it("the Pages entry shows only once the list holds a page for this person, with Community's entries", () => {
    expect(memberDock(ctx())).not.toContain("pages");
    expect(memberDock(ctx({ pagesListed: null }))).not.toContain("pages");
    expect(memberDock(ctx({ pagesListed: false }))).not.toContain("pages");
    const community = appPagesFor("member", ctx({ pagesListed: true })).find((a) => a.app.id === "community")!;
    expect(community.groups).toEqual([]);
    expect(community.ungrouped.map((e) => e.id)).toContain("pages");
  });

  it("pinned pages follow the registry's own entries, in sort order", () => {
    const dock = memberDock(ctx({ pagesListed: true, pinnedPages: pinned }));
    expect(dock.slice(-2)).toEqual(["page:rules-faq", "page:garage"]);
    const entry = navEntriesFor("member", ctx({ pagesListed: true, pinnedPages: pinned })).find((e) => e.id === "page:garage");
    expect(entry).toMatchObject({ label: "Garage renovation", icon: "hammer", path: "/p/garage" });
  });

  it("the module off hides the list and every pinned page", () => {
    const off = ctx({ pagesListed: true, pinnedPages: pinned, isEnabled: (m) => m !== "pages" });
    expect(memberDock(off).filter((id) => id === "pages" || id.startsWith("page:"))).toEqual([]);
  });

  it("pinned pages are the member layout's: an admin's hubs and a manager's dock are unchanged", () => {
    const admin = ctx({ admin: true, actors: ["admin"], pinnedPages: pinned, pagesListed: true });
    expect(navEntriesFor("admin", admin).some((e) => e.id.startsWith("page:"))).toBe(false);
    const manager = ctx({ residency: "none", actors: ["property_manager"], areas: ["pages"], pinnedPages: pinned, pagesListed: true });
    expect(navEntriesFor("manager", manager).some((e) => e.id === "pages" || e.id.startsWith("page:"))).toBe(false);
  });

  it("/p/<page> and /pages open on the module alone, for everyone; /payments and /polls are not /p", () => {
    for (const c of Object.values(PERSONAS)) {
      expect(routeAllowed("/p/garage", c)).toBe(true);
      expect(routeAllowed("/pages", c)).toBe(true);
    }
    expect(moduleForPath("/p/garage")).toBe("pages");
    expect(moduleForPath("/pages")).toBe("pages");
    expect(moduleForPath("/payments")).not.toBe("pages");
    expect(moduleForPath("/polls")).not.toBe("pages");
    expect(entriesForPath("/projects").map((e) => e.id)).not.toContain("pages");
  });
});

describe("the building feed is its own page", () => {
  it("the Building pill points at /feed, gated by the feed module", () => {
    const e = NAV_ENTRIES.find((x) => x.id === "building")!;
    expect(e.path).toBe("/feed");
    expect(e.needs.some((n) => "module" in n && n.module === "feed")).toBe(true);
  });
});

describe("Phone line is for admins (docs/spec-phone-line.md §14.1)", () => {
  const entry = NAV_ENTRIES.find((e) => e.id === "phone")!;

  it("is a Setup entry at /admin/phone, after Connections, needing an admin and nothing else", () => {
    expect(entry).toMatchObject({ app: "setup", group: "features", label: "Phone line", icon: "phone", path: "/admin/phone", description: "Your community's number, its menu and voicemails." });
    expect(entry.needs).toEqual([{ admin: true }]);
    const order = LAYOUT_PAGES.setup as readonly string[];
    expect(order.indexOf("phone")).toBe(order.indexOf("connections") + 1);
  });

  it("nobody who is not an admin gets the page or the entry, whatever else they are", () => {
    for (const [who, c] of Object.entries(PERSONAS)) {
      const admin = c.admin === true;
      expect(routeAllowed("/admin/phone", c), who).toBe(admin);
      for (const layout of ["admin", "setup", "member", "manager"] as const) {
        const ids = navEntriesFor(layout, c, { managerHat: false }).map((e) => e.id);
        if (!admin) expect(ids, `${who} in ${layout}`).not.toContain("phone");
      }
    }
  });

  it("the voicemail page is no nav entry, and any signed-in person may open it", () => {
    expect(NAV_ENTRIES.some((e) => e.path === "/voicemail")).toBe(false);
    for (const [who, c] of Object.entries(PERSONAS)) expect(routeAllowed("/voicemail", c), who).toBe(true);
  });
});
