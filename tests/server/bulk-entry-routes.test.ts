/**
 * POST /api/hoa/units/bulk-create and POST /api/hoa/invite-members
 * (docs/plan-operate-first-ux.md Session 4). Admin of that community only;
 * rows are checked again on the server; every valid row goes in ONE create;
 * each row answers created or skipped with its reason. Invitations are the
 * single invite's: the Member role, the same row, the demo email guardrail.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
  createItems: (collection: string, data: any[]) => ({ op: "createItems", collection, data }),
}));
const sent = vi.hoisted(() => ({ to: [] as string[] }));
vi.mock("#core/server/utils/invitation-email", () => ({
  sendHoaInvitationEmail: async (o: { to: string }) => void sent.to.push(o.to),
}));

const HOME = "org-home";
const MEMBER_ROLE = "role-member";

let admins: string[];
let demo: boolean;
let ops: any[];
let data: Record<string, any[]>;

beforeEach(() => {
  vi.resetModules();
  admins = [HOME];
  demo = false;
  ops = [];
  sent.to = [];
  data = {
    hoa_units: [{ id: "u-101", unit_number: "101" }],
    hoa_members: [],
    hoa_invitations: [],
  };
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async (e: any) => e?.__body ?? null);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "me", firstName: "Ada", lastName: "Admin" } }));
  vi.stubGlobal("requireAdminAccess", async (_e: any, org: string) => {
    if (!admins.includes(org)) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, isAppAdmin: false, isHoaAdmin: true };
  });
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { directusRoleMember: MEMBER_ROLE, directusRoleHoaAdmin: "role-admin", directusRolePropertyManager: "role-pm", appUrl: "https://app.test" },
    directus: { url: "https://d.test" },
  }));
  vi.stubGlobal("$fetch", async () => ({ data: { name: "Member" } }));
  vi.stubGlobal("shouldBlockDemoEmail", async () => demo);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      ops.push(op);
      if (op.op === "readItems") {
        const f = op.query.filter;
        return (data[op.collection] || []).filter((r) => !f.email?._in || f.email._in.includes(r.email));
      }
      if (op.op === "readItem") return { name: "Home", slug: "home", settings: null };
      if (op.op === "createItems") return op.data.map((d: any, i: number) => ({ id: `${op.collection}-${i}`, ...d }));
      if (op.op === "createItem") return { id: `${op.collection}-0`, ...op.data };
      return null;
    },
  }));
});

const bulkUnits = async (body: any) => (await import("#core/server/api/hoa/units/bulk-create.post")).default({ __body: body } as any);
const invite = async (body: any) => (await import("#core/server/api/hoa/invite-members.post")).default({ __body: body } as any);
const writes = () => ops.filter((o) => o.op.startsWith("create"));

describe("POST /api/hoa/units/bulk-create", () => {
  it("400 without an org or rows, 403 for another community, writing nothing", async () => {
    await expect(bulkUnits({ units: [{ unit_number: "1" }] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(bulkUnits({ organizationId: HOME, units: [] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(bulkUnits({ organizationId: "org-other", units: [{ unit_number: "1" }] })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toEqual([]);
  });

  it("refuses more than 500 rows", async () => {
    const units = Array.from({ length: 501 }, (_, i) => ({ unit_number: String(i) }));
    await expect(bulkUnits({ organizationId: HOME, units })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("creates every valid row in one write and skips the rest with reasons", async () => {
    const r = await bulkUnits({
      organizationId: HOME,
      units: [
        { line: 1, unit_number: "102" },
        { line: 2, unit_number: "101" },
        { line: 3, unit_number: "103", status: "inactive" },
        { line: 4, unit_number: "102" },
        { line: 5, unit_number: "104", status: "sold" },
      ],
    });
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ op: "createItems", collection: "hoa_units" });
    expect(writes()[0].data).toEqual([
      { organization: HOME, unit_number: "102", status: "active", sort: 0 },
      { organization: HOME, unit_number: "103", status: "inactive", sort: 0 },
    ]);
    expect(r).toMatchObject({ created: 2, skipped: 3 });
    expect(r.results.map((x: any) => [x.line, x.id, x.error])).toEqual([
      [1, "hoa_units-0", null],
      [2, null, "Unit 101 already exists."],
      [3, "hoa_units-1", null],
      [4, null, "Listed twice (also line 1)."],
      [5, null, "Status must be active or inactive."],
    ]);
  });

  it("reads the existing units of that community only", async () => {
    await bulkUnits({ organizationId: HOME, units: [{ unit_number: "201" }] });
    const read = ops.find((o) => o.op === "readItems");
    expect(read.query.filter).toEqual({ organization: { _eq: HOME } });
  });

  it("writes nothing when no row is valid", async () => {
    const r = await bulkUnits({ organizationId: HOME, units: [{ unit_number: "101" }] });
    expect(writes()).toEqual([]);
    expect(r).toMatchObject({ created: 0, skipped: 1 });
  });
});

describe("POST /api/hoa/invite-members", () => {
  const rows = [
    { line: 1, firstName: "Jane", lastName: "Doe", email: "Jane@example.com", unit: "101", type: "tenant" },
    { line: 2, firstName: "Al", lastName: "Wu", email: "al@example.com", unit: "", type: "" },
    { line: 3, firstName: "Old", lastName: "Timer", email: "old@example.com", unit: "", type: "owner" },
    { line: 4, firstName: "Pen", lastName: "Ding", email: "pen@example.com", unit: "", type: "owner" },
    { line: 5, firstName: "No", lastName: "Unit", email: "nounit@example.com", unit: "999", type: "owner" },
  ];

  it("400 and 403 before anything is read or written", async () => {
    await expect(invite({ rows })).rejects.toMatchObject({ statusCode: 400 });
    await expect(invite({ organizationId: HOME, rows: [] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(invite({ organizationId: "org-other", rows })).rejects.toMatchObject({ statusCode: 403 });
    expect(ops).toEqual([]);
  });

  it("invites the valid rows in one create, as the Member role, and skips the rest with reasons", async () => {
    data.hoa_members = [{ id: "m-old", email: "old@example.com", status: "archived", user: null, first_name: "Old", last_name: "Timer" }];
    data.hoa_invitations = [{ email: "pen@example.com" }];
    const r = await invite({ organizationId: HOME, rows });

    expect(ops.filter((o) => o.op === "readItems")).toHaveLength(3);
    expect(writes()).toHaveLength(1);
    const w = writes()[0];
    expect(w).toMatchObject({ op: "createItems", collection: "hoa_invitations" });
    expect(w.data.map((d: any) => [d.email, d.role, d.member_type, d.unit, d.invitation_status, d.organization, d.invited_by])).toEqual([
      ["jane@example.com", MEMBER_ROLE, "tenant", "u-101", "pending", HOME, "me"],
      ["al@example.com", MEMBER_ROLE, "owner", null, "pending", HOME, "me"],
    ]);
    expect(new Set(w.data.map((d: any) => d.token)).size).toBe(2);

    expect(r).toMatchObject({ created: 2, skipped: 3 });
    expect(r.results.map((x: any) => [x.line, x.invitationId, x.error])).toEqual([
      [1, "hoa_invitations-0", null],
      [2, "hoa_invitations-1", null],
      [3, null, "A former resident (archived); restore them instead."],
      [4, null, "Already has a pending invitation."],
      [5, null, "No unit 999 in this community."],
    ]);
    expect(sent.to.sort()).toEqual(["al@example.com", "jane@example.com"]);
  });

  it("the demo guardrail: rows are created, no email is sent", async () => {
    demo = true;
    const r = await invite({ organizationId: HOME, rows: rows.slice(0, 2) });
    expect(r.created).toBe(2);
    expect(sent.to).toEqual([]);
  });

  it("writes nothing when no row is valid", async () => {
    const r = await invite({ organizationId: HOME, rows: [{ line: 1, firstName: "Cher", lastName: "", email: "c@example.com" }] });
    expect(writes()).toEqual([]);
    expect(r.results[0].error).toBe("Needs a first and last name.");
  });
});
