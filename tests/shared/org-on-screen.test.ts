import { describe, it, expect } from "vitest";
import { orgOnScreen, platformMembership, viewsAsPlatformAdmin } from "#core/shared/roles/org-on-screen";

const APP_ADMIN = "role-app-admin";
const HOA_ADMIN = "role-hoa-admin";
const mine = [{ organization: { id: "org-1033", slug: "1033-lenox" } }];
const viewed = platformMembership({ id: "org-pt", slug: "payments-test" }, APP_ADMIN);
const base = { memberships: mine, appAdminRoleId: APP_ADMIN };

describe("the community on screen", () => {
  it("a platform admin on a community they do not belong to works on that community", () => {
    const input = { ...base, slug: "payments-test", globalRoleId: APP_ADMIN };
    expect(viewsAsPlatformAdmin(input)).toBe(true);
    expect(orgOnScreen({ ...input, viewed })?.organization).toEqual({ id: "org-pt", slug: "payments-test" });
    expect(viewed.role).toBe(APP_ADMIN);
    expect(viewed.board_member_terms).toEqual([]);
  });

  it("their own community, or no community in the address, keeps the saved selection", () => {
    expect(orgOnScreen({ ...base, slug: "1033-lenox", globalRoleId: APP_ADMIN, viewed })).toBeNull();
    expect(orgOnScreen({ ...base, slug: null, globalRoleId: APP_ADMIN, viewed })).toBeNull();
  });

  it("a stand-in for another community is never used on this one", () => {
    expect(orgOnScreen({ ...base, slug: "demo", globalRoleId: APP_ADMIN, viewed })).toBeNull();
  });

  it("anyone else who is not a member gets nothing (the middleware sends them away)", () => {
    for (const globalRoleId of [HOA_ADMIN, null, undefined]) {
      expect(viewsAsPlatformAdmin({ ...base, slug: "payments-test", globalRoleId })).toBe(false);
      expect(orgOnScreen({ ...base, slug: "payments-test", globalRoleId, viewed })).toBeNull();
    }
    expect(viewsAsPlatformAdmin({ ...base, slug: "payments-test", globalRoleId: APP_ADMIN, appAdminRoleId: null })).toBe(false);
  });
});
