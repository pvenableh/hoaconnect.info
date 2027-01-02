/**
 * GET /api/hoa/find and /api/hoa/by-slug answer anyone who knows a slug. They
 * read `hoa_organizations` with "*" (and settings.*, hero.*, …) and returned all
 * of it: Stripe customer / subscription / Connect ids, the billing account, the
 * library root folder, payment instructions, inquiry routing, user_created, and
 * every block_settings column — the email sender, its domain and DNS, reminders.
 *
 * Now both read one explicit public field list (core/server/utils/public-org.ts),
 * the inquiry recipient inside settings.landing is taken out of the answer, and
 * only a signed-in admin of the community gets what the site builder edits (the
 * library folder and the stored landing).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";
import { adminFrom } from "#core/server/utils/access-snapshot";
import { announcementStatsFrom, fieldPaths, unitStatsFrom, PUBLIC_ORG_FIELDS } from "#core/server/utils/public-org";

const h = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  session: null as any,
  adminOf: [] as string[],
  adminChecks: [] as string[],
  headers: {} as Record<string, string>,
  ops: [] as Array<{ op: string; collection: string; id?: string; query?: any }>,
  batches: 0,
  pages: [] as Array<Record<string, unknown>>,
  modules: undefined as Record<string, unknown> | undefined,
}));

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const find = (await import("#core/server/api/hoa/find.get")).default as (e: H3Event) => Promise<any>;
const bySlug = (await import("#core/server/api/hoa/by-slug.get")).default as (e: H3Event) => Promise<any>;

const storedLanding = () => ({
  mode: "dark",
  places: { neighborhood: "Lenox Hill" },
  inquiry: { enabled: true, recipient_type: "email", email: "board@lenox.example", user: "u-dana" },
});

// What Directus hands back. The stub ignores `fields`, so anything the route
// returns beyond the row is the route's own doing.
const orgRow = () => ({
  id: "org-lenox",
  slug: "lenox",
  name: "1033 Lenox",
  settings: { id: "set-1", theme: "classic", landing: storedLanding() },
});

// The fields a query asks for, as dotted paths ("settings.logo.id").
function paths(fields: unknown[], prefix = ""): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (typeof f === "string") out.push(prefix + f);
    else if (f && typeof f === "object")
      for (const [k, v] of Object.entries(f)) out.push(...paths(v as unknown[], `${prefix}${k}.`));
  }
  return out;
}

const SENSITIVE = [
  "stripe_customer_id",
  "stripe_subscription_id",
  "stripe_connect_account_id",
  "billing_account",
  "folder",
  "user_created",
  "user_updated",
  "payment_instructions",
  "inquiry_routing",
  "subscription",
  "subscription_plan",
  "invitations",
  "default_monthly_dues",
  "late_fee_amount",
  "opening_balance",
  "ai_autonomy_tier",
  "active_addons",
  "trial_ends_at",
  "grace_ends_at",
  "settings.from_email",
  "settings.from_name",
  "settings.email_domain",
  "settings.email_domain_id",
  "settings.email_domain_dns",
  "settings.email_domain_verified",
  "settings.reminders",
  "settings.user_created",
];

// What the public pages read (traced in public-org.ts). Dropping one of these
// breaks the landing, the nav, branding or module gates.
const NEEDED = [
  "id",
  "slug",
  "name",
  "type",
  "modules",
  "show_board",
  "maintenance_mode",
  "external_url",
  "is_free_account",
  "subscription_status",
  "member_count",
  "phone",
  "email",
  "street_address",
  "city",
  "logo.id",
  "amenities.title",
  "hero.title",
  "hero.background_image.id",
  "hero.foreground_image.id",
  "settings.id",
  "settings.landing",
  "settings.theme",
  "settings.description",
  "settings.colors",
  "settings.logo.id",
  "settings.icon.id",
  "settings.header_image.id",
];

const orgReads = () => h.ops.filter((o) => o.collection === "hoa_organizations");

const HOA_ADMIN = "role-hoa-admin";

/**
 * /api/hoa/find reads through readItemsBatch: each spec is logged as a read
 * (dotted `fields`) and answered from the fixtures. The caller's membership in
 * the community (filtered by its slug) carries the HOA Admin role when
 * `h.adminOf` names the community.
 */
async function batch(specs: Record<string, any>): Promise<Record<string, any[]>> {
  h.batches++;
  const out: Record<string, any[]> = {};
  for (const [key, spec] of Object.entries(specs)) {
    h.ops.push({ op: "batch", collection: spec.collection, query: spec });
    if (spec.collection === "hoa_organizations") {
      out[key] = spec.fields.includes("folder")
        ? [{ folder: "folder-lenox", settings: { landing: storedLanding() } }]
        : [{ ...orgRow(), ...(h.modules ? { modules: h.modules } : {}) }];
    } else if (spec.collection === "hoa_members") {
      out[key] = [{ id: "m-1", status: "active", role: h.adminOf.includes("org-lenox") ? HOA_ADMIN : "role-member" }];
    } else if (spec.collection === "hoa_pages") {
      // The rows the filter would return: the stub trusts the route's filter (asserted below).
      out[key] = h.pages;
    } else out[key] = [];
  }
  return out;
}

beforeEach(() => {
  h.batches = 0;
  h.pages = [];
  h.modules = undefined;
  vi.stubGlobal("readItemsBatch", batch);
  vi.stubGlobal("readItemsBatchRest", batch);
  vi.stubGlobal("adminFrom", adminFrom);
  vi.stubGlobal("accessRoles", () => ({ hoaAdmin: HOA_ADMIN }));
  vi.stubGlobal("isAppAdminSession", (session: any) => session?.user?.role === "role-app-admin");
  h.query = { slug: "lenox" };
  h.session = null;
  h.adminOf = [];
  h.adminChecks = [];
  h.headers = {};
  h.ops = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("getQuery", () => h.query);
  vi.stubGlobal("setResponseHeader", (_e: unknown, name: string, value: string) => {
    h.headers[name.toLowerCase()] = value;
  });
  vi.stubGlobal("getUserSession", async () => h.session ?? {});
  vi.stubGlobal("checkAdminAccess", async (_e: unknown, orgId: string) => {
    h.adminChecks.push(orgId);
    const isAdmin = !!h.session?.user?.id && h.adminOf.includes(orgId);
    return { isAdmin, isAppAdmin: false, isHoaAdmin: isAdmin };
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      h.ops.push(op);
      if (op.collection !== "hoa_organizations") return [];
      if (op.op === "readItem") return { folder: "folder-lenox", settings: { landing: storedLanding() } };
      return [orgRow()];
    },
  }));
});

describe.each([
  ["find", () => find],
  ["by-slug", () => bySlug],
])("GET /api/hoa/%s for a visitor", (_label, handler) => {
  it("asks for an explicit field list — no '*' anywhere", async () => {
    await handler()({} as H3Event);
    const [read] = orgReads();
    expect(read).toBeDefined();
    const asked = paths(read!.query.fields);
    expect(asked.filter((p) => p === "*" || p.endsWith(".*"))).toEqual([]);
  });

  it("never asks for billing, payment, routing, folder or email-sender fields", async () => {
    await handler()({} as H3Event);
    const asked = paths(orgReads()[0]!.query.fields);
    for (const field of SENSITIVE) {
      expect(asked.filter((p) => p === field || p.startsWith(`${field}.`))).toEqual([]);
    }
  });

  it("still asks for everything the public pages read", async () => {
    await handler()({} as H3Event);
    const asked = paths(orgReads()[0]!.query.fields);
    for (const field of NEEDED) expect(asked).toContain(field);
  });

  it("answers without the inquiry recipient, keeping the rest of the landing", async () => {
    const org = await handler()({} as H3Event);
    expect(org.settings.landing).toEqual({
      mode: "dark",
      places: { neighborhood: "Lenox Hill" },
      inquiry: { enabled: true },
    });
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("admin_view");
    expect(JSON.stringify(org)).not.toContain("board@lenox.example");
    expect(JSON.stringify(org)).not.toContain("u-dana");
  });
});

const membershipReads = () => h.ops.filter((o) => o.collection === "hoa_members");
const extrasReads = () => orgReads().filter((o) => paths(o.query.fields).includes("folder"));

describe("GET /api/hoa/find — what the site builder needs", () => {
  it("a visitor gets the public shape from one request, and no admin lookup runs", async () => {
    const org = await find({} as H3Event);
    expect(h.batches).toBe(1);
    expect(orgReads()).toHaveLength(1);
    expect(membershipReads()).toEqual([]);
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("launched_at");
    expect(org).not.toHaveProperty("admin_view");
    expect(h.headers["cache-control"]).toBeUndefined();
  });

  it("a signed-in member who is not an admin gets the public shape", async () => {
    h.session = { user: { id: "u-member" } };
    const org = await find({} as H3Event);
    expect(h.batches).toBe(1);
    // Their membership in THIS community, found by its slug.
    const [mine] = membershipReads();
    expect(mine!.query.filter.user).toEqual({ _eq: "u-member" });
    expect(JSON.stringify(mine!.query.filter.organization)).toContain('"slug":{"_eq":"lenox"}');
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("admin_view");
    expect(org.settings.landing.inquiry).toEqual({ enabled: true });
    expect(JSON.stringify(org)).not.toContain("board@lenox.example");
    expect(h.headers["cache-control"]).toBeUndefined();
  });

  it("an admin of another community gets the public shape", async () => {
    h.session = { user: { id: "u-oscar" } };
    h.adminOf = ["org-other"];
    const org = await find({} as H3Event);
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("admin_view");
    expect(org.settings.landing.inquiry).toEqual({ enabled: true });
  });

  it("this community's admin also gets the library folder and the stored landing, uncached", async () => {
    h.session = { user: { id: "u-oscar" } };
    h.adminOf = ["org-lenox"];
    const org = await find({} as H3Event);

    expect(h.batches).toBe(1);
    const [publicRead] = orgReads().filter((o) => !extrasReads().includes(o));
    const [adminRead] = extrasReads();
    expect(paths(publicRead!.query.fields)).not.toContain("folder");
    expect(paths(adminRead!.query.fields).sort()).toEqual(["folder", "launched_at", "settings.date_updated", "settings.landing"]);
    expect(adminRead!.query.filter).toEqual(publicRead!.query.filter);

    expect(org.folder).toBe("folder-lenox");
    // Setting up or running picks the admin's nav (useNavContext); no stamp yet here.
    expect(org.launched_at).toBeNull();
    // The site builder saves only an answer marked as the admin view.
    expect(org.admin_view).toBe(true);
    expect(org.settings.landing.inquiry).toEqual(storedLanding().inquiry);
    // The rest of the public answer is untouched.
    expect(org.settings.id).toBe("set-1");
    expect(org.settings.theme).toBe("classic");
    expect(h.headers["cache-control"]).toBe("private, no-store");
  });

  it("an App Administrator gets the admin view without a membership read", async () => {
    h.session = { user: { id: "u-ops", role: "role-app-admin" } };
    const org = await find({} as H3Event);
    expect(membershipReads()).toEqual([]);
    expect(org.admin_view).toBe(true);
    expect(org.folder).toBe("folder-lenox");
  });

  it("a failing session lookup leaves the route public, not broken", async () => {
    vi.stubGlobal("getUserSession", async () => {
      throw new Error("bad cookie");
    });
    const org = await find({} as H3Event);
    expect(org.name).toBe("1033 Lenox");
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("admin_view");
  });

  it("when the batch fails, a failing extra read costs only its own section", async () => {
    vi.stubGlobal("readItemsBatch", async () => {
      throw new Error("boom");
    });
    vi.stubGlobal("readItemsBatchRest", async (specs: Record<string, any>) => {
      const [spec] = Object.values(specs);
      if (spec.collection === "hoa_units") throw new Error("units down");
      return batch(specs);
    });
    const org = await find({} as H3Event);
    expect(org.name).toBe("1033 Lenox");
    expect(org.unit_stats).toBeNull();
    expect(org.property_manager).toBeNull();
    expect(org.announcement_stats).toBeNull();
  });

  it("is a 404 when no active community has the slug", async () => {
    vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
      Object.fromEntries(Object.keys(specs).map((k) => [k, []]))
    );
    await expect(find({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("GET /api/hoa/find — the site menu's pages (docs/spec-pages.md, \"Nav\" › public_menu)", () => {
  const menuRead = () => h.ops.find((o) => o.collection === "hoa_pages");

  it("reads only published public pages on the menu, of this community, in the same batch", async () => {
    await find({} as H3Event);
    expect(h.batches).toBe(1);
    const read = menuRead()!;
    expect(read.query.filter._and).toEqual([
      { organization: { _and: [{ slug: { _eq: "lenox" } }, { status: { _in: ["active", "published"] } }] } },
      { status: { _eq: "published" } },
      { visibility: { _eq: "public" } },
      { nav_slot: { _eq: "public_menu" } },
    ]);
    // The allow list: no body, id, author, visibility or status.
    expect([...read.query.fields].sort()).toEqual(["nav_icon", "slug", "sort", "title"]);
  });

  it("answers slug, title and icon only, in sort order", async () => {
    h.pages = [
      { slug: "history", title: "Our history", nav_icon: null, sort: 2 },
      { slug: "about", title: "About the building", nav_icon: "building-2", sort: 1 },
      { slug: "Bad Slug", title: "Not a slug", nav_icon: null, sort: 0 },
    ];
    const org = await find({} as H3Event);
    expect(org.page_menu).toEqual([
      { slug: "about", title: "About the building", icon: "building-2" },
      { slug: "history", title: "Our history", icon: null },
    ]);
  });

  it("is empty with no menu pages, and while the pages module is off", async () => {
    expect((await find({} as H3Event)).page_menu).toEqual([]);
    h.pages = [{ slug: "about", title: "About", nav_icon: null, sort: 1 }];
    h.modules = { pages: false };
    expect((await find({} as H3Event)).page_menu).toEqual([]);
  });

  it("a failing menu read costs only the menu", async () => {
    vi.stubGlobal("readItemsBatch", async () => {
      throw new Error("boom");
    });
    vi.stubGlobal("readItemsBatchRest", async (specs: Record<string, any>) => {
      const [spec] = Object.values(specs);
      if (spec.collection === "hoa_pages") throw new Error("pages down");
      return batch(specs);
    });
    const org = await find({} as H3Event);
    expect(org.name).toBe("1033 Lenox");
    expect(org.page_menu).toEqual([]);
  });
});

describe("public-org helpers", () => {
  it("fieldPaths writes SDK fields as REST's dotted paths, in order", () => {
    expect(fieldPaths(["id", { hero: ["id", { background_image: ["id"] }] }, "name"])).toEqual([
      "id",
      "hero.id",
      "hero.background_image.id",
      "name",
    ]);
    expect(fieldPaths(PUBLIC_ORG_FIELDS as unknown[])).toEqual(paths(PUBLIC_ORG_FIELDS as unknown[]));
  });

  it("unitStatsFrom totals the occupancy groups", () => {
    expect(unitStatsFrom([])).toBeNull();
    expect(
      unitStatsFrom([
        { occupancy: "owner", count: "18" },
        { occupancy: "tenant", count: "7" },
        { occupancy: null, count: "3" },
      ])
    ).toEqual({ total: 28, owner_occupied: 18, ownership_pct: 64 });
    expect(unitStatsFrom([{ occupancy: null, count: "4" }])).toEqual({ total: 4, owner_occupied: 0, ownership_pct: null });
  });

  it("announcementStatsFrom gives a count and a cadence, skipping unreadable dates", () => {
    expect(announcementStatsFrom([])).toBeNull();
    expect(
      announcementStatsFrom([
        { sent_at: "2026-01-15T12:00:00.000Z" },
        { sent_at: "not a date" },
        { sent_at: "2026-01-20T12:00:00.000Z" },
        { sent_at: "2026-03-10T12:00:00.000Z" },
      ])
    ).toEqual({ total: 3, since: "2026-01-15T12:00:00.000Z", avg_per_month: 1 });
  });
});

describe("GET /api/hoa/by-slug", () => {
  it("has no admin variant: even this community's admin gets the public shape", async () => {
    h.session = { user: { id: "u-oscar" } };
    h.adminOf = ["org-lenox"];
    const org = await bySlug({} as H3Event);
    expect(orgReads()).toHaveLength(1);
    expect(org).not.toHaveProperty("folder");
    expect(org).not.toHaveProperty("admin_view");
    expect(org.settings.landing.inquiry).toEqual({ enabled: true });
  });
});
