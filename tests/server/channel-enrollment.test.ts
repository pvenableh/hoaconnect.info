/**
 * enrollOrgChannelMembers: every current admin and seated board member joins
 * every published, non-private channel of the org they are missing from.
 * Called when a board member is seated (POST board-terms) and by the admin
 * back-fill route. Before it, a board member seated after the channels were
 * made saw an empty Messages list.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  createItems: (collection: string, items: any[]) => ({ op: "createItems", collection, items }),
}));
const synced = vi.fn(async (_users: readonly (string | null | undefined)[]) => {});
vi.mock("#core/server/utils/admin-scope", () => ({ syncChannelPostScope: (u: any) => synced(u) }));
vi.mock("#core/server/utils/access-snapshot", () => ({ accessSnapshot: vi.fn(), activeBoardMemberFrom: vi.fn() }));

const ORG = "org-1";
const ADMIN_ROLE = "role-admin";
let enroll: typeof import("#core/server/utils/channel-enrollment").enrollOrgChannelMembers;

type Rows = Record<string, any[]>;
let rows: Rows;
const created: any[][] = [];
const directus = {
  request: vi.fn(async (cmd: any) => {
    if (cmd.op === "createItems") {
      created.push(cmd.items);
      return cmd.items;
    }
    if (cmd.collection === "hoa_members") return cmd.query.filter.role ? rows.admins : [];
    if (cmd.collection === "hoa_board_members") return rows.terms;
    if (cmd.collection === "hoa_channels") return rows.channels;
    if (cmd.collection === "hoa_channel_members") return rows.members;
    return [];
  }),
} as any;

beforeAll(async () => {
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ADMIN_ROLE } }));
  enroll = (await import("#core/server/utils/channel-enrollment")).enrollOrgChannelMembers;
});

beforeEach(() => {
  created.length = 0;
  synced.mockClear();
  directus.request.mockClear();
  rows = {
    admins: [{ id: "m-admin", user: "u-admin" }],
    terms: [
      { id: "t-bea", term_end: null, hoa_member: { id: "m-bea", user: "u-bea" } },
      { id: "t-old", term_end: "2020-01-01T00:00:00.000Z", hoa_member: { id: "m-old", user: "u-old" } },
    ],
    channels: [{ id: "c-board" }, { id: "c-general" }],
    members: [
      { channel: "c-board", user: "u-admin" },
      { channel: { id: "c-general" }, user: { id: "u-admin" } },
    ],
  };
});

describe("enrollOrgChannelMembers", () => {
  it("adds a seated board member to every channel they are missing from, once, and syncs who may post", async () => {
    const res = await enroll(directus, ORG, "u-admin");
    expect(res).toEqual({ channels: 2, created: 2 });
    expect(created).toHaveLength(1);
    expect(created[0]).toEqual([
      { channel: "c-board", user: "u-bea", hoa_member: "m-bea", role: "admin", invited_by: "u-admin" },
      { channel: "c-general", user: "u-bea", hoa_member: "m-bea", role: "admin", invited_by: "u-admin" },
    ]);
    expect(synced).toHaveBeenCalledWith(["u-bea", "u-bea"]);
  });

  it("reads only published, non-private channels of the org", async () => {
    await enroll(directus, ORG, null);
    const read = directus.request.mock.calls.map((c: any[]) => c[0]).find((c: any) => c.collection === "hoa_channels");
    expect(read.query.filter).toEqual({
      organization: { _eq: ORG },
      is_private: { _neq: true },
      status: { _eq: "published" },
    });
  });

  it("writes nothing when everyone is already in, or there are no channels", async () => {
    rows.members.push({ channel: "c-board", user: "u-bea" }, { channel: "c-general", user: "u-bea" });
    expect(await enroll(directus, ORG, null)).toEqual({ channels: 2, created: 0 });
    rows.channels = [];
    expect(await enroll(directus, ORG, null)).toEqual({ channels: 0, created: 0 });
    expect(created).toHaveLength(0);
    expect(synced).not.toHaveBeenCalled();
  });
});
