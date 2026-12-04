/**
 * A community's idea categories (docs/spec-ideas.md, "The records" ›
 * hoa_idea_categories; Decided 7): seeded once on first read, even under two
 * concurrent first reads; edited only by whoever runs ideas; a category in use
 * is archived, never deleted; an archived one is not offered for a new idea
 * but stays on old ones; another community's category is refused on create.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";
import { DEFAULT_IDEA_CATEGORIES } from "#core/shared/ideas/categories";
import { categorySeedName } from "#core/shared/ideas/records";
import { ideaCategorySeedId } from "#core/server/utils/idea-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => ({ status: "active", restricted: false }) }));

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let fixture: ReturnType<typeof stubIdeaGlobals>;
let list: Handler, add: Handler, patch: Handler, remove: Handler, order: Handler, createIdea: Handler, patchIdea: Handler;

beforeAll(async () => {
  fixture = stubIdeaGlobals(state);
  list = (await import("#core/server/api/org/ideas/categories/index.get")).default as Handler;
  add = (await import("#core/server/api/org/ideas/categories/index.post")).default as Handler;
  patch = (await import("#core/server/api/org/ideas/categories/[id].patch")).default as Handler;
  remove = (await import("#core/server/api/org/ideas/categories/[id].delete")).default as Handler;
  order = (await import("#core/server/api/org/ideas/categories/order.put")).default as Handler;
  createIdea = (await import("#core/server/api/org/ideas/index.post")).default as Handler;
  patchIdea = (await import("#core/server/api/org/ideas/[id].patch")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.admin;
  state.requests = [];
  fixture.resetRateLimit();
});

const mine = () => state.db.hoa_idea_categories!.filter((c) => c.organization === ORG);
const emptyCategories = () => {
  state.db.hoa_idea_categories = state.db.hoa_idea_categories!.filter((c) => c.organization !== ORG);
  state.db.hoa_ideas = state.db.hoa_ideas!.filter((i) => i.organization !== ORG);
};

describe("GET /categories: the seed", () => {
  it("a community with none gets the defaults, with the deterministic ids, in order", async () => {
    emptyCategories();
    state.who = WHO.tenant;
    const res = await list(ev({ query: { orgId: ORG } }));
    expect(res.categories.map((c: any) => c.label)).toEqual(DEFAULT_IDEA_CATEGORIES.map((c) => c.label));
    expect(res.categories.map((c: any) => c.id)).toEqual(DEFAULT_IDEA_CATEGORIES.map((c) => ideaCategorySeedId(categorySeedName(ORG, c.key))));
    expect(res.offered).toHaveLength(DEFAULT_IDEA_CATEGORIES.length);
    expect(res.canEdit).toBe(false);
    expect(mine()).toHaveLength(DEFAULT_IDEA_CATEGORIES.length);
  });

  it("two first reads at once write one set", async () => {
    emptyCategories();
    const [a, b] = await Promise.all([list(ev({ query: { orgId: ORG } })), list(ev({ query: { orgId: ORG } }))]);
    expect(mine()).toHaveLength(DEFAULT_IDEA_CATEGORIES.length);
    expect(a.categories.map((c: any) => c.id)).toEqual(b.categories.map((c: any) => c.id));
  });

  it("a community with categories, archived ones included, is not seeded again", async () => {
    const res = await list(ev({ query: { orgId: ORG } }));
    expect(res.categories.map((c: any) => c.label)).toEqual(["Amenities", "Parking"]);
    expect(res.offered).toEqual(["c-amen"]);
    expect(res.canEdit).toBe(true);
  });

  it("is one request with the role context when nothing needs seeding", async () => {
    await list(ev({ query: { orgId: ORG } }));
    expect(state.requests).toEqual(["batch+context"]);
  });

  it("refuses a pending member, an outsider and no session", async () => {
    for (const who of [WHO.pending, WHO.outsider]) {
      state.who = who;
      await expect(list(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.nobody;
    await expect(list(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 401 });
  });

  it("another community's categories never come back", async () => {
    const res = await list(ev({ query: { orgId: ORG } }));
    expect(res.categories.some((c: any) => c.id === "c-foreign")).toBe(false);
  });
});

describe("editing is for whoever runs ideas", () => {
  it("a member, a tenant and a projects helper are refused every edit", async () => {
    for (const who of [WHO.author, WHO.tenant, WHO.projects]) {
      state.who = who;
      await expect(add(ev({ body: { orgId: ORG, label: "Pets" } }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(patch(ev({ params: { id: "c-amen" }, body: { orgId: ORG, label: "X" } }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(remove(ev({ params: { id: "c-amen" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(order(ev({ body: { orgId: ORG, ids: ["c-old", "c-amen"] } }))).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(mine().map((c) => c.label)).toEqual(["Amenities", "Parking"]);
  });

  it("admin, board and a feedback manager add a category at the end", async () => {
    for (const [i, who] of [WHO.admin, WHO.board, WHO.manager].entries()) {
      state.who = who;
      const res = await add(ev({ body: { orgId: ORG, label: `  Pets   ${i} ` } }));
      expect(res.category).toMatchObject({ label: `Pets ${i}`, sort: 3 + i, archived: false });
    }
  });

  it("adding to a community that has none seeds the defaults first", async () => {
    emptyCategories();
    await add(ev({ body: { orgId: ORG, label: "Pets" } }));
    expect(mine()).toHaveLength(DEFAULT_IDEA_CATEGORIES.length + 1);
  });

  it("refuses a duplicate label, archived ones and case included, an empty one and a long one", async () => {
    await expect(add(ev({ body: { orgId: ORG, label: "parking" } }))).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate" } });
    await expect(add(ev({ body: { orgId: ORG, label: "  " } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "empty" } });
    await expect(add(ev({ body: { orgId: ORG, label: "x".repeat(61) } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_long" } });
  });

  it("refuses a 21st active category, and unarchiving one past 20", async () => {
    for (let i = 0; i < 19; i++) state.db.hoa_idea_categories!.push({ id: `c-x${i}`, organization: ORG, label: `Cat ${i}`, sort: 10 + i, archived: false });
    await expect(add(ev({ body: { orgId: ORG, label: "One more" } }))).rejects.toMatchObject({ statusCode: 409, data: { reason: "too_many" } });
    await expect(patch(ev({ params: { id: "c-old" }, body: { orgId: ORG, archived: false } }))).rejects.toMatchObject({ statusCode: 409, data: { reason: "too_many" } });
  });

  it("renames (its own label in another case is fine), archives and unarchives", async () => {
    expect((await patch(ev({ params: { id: "c-amen" }, body: { orgId: ORG, label: "AMENITIES" } }))).category.label).toBe("AMENITIES");
    await expect(patch(ev({ params: { id: "c-amen" }, body: { orgId: ORG, label: "Parking" } }))).rejects.toMatchObject({ statusCode: 409 });
    expect((await patch(ev({ params: { id: "c-amen" }, body: { orgId: ORG, archived: true } }))).category.archived).toBe(true);
    expect((await patch(ev({ params: { id: "c-old" }, body: { orgId: ORG, archived: false } }))).category.archived).toBe(false);
    expect(mine().map((c) => [c.label, c.archived])).toEqual([["AMENITIES", true], ["Parking", false]]);
  });

  it("another community's category is a 404", async () => {
    await expect(patch(ev({ params: { id: "c-foreign" }, body: { orgId: ORG, label: "Mine now" } }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(remove(ev({ params: { id: "c-foreign" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.hoa_idea_categories!.find((c) => c.id === "c-foreign")!.label).toBe("Theirs");
  });
});

describe("delete or archive", () => {
  it("a category any idea uses is refused with 409 in_use and kept", async () => {
    await expect(remove(ev({ params: { id: "c-amen" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409, data: { reason: "in_use" } });
    // In use by an archived category's idea too (i-anon is filed under Parking).
    await expect(remove(ev({ params: { id: "c-old" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409 });
    expect(mine()).toHaveLength(2);
  });

  it("a hidden idea counts as a use", async () => {
    state.db.hoa_ideas!.find((i) => i.id === "i-hidden")!.category = "c-new";
    state.db.hoa_idea_categories!.push({ id: "c-new", organization: ORG, label: "New", sort: 3, archived: false });
    await expect(remove(ev({ params: { id: "c-new" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409 });
  });

  it("an unused category is deleted", async () => {
    state.db.hoa_idea_categories!.push({ id: "c-new", organization: ORG, label: "New", sort: 3, archived: false });
    expect(await remove(ev({ params: { id: "c-new" }, query: { orgId: ORG } }))).toEqual({ deleted: "c-new" });
    expect(mine().map((c) => c.id)).toEqual(["c-amen", "c-old"]);
  });
});

describe("PUT /categories/order", () => {
  it("writes only the rows whose place changed", async () => {
    state.db.hoa_idea_categories!.push({ id: "c-new", organization: ORG, label: "New", sort: 3, archived: false });
    await order(ev({ body: { orgId: ORG, ids: ["c-old", "c-amen", "c-new"] } }));
    expect(mine().map((c) => [c.id, c.sort])).toEqual([["c-amen", 2], ["c-old", 1], ["c-new", 3]]);
  });

  it("refuses an order that misses one, repeats one, or names another community's", async () => {
    for (const ids of [["c-amen"], ["c-amen", "c-amen"], ["c-amen", "c-foreign"], "c-amen"]) {
      await expect(order(ev({ body: { orgId: ORG, ids } }))).rejects.toMatchObject({ statusCode: 400 });
    }
  });
});

describe("a category on an idea", () => {
  it("an archived category is not offered for a new idea; another community's is refused", async () => {
    state.who = WHO.tenant;
    await expect(createIdea(ev({ body: { orgId: ORG, title: "T", body: "B", category: "c-old" } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "category" } });
    await expect(createIdea(ev({ body: { orgId: ORG, title: "T", body: "B", category: "c-foreign" } }))).rejects.toMatchObject({ statusCode: 400, data: { reason: "category" } });
    const ok = await createIdea(ev({ body: { orgId: ORG, title: "T", body: "B", category: "c-amen" } }));
    expect(ok.idea.category).toMatchObject({ id: "c-amen", label: "Amenities" });
  });

  it("an idea already filed under an archived category keeps it and shows it", async () => {
    // A runner may set any idea's category; i-anon is under the archived Parking.
    state.who = WHO.board;
    const kept = await patchIdea(ev({ params: { id: "i-anon" }, body: { orgId: ORG, category: "c-old" } }));
    expect(kept.idea.category).toMatchObject({ id: "c-old", label: "Parking", archived: true });
    // …but cannot file another idea there.
    await expect(patchIdea(ev({ params: { id: "i-named" }, body: { orgId: ORG, category: "c-old" } }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(patchIdea(ev({ params: { id: "i-named" }, body: { orgId: ORG, category: "c-foreign" } }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("another community's request never reaches these categories", async () => {
    state.who = WHO.admin;
    const res = await list(ev({ query: { orgId: OTHER } })).catch((e) => e);
    // The admin is not a member of the other community: refused there.
    expect(res).toMatchObject({ statusCode: 403 });
  });
});
