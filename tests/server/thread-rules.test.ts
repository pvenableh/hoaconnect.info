import { describe, it, expect } from "vitest";
import { actorLabel, followKey, inboxUnread, planFollows, sortInbox, threadKey, threadTitle, type InboxRow } from "#core/shared/threads/rules";

describe("keys", () => {
  it("builds the unique strings S.1 declared", () => {
    expect(threadKey("o1", "hoa_requests", "r9")).toBe("o1|hoa_requests|r9");
    expect(followKey("t1", "u1")).toBe("t1|u1");
  });
});

describe("threadTitle", () => {
  it.each([
    ["  Roof   repair ", "Roof repair"],
    ["", "Untitled"],
    [null, "Untitled"],
    [42, "Untitled"],
  ])("%j -> %s", (input, out) => expect(threadTitle(input)).toBe(out));
  it("caps a long name", () => expect(threadTitle("x".repeat(500))).toHaveLength(200));
});

describe("planFollows", () => {
  const A = "author";
  it("a first comment: the author and the involved get rows, only the others turn unread", () => {
    const p = planFollows({ existing: [], involved: [A, "sub", "asg"], readers: [A, "sub", "asg"], authorId: A });
    expect(p.create.sort()).toEqual(["asg", A, "sub"]);
    expect(p.unread.sort()).toEqual(["asg", "sub"]);
    expect(p.author).toBe(A);
  });
  it("a reply: existing rows are not created again", () => {
    const p = planFollows({ existing: [{ user: A }, { user: "b" }], involved: [A, "b"], readers: [A, "b"], authorId: "b" });
    expect(p.create).toEqual([]);
    expect(p.unread).toEqual([A]);
    expect(p.author).toBe("b");
  });
  it("a mention: someone with no row who is mentioned gets one and turns unread", () => {
    const p = planFollows({ existing: [{ user: A }], involved: [A, "named"], readers: [A, "named"], authorId: A });
    expect(p.create).toEqual(["named"]);
    expect(p.unread).toEqual(["named"]);
  });
  it("an internal note reaches staff rows only: a member who cannot read it gets no row and stays read", () => {
    const p = planFollows({ existing: [{ user: "member" }, { user: "staff" }], involved: [A, "member", "staff", "staff2"], readers: [A, "staff", "staff2"], authorId: A });
    expect(p.create.sort()).toEqual([A, "staff2"]);
    expect(p.unread.sort()).toEqual(["staff", "staff2"]);
  });
  it("a muted row stays read", () => {
    const p = planFollows({ existing: [{ user: "m", muted: true }, { user: "n", muted: false }], involved: [A], readers: [A, "m", "n"], authorId: A });
    expect(p.unread).toEqual(["n"]);
  });
  it("the author's own row is stamped and never marked unread", () => {
    const p = planFollows({ existing: [{ user: A }], involved: [A], readers: [A], authorId: A });
    expect(p.unread).toEqual([]);
    expect(p.author).toBe(A);
  });
  it("a reader who lost access keeps their row but is not marked", () => {
    const p = planFollows({ existing: [{ user: "gone" }], involved: [A, "gone"], readers: [A], authorId: A });
    expect(p.create).toEqual([A]);
    expect(p.unread).toEqual([]);
  });
  it("an author who may not read their own comment gets no stamp", () => {
    expect(planFollows({ existing: [], involved: [A], readers: [], authorId: A }).author).toBeNull();
  });
});

describe("inbox rows", () => {
  const row = (id: string, at: string | null, over: Partial<InboxRow> = {}): InboxRow => ({
    id, kind: "record", collection: "hoa_requests", title: id, path: null, actor: null, at, unread: false, muted: false, ...over,
  });
  it("sorts newest first with muted rows last", () => {
    const out = sortInbox([row("old", "2026-01-01T00:00:00Z"), row("mute", "2026-03-01T00:00:00Z", { muted: true }), row("new", "2026-02-01T00:00:00Z")]);
    expect(out.map((r) => r.id)).toEqual(["new", "old", "mute"]);
  });
  it("counts unread rows that are not muted", () => {
    expect(inboxUnread([row("a", null, { unread: true }), row("b", null, { unread: true, muted: true }), row("c", null)])).toBe(1);
  });
  it("names the actor", () => {
    expect(actorLabel({ first_name: "Dana", last_name: "Lee" })).toBe("Dana Lee");
    expect(actorLabel(null)).toBeNull();
  });
});
