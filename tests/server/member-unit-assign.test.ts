/**
 * POST /api/hoa/member-units/assign: what it writes on the unit link for an
 * owner's representative, and that making the link an owner's again takes the
 * authority away.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string) => ({ cmd: "one", collection, id }),
  readItems: (collection: string) => ({ cmd: "many", collection }),
  createItem: (collection: string, data: any) => ({ cmd: "create", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "update", collection, id, data }),
}));

let links: any[] = [];
let writes: any[] = [];
let post: (e: any) => Promise<any>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (h: any) => h);
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAdminAccess", async () => ({}));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (c: any) => {
      if (c.cmd === "one") return { id: c.id, organization: "org-1" };
      if (c.cmd === "many") return links;
      writes.push(c);
      return c.data;
    },
  }));
  post = (await import("#core/server/api/hoa/member-units/assign.post")).default as any;
});
beforeEach(() => {
  links = [];
  writes = [];
});

const assign = (body: any) => post({ body: { memberId: "m1", unitId: "u1", ...body } });

describe("assigning an owner's representative", () => {
  it("records who authorized them, when and until when; voting is off unless it is turned on", async () => {
    await assign({ memberType: "representative", representative: { authorizedBy: " Jane Ames ", authorizedOn: "2026-06-01", endsOn: "" } });
    expect(writes[0]).toMatchObject({
      cmd: "create",
      data: { member_type: "representative", can_vote: false, authorized_by: "Jane Ames", authorized_on: "2026-06-01", end_date: null },
    });
    await assign({ memberType: "representative", representative: { canVote: true } });
    expect(writes[1].data).toMatchObject({ can_vote: true, authorized_by: null });
    await assign({ memberType: "representative", representative: { canVote: "yes" } });
    expect(writes[2].data).toMatchObject({ can_vote: false, can_manage_billing: false, acts_as: null });
    await assign({ memberType: "representative", representative: { canManageBilling: true, actsAs: "property_manager" } });
    expect(writes[3].data).toMatchObject({ can_vote: false, can_manage_billing: true, acts_as: "property_manager" });
    await assign({ memberType: "representative", representative: { canManageBilling: 1, actsAs: "admin" } });
    expect(writes[4].data).toMatchObject({ can_manage_billing: false, acts_as: null });
  });

  it("clears it all when the link becomes an owner's, and never touches a plain link's dates", async () => {
    links = [{ id: "l1", unit_id: "u1", is_primary_unit: true, member_type: "representative" }];
    await assign({ memberType: "owner" });
    expect(writes[0].data).toEqual({ is_primary_unit: true, member_type: "owner", can_vote: false, can_manage_billing: false, acts_as: null, authorized_by: null, authorized_on: null, end_date: null });
    links = [{ id: "l1", unit_id: "u1", is_primary_unit: true, member_type: "tenant" }];
    await assign({ memberType: "owner", representative: { canVote: true } });
    expect(writes[1].data).toEqual({ is_primary_unit: true, member_type: "owner" });
  });

  it("refuses a type or a date it does not know", async () => {
    await expect(assign({ memberType: "agent" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(assign({ memberType: "representative", representative: { endsOn: "soon" } })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toEqual([]);
  });
});
