/** What the browser saves through the items route is stored as clean HTML. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => {
  const op = (name: string) => (...args: unknown[]) => ({ op: name, args });
  return Object.fromEntries(["readItems", "readItem", "createItem", "updateItem", "deleteItem", "deleteItems", "aggregate"].map((n) => [n, op(n)]));
});
vi.mock("#core/server/utils/caller-library", () => ({ assertMeetingsInCallerCommunities: vi.fn() }));
vi.mock("#core/server/utils/meeting-files", () => ({ markMeetingFiles: vi.fn() }));
vi.mock("#core/server/utils/admin-file-writes", () => ({ holdAdminFileFields: async () => null, finishHeldCreate: vi.fn(), setHeldFileFields: vi.fn() }));

const ops: Array<{ op: string; args: any[] }> = [];
const client = { request: async (o: any) => (ops.push(o), { id: "n1" }) };
let body: Record<string, unknown>;
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
vi.stubGlobal("readBody", async () => body);
vi.stubGlobal("getUserSession", async () => ({ user: { id: "u1" } }));
vi.stubGlobal("getUserDirectus", async () => client);
vi.stubGlobal("isRagConfigured", () => false);
const route = (await import("#core/server/api/directus/items.post")).default as unknown as (e: unknown) => Promise<unknown>;

const BAD = '<p onclick="x()">Hi</p><script>x()</script>';
const send = async (b: Record<string, unknown>) => {
  body = b;
  await route({});
  return ops.at(-1)!;
};
beforeEach(() => void (ops.length = 0));

describe("POST /api/directus/items", () => {
  it.each([
    ["hoa_comments", "body"],
    ["hoa_channel_messages", "content"],
    ["hoa_requests", "description"],
    ["hoa_announcements", "content"],
    ["hoa_governance", "content"],
  ])("cleans %s.%s on a create, an update and a batch", async (collection, field) => {
    const made = await send({ collection, operation: "create", data: { title: "<b>T</b>", [field]: BAD } });
    expect(made.op).toBe("createItem");
    expect(made.args.slice(0, 2)).toEqual([collection, { title: "<b>T</b>", [field]: "<p>Hi</p>" }]);
    const kept = await send({ collection, operation: "update", id: "r1", data: { [field]: BAD } });
    expect(kept.args.slice(0, 3)).toEqual([collection, "r1", { [field]: "<p>Hi</p>" }]);
    const many = await send({ collection, operation: "create", data: [{ [field]: BAD }, { [field]: null }] });
    expect(many.args[1]).toEqual([{ [field]: "<p>Hi</p>" }, { [field]: null }]);
  });

  it("adds no field to a write that leaves the text alone", async () => {
    expect((await send({ collection: "hoa_comments", operation: "update", id: "c1", data: { status: "deleted" } })).args[2]).toEqual({ status: "deleted" });
  });

  it("leaves plain text as typed", async () => {
    expect((await send({ collection: "hoa_meetings", operation: "update", id: "m1", data: { agenda: "Roof & pool <3" } })).args[2]).toEqual({ agenda: "Roof & pool <3" });
  });

  it("reads still go through with no data", async () => {
    expect(await send({ collection: "hoa_comments", operation: "list", query: { limit: 1 } })).toMatchObject({ op: "readItems" });
  });
});
