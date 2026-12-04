/**
 * Supporting an idea (docs/spec-ideas.md, "Who sees what" › Supports;
 * Decided 3): idempotent by the UUIDv5 of (idea, member), `support_count`
 * kept, no self-support, refused once the board has decided the idea and on a
 * hidden one; withdrawable under the same rule; who supports is for whoever
 * runs ideas only. Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";
import { ideaSupportId } from "#core/server/utils/idea-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => ({ status: "active", restricted: false }) }));

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.tenant, db: ideasDb(), storage: {}, requests: [] };
let give: Handler, withdraw: Handler, supporters: Handler, getOne: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  give = (await import("#core/server/api/org/ideas/[id]/support.post")).default as Handler;
  withdraw = (await import("#core/server/api/org/ideas/[id]/support.delete")).default as Handler;
  supporters = (await import("#core/server/api/org/ideas/[id]/supporters.get")).default as Handler;
  getOne = (await import("#core/server/api/org/ideas/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.tenant;
  state.requests = [];
});

const post = (id: string) => give(ev({ params: { id }, body: { orgId: ORG } }));
const del = (id: string) => withdraw(ev({ params: { id }, query: { orgId: ORG } }));
const rowsOf = (id: string) => state.db.hoa_idea_supports!.filter((s) => s.idea === id);
const countOf = (id: string) => state.db.hoa_ideas!.find((i) => i.id === id)!.support_count;

describe("POST /:id/support", () => {
  it("supports once, with the deterministic id, the member and the account, and keeps the count", async () => {
    expect(await post("i-named")).toEqual({ supported: true, supportCount: 1 });
    expect(rowsOf("i-named")).toEqual([expect.objectContaining({ id: ideaSupportId("i-named", "mT"), member: "mT", user: "uT", organization: ORG })]);
    expect(countOf("i-named")).toBe(1);
  });

  it("is idempotent: again, and two clicks at once, still one row and one in the count", async () => {
    await post("i-named");
    expect(await post("i-named")).toEqual({ supported: true, supportCount: 1 });
    state.db = ideasDb();
    const both = await Promise.all([post("i-named"), post("i-named")]);
    expect(both.map((b) => b.supportCount)).toEqual([1, 1]);
    expect(rowsOf("i-named")).toHaveLength(1);
    expect(countOf("i-named")).toBe(1);
  });

  it("counts every member's support, and puts a drifted count right", async () => {
    state.db.hoa_ideas!.find((i) => i.id === "i-anon")!.support_count = 7; // drifted
    expect((await post("i-anon")).supportCount).toBe(2);
    state.who = WHO.board;
    expect((await post("i-anon")).supportCount).toBe(3);
    expect(countOf("i-anon")).toBe(3);
  });

  it("no self-support", async () => {
    state.who = WHO.author;
    await expect(post("i-named")).rejects.toMatchObject({ statusCode: 403, data: { reason: "own_idea" } });
    expect(rowsOf("i-named")).toHaveLength(0);
  });

  it("refused once approved (and declined or done), and on a hidden idea, even for a runner", async () => {
    await expect(post("i-approved")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_open" } });
    for (const status of ["declined", "done"]) {
      state.db.hoa_ideas!.find((i) => i.id === "i-named")!.status = status;
      await expect(post("i-named")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_open" } });
    }
    state.who = WHO.admin;
    await expect(post("i-hidden")).rejects.toMatchObject({ statusCode: 409, data: { reason: "hidden" } });
    // A member who may not see the hidden idea gets a 404, as for any idea they cannot see.
    state.who = WHO.tenant;
    await expect(post("i-hidden")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("open while submitted, under review and voting", async () => {
    for (const status of ["submitted", "under_review", "voting"]) {
      state.db = ideasDb();
      state.db.hoa_ideas!.find((i) => i.id === "i-named")!.status = status;
      await expect(post("i-named")).resolves.toMatchObject({ supported: true });
    }
  });

  it("refused to a pending member, an outsider and another community's idea", async () => {
    state.who = WHO.pending;
    await expect(post("i-named")).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.outsider;
    await expect(post("i-named")).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.tenant;
    await expect(post("i-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("the detail then says the caller supports it", async () => {
    await post("i-named");
    const res = await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(res.idea).toMatchObject({ supported: true, supportCount: 1 });
    expect(res.can).toMatchObject({ canSupport: false, canWithdraw: true });
  });
});

describe("DELETE /:id/support", () => {
  it("withdraws and keeps the count; withdrawing again answers the same", async () => {
    state.who = WHO.ownerB;
    expect(await del("i-anon")).toEqual({ supported: false, supportCount: 0 });
    expect(rowsOf("i-anon")).toHaveLength(0);
    expect(countOf("i-anon")).toBe(0);
    expect(await del("i-anon")).toEqual({ supported: false, supportCount: 0 });
  });

  it("support again after withdrawing", async () => {
    state.who = WHO.ownerB;
    await del("i-anon");
    expect((await post("i-anon")).supportCount).toBe(1);
  });

  it("refused once the board decided: the count an outcome was recorded with stays put", async () => {
    state.db.hoa_idea_supports!.push({ id: "s-2", idea: "i-approved", organization: ORG, member: "mT", user: "uT" });
    await expect(del("i-approved")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_open" } });
    expect(rowsOf("i-approved")).toHaveLength(1);
  });
});

describe("GET /:id/supporters", () => {
  it("names and dates, oldest first, for whoever runs ideas", async () => {
    state.db.hoa_idea_supports!.push({ id: "s-2", idea: "i-anon", organization: ORG, member: "mT", user: "uT", date_created: "2026-11-04T09:00:00.000Z" });
    for (const who of [WHO.admin, WHO.board, WHO.manager]) {
      state.who = who;
      expect((await supporters(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).supporters).toEqual([
        { memberId: "mB", userId: "uB", name: "Bo Bell", at: "2026-11-03T12:00:00.000Z" },
        { memberId: "mT", userId: "uT", name: "Ty Tran", at: "2026-11-04T09:00:00.000Z" },
      ]);
    }
  });

  it("never for a member, the author or a projects helper", async () => {
    for (const who of [WHO.tenant, WHO.author, WHO.ownerB, WHO.projects]) {
      state.who = who;
      await expect(supporters(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("the list and the detail carry only the count, never a name", async () => {
    const res = await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
    expect(JSON.stringify(res)).not.toMatch(/Bo Bell|"mB"|"uB"/);
  });
});
