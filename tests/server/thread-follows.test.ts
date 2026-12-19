/**
 * The thread bookkeeping (docs/plan-inbox-and-presence.md §2.2) and the three
 * routes, against an in-memory Directus. Real: the util, the rules, the routes.
 * Stubbed: Directus, who may read a comment, the channel unread numbers.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ op: "readOne", collection, id, query }),
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  createItem: (collection: string, payload: any) => ({ op: "create", collection, payload }),
  createItems: (collection: string, payload: any) => ({ op: "createMany", collection, payload }),
  updateItem: (collection: string, id: string, payload: any) => ({ op: "updateOne", collection, id, payload }),
  updateItems: (collection: string, keys: any, payload: any) => ({ op: "updateMany", collection, keys, payload }),
}));

type Row = Record<string, any>;
let threads: Row[];
let follows: Row[];
let readers: string[];
let readerAsks: string[][];
let channelRows: Row[];
let nextId: number;

vi.mock("#core/server/utils/comment-access", () => ({
  commentReaders: async (_o: string, _c: any, ids: string[]) => {
    readerAsks.push([...ids]);
    return ids.filter((i) => readers.includes(i));
  },
}));
vi.mock("#core/server/utils/channel-unread", () => ({
  computeChannelUnread: async () => ({ channels: { c1: { count: 2 }, c2: { count: 0 } }, total: 2 }),
}));

/** `{ field: { _eq | _in } }` on top-level fields, enough for these filters. */
const matches = (row: Row, filter: Row = {}) =>
  Object.entries(filter).every(([k, v]: [string, any]) => ("_eq" in v ? row[k] === v._eq : "_in" in v ? v._in.includes(row[k]) : true));

beforeEach(() => {
  threads = [];
  follows = [];
  readers = [];
  readerAsks = [];
  channelRows = [];
  nextId = 1;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getQuery", (e: any) => e.__query ?? {});
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "me" }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      const table = op.collection === "hoa_threads" ? threads : op.collection === "hoa_thread_follows" ? follows : null;
      switch (op.op) {
        case "readOne":
          return { id: op.id, title: "  Leaky   roof " };
        case "read":
          if (op.collection === "hoa_channel_members") return channelRows;
          return table!.filter((r) => matches(r, op.query.filter));
        case "create": {
          const row = { id: `t${nextId++}`, ...op.payload };
          table!.push(row);
          return row;
        }
        case "createMany":
          op.payload.forEach((p: Row) => table!.push({ id: `f${nextId++}`, ...p }));
          return [];
        case "updateOne":
          Object.assign(table!.find((r) => r.id === op.id)!, op.payload);
          return {};
        case "updateMany": {
          const hit = table!.filter((r) => matches(r, op.keys.filter));
          hit.forEach((r) => Object.assign(r, op.payload));
          return hit;
        }
      }
    },
  }));
});

const comment = (over: Row = {}) => ({ target_collection: "hoa_requests", target_id: "r1", is_internal: false, user_created: { id: "author" }, ...over });
const record = async (over: Row = {}, involved = ["author", "sub"], mentioned: string[] = []) => {
  const { recordCommentInThread } = await import("#core/server/utils/thread-follows");
  await recordCommentInThread({ orgId: "o1", comment: comment(over), involved, mentioned, now: new Date("2026-12-18T10:00:00Z") });
};
const row = (user: string) => follows.find((f) => f.user === user);

describe("recordCommentInThread", () => {
  it("a first comment makes the thread with its key and title, rows for the readers, the author read", async () => {
    readers = ["author", "sub"];
    await record();
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ thread_key: "o1|hoa_requests|r1", organization: "o1", target_collection: "hoa_requests", target_id: "r1", title: "Leaky roof" });
    expect(row("sub")).toMatchObject({ follow_key: `${threads[0].id}|sub`, unread: true, last_actor: "author", last_activity_at: "2026-12-18T10:00:00.000Z" });
    expect(row("author")).toMatchObject({ unread: false, last_actor: "author", last_activity_at: "2026-12-18T10:00:00.000Z" });
  });

  it("a reply reuses the thread and turns the earlier author's row unread", async () => {
    readers = ["author", "sub"];
    await record();
    await record({ user_created: { id: "sub" } }, ["sub", "author"]);
    expect(threads).toHaveLength(1);
    expect(follows).toHaveLength(2);
    expect(row("author")).toMatchObject({ unread: true, last_actor: "sub" });
    expect(row("sub")).toMatchObject({ unread: false });
  });

  it("a mention gives someone new a row", async () => {
    readers = ["author", "sub", "named"];
    await record();
    await record({}, ["author", "named"]);
    expect(row("named")).toMatchObject({ unread: true });
  });

  it("a mention marks the named person's row mentioned and leaves the others replied", async () => {
    readers = ["author", "sub", "named"];
    await record({}, ["author", "sub", "named"], ["named"]);
    expect(row("named")).toMatchObject({ unread: true, mentioned: true, last_actor: "author" });
    expect(row("sub")).toMatchObject({ unread: true, mentioned: false });
    expect(row("author")).toMatchObject({ unread: false, mentioned: false });
  });

  it("the next comment that does not mention them turns it back to a reply", async () => {
    readers = ["author", "sub", "named"];
    await record({}, ["author", "sub", "named"], ["named"]);
    await record({ user_created: { id: "sub" } }, ["sub"]);
    expect(row("named")).toMatchObject({ unread: true, mentioned: false, last_actor: "sub" });
  });

  it("a muted row is not marked mentioned", async () => {
    readers = ["author", "named"];
    await record({}, ["author", "named"]);
    row("named")!.muted = true;
    row("named")!.unread = false;
    await record({}, ["author", "named"], ["named"]);
    expect(row("named")).toMatchObject({ unread: false });
    expect(row("named")!.mentioned).not.toBe(true);
  });

  it("an internal note reaches staff rows only", async () => {
    readers = ["author", "staff"];
    await record({ is_internal: true }, ["author", "staff", "member"]);
    expect(row("staff")).toMatchObject({ unread: true });
    expect(row("member")).toBeUndefined();
  });

  it("a muted row stays read", async () => {
    readers = ["author", "sub"];
    await record();
    row("sub")!.muted = true;
    row("sub")!.unread = false;
    await record();
    expect(row("sub")!.unread).toBe(false);
  });

  it("a reader who lost access keeps the row, still read", async () => {
    readers = ["author", "sub"];
    await record();
    row("sub")!.unread = false;
    readers = ["author"];
    await record();
    expect(row("sub")).toMatchObject({ unread: false });
  });

  it("asks who may read once, over the involved and the followers", async () => {
    readers = ["author", "sub"];
    await record();
    expect(readerAsks).toHaveLength(1);
  });
});

describe("routes", () => {
  const ev = (body: Row) => ({ __body: body, __query: body }) as any;

  it("read clears my row and stamps last_read_at; nothing for a non-follower", async () => {
    readers = ["author", "me"];
    await record({}, ["author", "me"]);
    const read = (await import("#core/server/api/org/threads/read.post")).default as any;
    const out = await read(ev({ orgId: "o1", target_collection: "hoa_requests", target_id: "r1" }));
    expect(out).toEqual({ ok: true, following: true, muted: false });
    expect(row("me")).toMatchObject({ unread: false, mentioned: false });
    expect(row("me")!.last_read_at).toBeTruthy();
    expect(await read(ev({ orgId: "o1", target_collection: "hoa_requests", target_id: "other" }))).toEqual({ ok: true, following: false, muted: false });
  });

  it("follow mutes and unmutes, and 404s for someone not in the thread", async () => {
    readers = ["author", "me"];
    await record({}, ["author", "me"]);
    const follow = (await import("#core/server/api/org/threads/follow.post")).default as any;
    const body = { orgId: "o1", target_collection: "hoa_requests", target_id: "r1" };
    await follow(ev({ ...body, muted: true }));
    expect(row("me")).toMatchObject({ muted: true, unread: false });
    await follow(ev({ ...body, muted: false }));
    expect(row("me")!.muted).toBe(false);
    await expect(follow(ev({ ...body, target_id: "zzz", muted: true }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(follow(ev({ ...body }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("inbox answers rows newest first with muted last, the channels appended, and the unread count", async () => {
    vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
    const inbox = (await import("#core/server/api/org/inbox.get")).default as any;
    // The in-memory store ignores `fields`, so hand back the shapes the real read nests.
    follows.push(
      { id: "a", user: "me", organization: "o1", unread: true, muted: false, last_activity_at: "2026-12-01T00:00:00Z", last_actor: { first_name: "Dana", last_name: "Lee" }, thread: { target_collection: "hoa_requests", target_id: "r1", title: "Roof" } },
      { id: "b", user: "me", organization: "o1", unread: true, muted: true, last_activity_at: "2026-12-05T00:00:00Z", last_actor: { id: "me", first_name: "Me", last_name: "Self" }, thread: { target_collection: "hoa_polls", target_id: "p1", title: "Pool" } }
    );
    channelRows.push(
      { notifications_enabled: true, channel: { id: "c1", name: "Board", slug: "board", is_dm: false, date_updated: "2026-12-10T00:00:00Z" } },
      { notifications_enabled: true, channel: { id: "c2", name: "Ana", slug: "dm-a-b", is_dm: true, date_updated: "2026-12-02T00:00:00Z" } }
    );
    const out = await inbox(ev({ orgId: "o1" }));
    expect(out.rows.map((r: Row) => r.id)).toEqual(["channel:c1", "channel:c2", "follow:a", "follow:b"]);
    expect(out.rows[2]).toMatchObject({ title: "Roof", path: "/requests/r1", actor: "Dana Lee", unread: true, kind: "record" });
    expect(out.rows[1].kind).toBe("dm");
    expect(out.rows[3].actor).toBe("You"); // my own reply was the last
    expect(out.unread).toBe(2); // Board (2 unread) and the Roof row; the muted row does not count
  });

  it("a row whose newest comment mentioned me says so", async () => {
    const inbox = (await import("#core/server/api/org/inbox.get")).default as any;
    follows.push({ id: "m", user: "me", organization: "o1", unread: true, muted: false, mentioned: true, last_activity_at: "2026-12-01T00:00:00Z", last_actor: { first_name: "Dana", last_name: "Lee" }, thread: { target_collection: "hoa_requests", target_id: "r1", title: "Roof" } });
    const out = await inbox(ev({ orgId: "o1" }));
    expect(out.rows.find((r: Row) => r.id === "follow:m")).toMatchObject({ mentioned: true, actor: "Dana Lee" });
  });

  it("a project's row opens the resident project page, which sends staff on to theirs", async () => {
    const inbox = (await import("#core/server/api/org/inbox.get")).default as any;
    follows.push({ id: "p", user: "me", organization: "o1", unread: true, muted: false, last_activity_at: "2026-12-01T00:00:00Z", last_actor: { first_name: "Dana", last_name: "Lee" }, thread: { target_collection: "hoa_projects", target_id: "pr1", title: "Repaving" } });
    const out = await inbox(ev({ orgId: "o1" }));
    expect(out.rows.find((r: Row) => r.id === "follow:p")?.path).toBe("/projects/pr1");
  });
});
