/**
 * The past books helper's pure rules (docs/spec-past-books.md §15 PB.11): who
 * grants, where a grant stands, who can be granted, what access it gives, and
 * the helper's way into Past Years from the member nav.
 */
import { describe, expect, it } from "vitest";
import { activeHelperGrant, canGrantHelpers, grantRefusal, helperDays, helperStatus, MANAGER_PAST_HELPERS_KEY } from "#core/shared/bank/past-helpers";
import { pastBooksAccess } from "#core/shared/bank/past-access";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";
import { navEntriesFor, type NavContext } from "#core/shared/nav/registry";

const NOW = new Date("2026-12-13T12:00:00Z");
const member = (over: Record<string, unknown> = {}) => ({ id: "m1", user: "u1", status: "active", ...over });
const grant = (over: Record<string, unknown> = {}) => ({ id: "g1", member: "m1", user: "u1", level: "read_note", expires_at: "2027-02-11T12:00:00Z", revoked_at: null, ...over });

describe("who grants", () => {
  const can = (offices: Actor[], extra: { manager?: boolean; modules?: unknown; isAdmin?: boolean } = {}) =>
    canGrantHelpers({ isAdmin: !!extra.isAdmin, offices, caps: capabilitiesFor(offices), manager: !!extra.manager, modules: extra.modules ?? {} });

  it("admins, the President, the Treasurer and the Secretary", () => {
    expect(can([], { isAdmin: true })).toBe(true);
    expect(can(["board_president"])).toBe(true);
    expect(can(["board_treasurer"])).toBe(true);
    expect(can(["board_secretary"])).toBe(true);
    expect(can(["board_vp"])).toBe(false);
    expect(can(["board_member"])).toBe(false);
    expect(can([])).toBe(false);
  });

  it("a property manager only once the board turns it on", () => {
    expect(can([], { manager: true })).toBe(false);
    expect(can([], { manager: true, modules: { [MANAGER_PAST_HELPERS_KEY]: true } })).toBe(true);
  });
});

describe("a grant", () => {
  it("holds until it expires or is taken back, and only while the member is active with that login", () => {
    expect(helperStatus(grant(), [member()], NOW)).toBe("active");
    expect(helperStatus(grant({ expires_at: "2026-12-13T11:59:59Z" }), [member()], NOW)).toBe("expired");
    expect(helperStatus(grant({ revoked_at: "2026-12-01T00:00:00Z" }), [member()], NOW)).toBe("revoked");
    expect(helperStatus(grant(), [member({ status: "inactive" })], NOW)).toBe("inactive_member");
    expect(helperStatus(grant(), [member({ user: "u2" })], NOW)).toBe("inactive_member");
    expect(activeHelperGrant([grant({ expires_at: "2026-01-01T00:00:00Z" }), grant({ id: "g2" })], "u1", [member()], NOW)?.id).toBe("g2");
    expect(activeHelperGrant([grant()], "u9", [member()], NOW)).toBeNull();
  });

  it("is refused to a member not active, with no login, or already a helper", () => {
    expect(grantRefusal(undefined, [], [], NOW)).toBe("not_found");
    expect(grantRefusal(member({ status: "pending" }), [], [], NOW)).toBe("not_active");
    expect(grantRefusal(member({ status: "archived" }), [], [], NOW)).toBe("not_active");
    expect(grantRefusal(member({ user: null }), [], [], NOW)).toBe("no_login");
    expect(grantRefusal(member(), [grant()], [member()], NOW)).toBe("already_helper");
    expect(grantRefusal(member(), [grant({ revoked_at: "2026-12-01T00:00:00Z" })], [member()], NOW)).toBeNull();
  });

  it("runs 60 days unless 1 to 365 are chosen", () => {
    expect(helperDays(undefined)).toBe(60);
    expect(helperDays(30)).toBe(30);
    expect(helperDays(0)).toBeNull();
    expect(helperDays(366)).toBeNull();
    expect(helperDays(2.5)).toBeNull();
  });
});

describe("what a helper may do", () => {
  const helper = (level: "read_note" | "suggest") => pastBooksAccess({ isAdmin: false, caps: [], bookkeeper: false, helper: level });

  it("notes, and suggests at the suggest level; never reads by default, uploads, labels or grants", () => {
    expect(helper("read_note")).toEqual({ canRead: false, canUpload: false, canLabel: false, canReopen: false, canNote: true, canSuggest: false, canGrant: false, canConfirmHelper: false, canAsk: false });
    expect(helper("suggest")).toMatchObject({ canRead: false, canNote: true, canSuggest: true, canLabel: false });
    expect(pastBooksAccess({ isAdmin: false, caps: [], bookkeeper: false }).canNote).toBe(false);
  });
});

describe("who grants and confirms (PB.11a)", () => {
  it("reads the page with it, even a manager without the bookkeeper grant", () => {
    const access = pastBooksAccess({ isAdmin: false, caps: [], bookkeeper: false, canGrant: true });
    expect(access).toMatchObject({ canRead: true, canNote: true, canConfirmHelper: true, canLabel: false, canUpload: false });
    expect(pastBooksAccess({ isAdmin: false, caps: ["money:read", "money:enter"], bookkeeper: true })).toMatchObject({ canLabel: true, canConfirmHelper: false });
  });

  it("offers a switched-on manager Past Years, with or without other work", () => {
    const ctx: NavContext = { admin: false, capabilities: [], canWork: () => false, residency: "none", isEnabled: (m) => m === "funds", orgFlag: () => true, pastManager: true };
    for (const layout of ["manager", "member"] as const) {
      expect(navEntriesFor(layout, ctx).some((e) => e.path === "/admin/past-years")).toBe(true);
      expect(navEntriesFor(layout, { ...ctx, pastManager: false }).some((e) => e.path === "/admin/past-years")).toBe(false);
    }
  });
});

describe("the helper's way in", () => {
  const ctx = (pastHelper: boolean): NavContext => ({
    admin: false,
    capabilities: [],
    canWork: () => false,
    residency: "owner",
    isEnabled: (m) => m === "payments",
    orgFlag: () => true,
    pastHelper,
  });

  it("offers Past Years in the member nav only while a grant holds", () => {
    expect(navEntriesFor("member", ctx(true)).some((e) => e.id === "past-years-helper")).toBe(true);
    expect(navEntriesFor("member", ctx(false)).some((e) => e.path === "/admin/past-years")).toBe(false);
  });
});
