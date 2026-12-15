/**
 * Comments on a decision (docs/spec-decisions.md, "Pages"): the thread is the
 * decision's audience's, read and written through /api/org/polls/:id/comments.
 * A member who may not see the decision (a draft, an audience that does not
 * reach them, another community's) gets a 404; members who see it comment;
 * internal notes are for whoever runs decisions, and only they read them.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { getCommentCapability } from "#core/app/config/commentCapabilities";
import { COMMENT_ROUTES } from "#core/app/composables/useComments";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const created: any[] = [];
let postingPaused = false;
vi.mock("#core/server/utils/create-as", () => ({
  createAs: async (collection: string, data: any, userId: string) => {
    const row = { id: `c${created.length + 100}`, ...data, user_created: { id: userId } };
    created.push({ collection, row });
    return row;
  },
}));
vi.mock("#core/server/utils/member-restrictions", () => ({
  requireCanPost: async () => {
    if (postingPaused) throw Object.assign(new Error("paused"), { statusCode: 403 });
  },
}));

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };
type Handler = (e: any) => Promise<any>;
let get: Handler;
let post: Handler;

const comment = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  status: "published",
  organization: ORG,
  target_collection: "hoa_polls",
  target_id: "poll",
  body: `<p>${id}</p>`,
  is_internal: false,
  is_hidden: false,
  user_created: { id: "uB" },
  date_created: "2026-12-01T00:00:00Z",
  ...over,
});

beforeAll(async () => {
  await stubDecisionGlobals(state);
  get = (await import("#core/server/api/org/polls/[id]/comments.get")).default as Handler;
  post = (await import("#core/server/api/org/polls/[id]/comments.post")).default as Handler;
});

beforeEach(() => {
  state.db = decisionsDb();
  state.db.hoa_comments = [
    comment("public"),
    comment("note", { is_internal: true }),
    comment("hidden-theirs", { is_hidden: true }),
    comment("hidden-mine", { is_hidden: true, user_created: { id: "uA" } }),
    comment("other-poll", { target_id: "ballot" }),
  ];
  state.notified = [];
  created.length = 0;
  postingPaused = false;
});

const as = (who: Who) => {
  state.who = who;
};
const read = async (id: string) => (await get(ev({ params: { id }, query: { orgId: ORG } }))).comments.map((c: any) => c.id);
const write = (id: string, body: Record<string, unknown>) => post(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e: any) {
    return e.statusCode;
  }
};

describe("the capability and the route", () => {
  it("members comment and react on a decision; internal notes are the board's", () => {
    expect(getCommentCapability("hoa_polls")).toEqual({ comment: "member", react: "member", internal: "board" });
  });
  it("reads and writes a decision's thread through its route", () => {
    expect(COMMENT_ROUTES.hoa_polls?.("p 1")).toBe("/api/org/polls/p%201/comments");
  });
});

describe("GET /api/org/polls/:id/comments", () => {
  it("gives a member the public thread and their own hidden comment, never an internal note", async () => {
    as(WHO.ownerA);
    expect(await read("poll")).toEqual(["public", "hidden-mine"]);
  });

  it("gives whoever runs decisions every comment", async () => {
    for (const who of [WHO.board, WHO.admin, WHO.manager]) {
      as(who);
      expect(await read("poll")).toEqual(["public", "note", "hidden-theirs", "hidden-mine"]);
    }
  });

  it("is a 404 for a decision the caller may not see", async () => {
    as(WHO.tenant);
    expect(await status(read("owners"))).toBe(404); // the audience does not reach a tenant
    expect(await status(read("ballot"))).toBe(404); // a ballot's audience is owners
    as(WHO.ownerA);
    expect(await status(read("draft"))).toBe(404);
    expect(await status(read("foreign"))).toBe(404);
    expect(await status(read("nope"))).toBe(404);
  });

  it("is a 403 for someone with no membership here", async () => {
    as(WHO.outsider);
    expect(await status(read("poll"))).toBe(403);
  });

  it("lets whoever runs decisions read a draft's thread", async () => {
    as(WHO.admin);
    expect(await status(read("draft"))).toBe(200);
  });
});

describe("POST /api/org/polls/:id/comments", () => {
  it("stores clean HTML, and refuses a comment with nothing left of it", async () => {
    as(WHO.ownerA);
    expect((await write("poll", { body: '<p onclick="x()">Hi</p><script>x()</script>' })).comment.body).toBe("<p>Hi</p>");
    expect(await status(write("poll", { body: "<script>x()</script>" }))).toBe(400);
  });

  it("writes a member's comment on a decision they see, authored as them", async () => {
    as(WHO.ownerA);
    const { comment: c } = await write("poll", { body: "<p>Hello</p>" });
    expect(c).toMatchObject({ target_collection: "hoa_polls", target_id: "poll", organization: ORG, is_internal: false, user_created: { id: "uA" } });
    expect(created).toHaveLength(1);
  });

  it("refuses a decision the caller may not see, before writing anything", async () => {
    as(WHO.tenant);
    expect(await status(write("owners", { body: "<p>x</p>" }))).toBe(404);
    as(WHO.ownerA);
    expect(await status(write("draft", { body: "<p>x</p>" }))).toBe(404);
    expect(created).toHaveLength(0);
  });

  it("keeps internal notes for whoever runs decisions", async () => {
    as(WHO.ownerA);
    expect(await status(write("poll", { body: "<p>x</p>", isInternal: true }))).toBe(403);
    as(WHO.board);
    const { comment: c } = await write("poll", { body: "<p>x</p>", isInternal: true });
    expect(c.is_internal).toBe(true);
  });

  it("refuses a blank comment, a reply to another decision's comment, and a paused poster", async () => {
    as(WHO.ownerA);
    expect(await status(write("poll", { body: "<p> </p>" }))).toBe(400);
    expect(await status(write("poll", { body: "<p>x</p>", parentComment: "other-poll" }))).toBe(400);
    expect(await status(write("poll", { body: "<p>x</p>", parentComment: "public" }))).toBe(200);
    postingPaused = true;
    expect(await status(write("poll", { body: "<p>x</p>" }))).toBe(403);
  });
});
