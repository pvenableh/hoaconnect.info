/**
 * Who may open and who may edit a community's pages (docs/spec-pages.md,
 * "Who sees a page", "Who may edit"; Decided 2, 3).
 */
import { describe, expect, it } from "vitest";
import {
  VISITOR,
  canEditPages,
  canOpenPage,
  listedPagesFor,
  pageAudience,
  pageViewerOf,
  previewViewer,
  PAGE_PREVIEW_AUDIENCES,
  type PageViewer,
} from "#core/shared/pages/access";
import { PAGE_VISIBILITIES, type PageRow } from "#core/shared/pages/records";
import { emptyRoleContext, type RoleContext } from "#core/shared/roles/role-context";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { AREAS, MANAGER_GRANT_KEYS } from "#core/shared/transition/grants";
import { residencyFor } from "#core/shared/members/residency";

function ctx(over: Partial<RoleContext> & { pages?: boolean } = {}): RoleContext {
  const base = emptyRoleContext("org");
  const { pages, ...rest } = over;
  return {
    ...base,
    membershipId: "member-x",
    active: true,
    residency: "owner",
    ...rest,
    hats: { ...base.hats, ...(rest.hats ?? {}) },
    areas: pages ? { ...base.areas, pages: { canWork: true, isNotified: false } } : base.areas,
  };
}

const NO_HATS = { board: false, manager: false, admin: false };

const OWNER = pageViewerOf(ctx());
const TENANT = pageViewerOf(ctx({ residency: "tenant" }));
// The role context resolves an ended tenancy to no residency (residency.ts).
const ENDED_TENANT = pageViewerOf(ctx({ residency: "none" }));
const BOARD_TENANT = pageViewerOf(ctx({ residency: "tenant", hats: { ...NO_HATS, board: true } }));
const BOARD_ONLY = pageViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, board: true } }));
const PENDING = pageViewerOf(ctx({ active: false }));
const INACTIVE_TENANT = pageViewerOf(ctx({ active: false, residency: "tenant" }));
const ADMIN = pageViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, admin: true } }));
const PENDING_ADMIN = pageViewerOf(ctx({ active: false, residency: "none", hats: { ...NO_HATS, admin: true } }));
const HELPER_PAGES = pageViewerOf(ctx({ residency: "tenant", pages: true }));
const MANAGER_PAGES = pageViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, manager: true }, pages: true }));
const MANAGER_NO_GRANT = pageViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, manager: true } }));
// Signed in, but a member of another community: no membership here.
const OUTSIDER = pageViewerOf(emptyRoleContext("org"));
const SIGNED_OUT = pageViewerOf(null);

const page = (visibility: string, status = "published"): Pick<PageRow, "visibility" | "status"> => ({ visibility, status });

/** Who opens a published page of each visibility. */
const table: [string, PageViewer, Record<(typeof PAGE_VISIBILITIES)[number], boolean>][] = [
  ["owner", OWNER, { public: true, members: true, owners: true, tenants: false, board: false }],
  ["tenant", TENANT, { public: true, members: true, owners: false, tenants: true, board: false }],
  ["ended tenancy", ENDED_TENANT, { public: true, members: true, owners: false, tenants: false, board: false }],
  ["board seat (tenant)", BOARD_TENANT, { public: true, members: true, owners: false, tenants: true, board: true }],
  ["board seat (no home)", BOARD_ONLY, { public: true, members: true, owners: false, tenants: false, board: true }],
  ["pending member", PENDING, { public: true, members: false, owners: false, tenants: false, board: false }],
  ["inactive tenant", INACTIVE_TENANT, { public: true, members: false, owners: false, tenants: false, board: false }],
  ["manager without the grant", MANAGER_NO_GRANT, { public: true, members: true, owners: false, tenants: false, board: false }],
  ["another community's member", OUTSIDER, { public: true, members: false, owners: false, tenants: false, board: false }],
  ["signed out", SIGNED_OUT, { public: true, members: false, owners: false, tenants: false, board: false }],
  ["admin", ADMIN, { public: true, members: true, owners: true, tenants: true, board: true }],
  ["pending admin", PENDING_ADMIN, { public: true, members: true, owners: true, tenants: true, board: true }],
  ["pages helper", HELPER_PAGES, { public: true, members: true, owners: true, tenants: true, board: true }],
  ["pages manager", MANAGER_PAGES, { public: true, members: true, owners: true, tenants: true, board: true }],
];

describe("who opens a published page", () => {
  for (const [name, viewer, expected] of table) {
    it(`${name}`, () => {
      for (const visibility of PAGE_VISIBILITIES) {
        expect([visibility, canOpenPage(page(visibility), viewer)]).toEqual([visibility, expected[visibility]]);
      }
    });
  }

  it("maps visibility onto the audience rule", () => {
    expect(pageAudience("members")).toBe("all");
    expect(pageAudience("owners")).toBe("owners");
    expect(pageAudience("tenants")).toBe("tenants");
    expect(pageAudience("board")).toBe("board_members");
    expect(pageAudience("public")).toBeNull();
    expect(pageAudience("everyone")).toBeNull();
  });

  it("an unknown visibility opens for no one but editors", () => {
    expect(canOpenPage(page("everyone"), OWNER)).toBe(false);
    expect(canOpenPage(page("everyone"), SIGNED_OUT)).toBe(false);
    expect(canOpenPage(page("everyone"), ADMIN)).toBe(true);
  });

  it("an ended tenancy from the role context's own rule is no residency", () => {
    const ended = residencyFor({ units: [{ member_type: "tenant", is_primary_unit: true, end_date: "2026-01-31" }] } as never, {
      asOf: new Date("2026-12-04T12:00:00Z"),
    });
    expect(ended === "tenant").toBe(false);
  });
});

describe("drafts", () => {
  it("are seen only by those who edit pages", () => {
    for (const visibility of PAGE_VISIBILITIES) {
      const draft = page(visibility, "draft");
      for (const viewer of [OWNER, TENANT, BOARD_TENANT, BOARD_ONLY, PENDING, MANAGER_NO_GRANT, OUTSIDER, SIGNED_OUT]) {
        expect(canOpenPage(draft, viewer)).toBe(false);
      }
      for (const viewer of [ADMIN, PENDING_ADMIN, HELPER_PAGES, MANAGER_PAGES]) {
        expect(canOpenPage(draft, viewer)).toBe(true);
      }
    }
  });

  it("an unknown status is a draft", () => {
    expect(canOpenPage(page("public", "archived"), SIGNED_OUT)).toBe(false);
    expect(canOpenPage(page("members", null as never), OWNER)).toBe(false);
    expect(canOpenPage(page("members", "archived"), ADMIN)).toBe(true);
  });
});

describe("who edits pages", () => {
  it("admin and whoever works the pages area; a board seat alone does not", () => {
    expect(canEditPages(ADMIN)).toBe(true);
    expect(canEditPages(PENDING_ADMIN)).toBe(true);
    expect(canEditPages(HELPER_PAGES)).toBe(true);
    expect(canEditPages(MANAGER_PAGES)).toBe(true);
    for (const v of [OWNER, TENANT, BOARD_TENANT, BOARD_ONLY, MANAGER_NO_GRANT, PENDING, OUTSIDER, SIGNED_OUT, VISITOR]) {
      expect(canEditPages(v)).toBe(false);
    }
  });

  it("pages is a grantable, helper-holdable area with a gate and copy", () => {
    const area = AREAS.find((a) => a.key === "pages");
    expect(area?.gate).toBe("core/server/utils/page-access.ts");
    expect(MANAGER_GRANT_KEYS).toContain("pages");
    expect(HELPER_AREA_KEYS).toContain("pages");
    expect(HELPER_AREA_COPY.pages.desc).toBe("Write the community's pages and choose who sees them.");
  });
});

describe("the pages list", () => {
  const pages = [
    { title: "Garage", visibility: "members", status: "published", nav_slot: "pinned", sort: 2 },
    { title: "About", visibility: "public", status: "published", nav_slot: "public_menu", sort: 1 },
    { title: "Board notes", visibility: "board", status: "published", nav_slot: "pages", sort: 3 },
    { title: "Shared link", visibility: "members", status: "published", nav_slot: "none", sort: 0 },
    { title: "Plans", visibility: "members", status: "draft", nav_slot: "pages", sort: 4 },
    { title: "Unsorted", visibility: "owners", status: "published", nav_slot: "pages", sort: null },
  ];
  const titles = (v: PageViewer) => listedPagesFor(pages, v).map((p) => p.title);

  it("lists what the viewer may open, in sort order, without link-only pages", () => {
    expect(titles(OWNER)).toEqual(["About", "Garage", "Unsorted"]);
    expect(titles(TENANT)).toEqual(["About", "Garage"]);
    expect(titles(BOARD_ONLY)).toEqual(["About", "Garage", "Board notes"]);
    expect(titles(SIGNED_OUT)).toEqual(["About"]);
    expect(titles(PENDING)).toEqual(["About"]);
    expect(titles(ADMIN)).toEqual(["About", "Garage", "Board notes", "Plans", "Unsorted"]);
  });
});

describe("preview as an audience", () => {
  it("is an active member of that audience, never an editor", () => {
    for (const a of PAGE_PREVIEW_AUDIENCES) {
      const v = previewViewer(a);
      expect(canEditPages(v)).toBe(false);
      expect(canOpenPage(page(a), v)).toBe(true);
      expect(canOpenPage(page("members", "draft"), v)).toBe(false);
    }
    expect(canOpenPage(page("owners"), previewViewer("tenants"))).toBe(false);
    expect(canOpenPage(page("board"), previewViewer("members"))).toBe(false);
  });
});
