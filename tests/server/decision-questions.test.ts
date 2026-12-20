/**
 * Questions on an option (docs/spec-decision-track.md, slice 4): asked by a
 * member, answered by whoever runs decisions, shown to everyone once answered,
 * and kept out of the decision's own thread.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { optionQuestionsFor, questionHtml, removedOptionQuestions } from "#core/shared/decisions/questions";
import { mayReadComment } from "#core/server/utils/comment-access";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());
const created: any[] = [];
vi.mock("#core/server/utils/create-as", () => ({
  createAs: async (_c: string, data: any, userId: string) => {
    const row = { id: `q${created.length + 1}`, ...data, user_created: { id: userId } };
    created.push(row);
    state.db.hoa_comments!.push(row);
    return row;
  },
}));
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => {} }));

const state: DecisionState = { who: WHO.ownerA, db: decisionsDb(), notified: [] };
type Handler = (e: any) => Promise<any>;
let get: Handler;
let thread: Handler;
let post: Handler;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  get = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
  thread = (await import("#core/server/api/org/polls/[id]/comments.get")).default as Handler;
  post = (await import("#core/server/api/org/polls/[id]/comments.post")).default as Handler;
});
beforeEach(() => {
  state.db = decisionsDb();
  state.db.hoa_comments = [];
  created.length = 0;
});

const as = (who: Who) => {
  state.who = who;
};
const send = (who: Who, body: Record<string, unknown>, id = "poll") => {
  as(who);
  return post(ev({ params: { id }, body: { orgId: ORG, body: "<p>Does it fade?</p>", ...body } }));
};
const questions = async (who: Who) => {
  as(who);
  return (await get(ev({ params: { id: "poll" }, query: { orgId: ORG } }))).questions;
};
const refused = async (p: Promise<unknown>) => p.then(() => 200, (e: any) => e.statusCode);

describe("questions on an option", () => {
  it("waits for its asker and whoever runs it, then shows to everyone once answered", async () => {
    const { comment } = await send(WHO.ownerA, { optionId: "a" });
    expect(comment.option_id).toBe("a");
    expect(await questions(WHO.ownerA)).toMatchObject([{ optionKey: "a", answers: [] }]);
    expect(await questions(WHO.admin)).toHaveLength(1);
    expect(await questions(WHO.tenant)).toEqual([]);

    await send(WHO.admin, { optionId: "a", parentComment: comment.id, body: "<p>No.</p>" });
    expect(await questions(WHO.tenant)).toMatchObject([{ optionKey: "a", answers: [{ body: "<p>No.</p>" }] }]);

    as(WHO.tenant);
    expect((await thread(ev({ params: { id: "poll" }, query: { orgId: ORG } }))).comments).toEqual([]);
  });

  it("only whoever runs decisions answers, with or without saying which option", async () => {
    const { comment } = await send(WHO.ownerA, { optionId: "a" });
    expect(await refused(send(WHO.ownerB, { parentComment: comment.id }))).toBe(403);
    expect(await refused(send(WHO.ownerB, { optionId: "a", parentComment: comment.id }))).toBe(403);
    expect(await refused(send(WHO.admin, { optionId: "b", parentComment: comment.id }))).toBe(400);
  });

  it("refuses an option that is not there, a closed decision and an internal note", async () => {
    expect(await refused(send(WHO.ownerA, { optionId: "zz" }))).toBe(400);
    expect(await refused(send(WHO.ownerA, { optionId: "a" }, "closed"))).toBe(409);
    expect(await refused(send(WHO.admin, { optionId: "a", isInternal: true }))).toBe(400);
    expect(created).toEqual([]);
  });

  it("is not read by another member through a notification until it is a reply", () => {
    const context = { active: true, hats: {}, areas: {}, residency: "owner" } as any;
    const target = { kind: "poll", status: "open", target_audience: "all" };
    const question = { target_collection: "hoa_polls", option_id: "a", user_created: "uA" };
    expect(mayReadComment(question, target, { userId: "uB", context })).toBe(false);
    expect(mayReadComment(question, target, { userId: "uA", context })).toBe(true);
    expect(mayReadComment({ ...question, parent_comment: "q1" }, target, { userId: "uB", context })).toBe(true);
  });

  it("outlives its option: still read, grouped as removed, and still answered", async () => {
    const { comment } = await send(WHO.ownerA, { optionId: "a" });
    state.db.hoa_poll_options = state.db.hoa_poll_options!.filter((o: any) => o.key !== "a");
    const mine = await questions(WHO.ownerA);
    expect(mine).toMatchObject([{ optionKey: "a" }]);
    expect(removedOptionQuestions(mine, ["b"])).toMatchObject([{ optionKey: "a", questions: [{ id: comment.id }] }]);
    expect(removedOptionQuestions(mine, ["a", "b"])).toEqual([]);
    expect(await refused(send(WHO.ownerA, { optionId: "a" }))).toBe(400);
    expect(await refused(send(WHO.admin, { optionId: "a", parentComment: comment.id, body: "<p>Dropped.</p>" }))).toBe(200);
    expect(await questions(WHO.tenant)).toMatchObject([{ optionKey: "a", answers: [{ body: "<p>Dropped.</p>" }] }]);
  });

  it("keeps what was typed as text", () => {
    expect(questionHtml(" a <b> & c\nd ")).toBe("<p>a &lt;b&gt; &amp; c<br>d</p>");
    const [q] = optionQuestionsFor([{ id: "1", option_id: "a", body: '<p onclick="x()">hi</p><script>x()</script>' }], { runs: true }, "u");
    expect(q!.body).toBe("<p>hi</p>");
  });
});
