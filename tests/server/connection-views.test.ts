/**
 * logConnectionView (core/server/connections/views.ts;
 * docs/spec-connections.md, "The records"): one hoa_connection_views row,
 * written as the person who looked, before the route answers; a failed write
 * fails the request (503 view_not_logged), so no view goes unlogged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  createItem: (collection: string, data: any, query?: any) => ({ cmd: "create", collection, data, query }),
}));

const writes: any[] = [];
let fail = false;
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage), o));
vi.stubGlobal("getTypedDirectus", () => ({
  request: async (cmd: any) => {
    if (fail) throw new Error("directus down");
    writes.push(cmd);
    return { id: "v-1" };
  },
}));

const { logConnectionView, VIEW_NOT_LOGGED_TEXT } = await import("#core/server/connections/views");

beforeEach(() => {
  writes.length = 0;
  fail = false;
});

describe("logConnectionView", () => {
  it("writes one row: community, connection, person, kind, subject", async () => {
    await logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "u-1", kind: "event_photo", subject: "evt-42" });
    expect(writes).toEqual([
      {
        cmd: "create",
        collection: "hoa_connection_views",
        data: { organization: "org-1", connection: "c-1", user: "u-1", kind: "event_photo", subject: "evt-42" },
        query: { fields: ["id"] },
      },
    ]);
  });

  it("a list has no subject; a long subject is cut to the column; a number is kept as text", async () => {
    await logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "u-1", kind: "event_list" });
    await logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "u-1", kind: "camera_snapshot", subject: "x".repeat(200) });
    await logConnectionView({ orgId: "org-1", connectionId: null, userId: "u-1", kind: "camera_live", subject: 7 });
    expect(writes.map((w) => w.data.subject)).toEqual([null, "x".repeat(120), "7"]);
    expect(writes[2].data.connection).toBeNull();
  });

  it("a failed write fails the request: 503 view_not_logged, our sentence", async () => {
    fail = true;
    await expect(logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "u-1", kind: "event_list" })).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: VIEW_NOT_LOGGED_TEXT,
      data: { reason: "view_not_logged" },
    });
  });

  it("refuses an unknown kind or a view with no person or community, writing nothing", async () => {
    await expect(logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "u-1", kind: "everything" as any })).rejects.toThrow(/unknown kind/);
    await expect(logConnectionView({ orgId: "org-1", connectionId: "c-1", userId: "", kind: "event_list" })).rejects.toThrow();
    await expect(logConnectionView({ orgId: "", connectionId: "c-1", userId: "u-1", kind: "event_list" })).rejects.toThrow();
    expect(writes).toEqual([]);
  });
});
