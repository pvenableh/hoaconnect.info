/**
 * The idea routes (docs/spec-ideas.md, "Routes" and "Who sees what"):
 * 401/403/404; create and the rate limit; the list's filters and sorts; the
 * author's edit window closing on the first support or another's comment;
 * delete with everything that belongs to the idea; and anonymity, which must
 * not leak anywhere: on an anonymous idea, a member who is neither its author
 * nor runs ideas receives no `user_created`, `user_updated`, author name or
 * creation actor, in the list, the detail or the history.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, ORG, OTHER, TOKEN_USER, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
const posting = { restricted: false };
vi.mock("#core/server/utils/member-restrictions", () => ({
  requireCanPost: async () => {
    if (posting.restricted) throw Object.assign(new Error("paused"), { statusCode: 403 });
    return { status: "active", restricted: false };
  },
}));

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let fixture: ReturnType<typeof stubIdeaGlobals>;
let list: Handler, getOne: Handler, create: Handler, patch: Handler, remove: Handler, support: Handler, comment: Handler, thread: Handler;

beforeAll(async () => {
  fixture = stubIdeaGlobals(state);
  list = (await import("#core/server/api/org/ideas/index.get")).default as Handler;
  getOne = (await import("#core/server/api/org/ideas/[id].get")).default as Handler;
  create = (await import("#core/server/api/org/ideas/index.post")).default as Handler;
  patch = (await import("#core/server/api/org/ideas/[id].patch")).default as Handler;
  remove = (await import("#core/server/api/org/ideas/[id].delete")).default as Handler;
  support = (await import("#core/server/api/org/ideas/[id]/support.post")).default as Handler;
  comment = (await import("#core/server/api/org/ideas/[id]/comments.post")).default as Handler;
  thread = (await import("#core/server/api/org/ideas/[id]/comments.get")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.admin;
  state.storage = {};
  state.requests = [];
  posting.restricted = false;
  fixture.resetRateLimit();
});

const as = (who: (typeof WHO)[keyof typeof WHO]) => (state.who = who);
const ids = (res: any) => res.ideas.map((i: any) => i.id);
const MEMBERS_NOT_AUTHOR = { ownerB: WHO.ownerB, tenant: WHO.tenant, projects: WHO.projects };
const RUNNERS = { admin: WHO.admin, board: WHO.board, manager: WHO.manager };

/** Every key and value in `x`, deep, as one string: a leak shows up in it. */
const flat = (x: unknown) => JSON.stringify(x);

describe("who may read", () => {
  it("401 without a session; 403 for an outsider and a pending member", async () => {
    as(WHO.nobody);
    await expect(list(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 401 });
    for (const who of [WHO.outsider, WHO.pending]) {
      as(who);
      await expect(list(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(create(ev({ body: { orgId: ORG, title: "T", body: "B" } }))).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("another community's idea is a 404, even for this community's admin", async () => {
    await expect(getOne(ev({ params: { id: "i-foreign" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(patch(ev({ params: { id: "i-foreign" }, body: { orgId: ORG, category: null } }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(remove(ev({ params: { id: "i-foreign" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    expect(ids(await list(ev({ query: { orgId: ORG } })))).not.toContain("i-foreign");
  });

  it("resolves the community from its slug", async () => {
    as(WHO.tenant);
    expect(ids(await list(ev({ query: { slug: "oak" } })))).toContain("i-named");
  });

  it("a hidden idea: its author and whoever runs ideas, a 404 for anyone else", async () => {
    for (const who of [WHO.author, WHO.tenant]) {
      as(who);
      expect(ids(await list(ev({ query: { orgId: ORG } })))).not.toContain("i-hidden");
      await expect(getOne(ev({ params: { id: "i-hidden" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    }
    as(WHO.ownerB); // its author
    expect(ids(await list(ev({ query: { orgId: ORG } })))).toContain("i-hidden");
    expect((await getOne(ev({ params: { id: "i-hidden" }, query: { orgId: ORG } }))).idea).toMatchObject({ isHidden: true, hiddenReason: "Offensive" });
    for (const who of Object.values(RUNNERS)) {
      as(who);
      expect(ids(await list(ev({ query: { orgId: ORG } })))).toContain("i-hidden");
    }
  });

  it("the list and the detail are each one request with the role context", async () => {
    as(WHO.tenant);
    await list(ev({ query: { orgId: ORG } }));
    expect(state.requests).toEqual(["batch+context"]);
    state.requests = [];
    await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(state.requests).toEqual(["batch+context"]);
  });
});

describe("the list", () => {
  it("newest first by default; most supported; recently updated", async () => {
    expect(ids(await list(ev({ query: { orgId: ORG } })))).toEqual(["i-hidden", "i-anon", "i-named", "i-approved"]);
    expect(ids(await list(ev({ query: { orgId: ORG, sort: "supported" } })))).toEqual(["i-approved", "i-anon", "i-hidden", "i-named"]);
    expect(ids(await list(ev({ query: { orgId: ORG, sort: "updated" } })))).toEqual(["i-approved", "i-anon", "i-hidden", "i-named"]);
    expect((await list(ev({ query: { orgId: ORG, sort: "bogus" } }))).query.sort).toBe("new");
  });

  it("filters by status, category (or none), and mine", async () => {
    expect(ids(await list(ev({ query: { orgId: ORG, status: "approved" } })))).toEqual(["i-approved"]);
    expect(ids(await list(ev({ query: { orgId: ORG, category: "c-amen" } })))).toEqual(["i-named", "i-approved"]);
    expect(ids(await list(ev({ query: { orgId: ORG, category: "none" } })))).toEqual(["i-hidden"]);
    as(WHO.author);
    expect(ids(await list(ev({ query: { orgId: ORG, mine: "1" } })))).toEqual(["i-anon", "i-named"]);
    as(WHO.tenant);
    expect(ids(await list(ev({ query: { orgId: ORG, mine: "1" } })))).toEqual([]);
  });

  it("carries counts, the caller's own support, the category, the cover and the links as allowed", async () => {
    as(WHO.ownerB);
    const res = await list(ev({ query: { orgId: ORG } }));
    const anon = res.ideas.find((i: any) => i.id === "i-anon");
    expect(anon).toMatchObject({ supportCount: 1, supported: true, categoryLabel: "Parking", cover: { id: FILE.anonImg } });
    // A draft decision and a project not shown to members: absent for a member.
    expect(anon.decision).toBeNull();
    expect(anon.project).toBeNull();
    const approved = res.ideas.find((i: any) => i.id === "i-approved");
    expect(approved.decision).toEqual({ id: "dec-open", title: "Open vote", status: "open", kind: "poll" });
    expect(approved.project).toMatchObject({ id: "proj-shown", title: "Garden beds", status: "in_progress" });
    expect(res.viewer).toEqual({ canRun: false, canSubmit: true });
    as(WHO.board);
    const runner = (await list(ev({ query: { orgId: ORG } }))).ideas.find((i: any) => i.id === "i-anon");
    expect(runner.decision).toMatchObject({ id: "dec-draft", status: "draft" });
    expect(runner.project).toMatchObject({ id: "proj-hidden" });
    expect(runner.supported).toBe(false);
  });
});

describe("anonymity does not leak", () => {
  it("in the list: no author, no user_created or user_updated, 'A neighbour', for every member who is not the author", async () => {
    for (const [name, who] of Object.entries(MEMBERS_NOT_AUTHOR)) {
      as(who);
      const anon = (await list(ev({ query: { orgId: ORG } }))).ideas.find((i: any) => i.id === "i-anon");
      expect(anon, name).toMatchObject({ author: null, authorLabel: "A neighbour", authorShown: "anonymous", mine: false });
      expect(Object.keys(anon), name).not.toContain("user_created");
      expect(Object.keys(anon), name).not.toContain("user_updated");
      expect(flat(anon), name).not.toMatch(/uA|Jane|Ames/);
    }
  });

  it("in the detail and its history: the creation actor is gone, the board's own actor stays", async () => {
    for (const [name, who] of Object.entries(MEMBERS_NOT_AUTHOR)) {
      as(who);
      const res = await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
      expect(res.idea, name).toMatchObject({ author: null, authorLabel: "A neighbour" });
      expect(flat(res), name).not.toMatch(/"uA"|Jane|Ames|user_created|user_updated/);
      expect(res.history.map((h: any) => [h.to, h.actor?.id ?? null]), name).toEqual([["submitted", null], ["under_review", "uBd"]]);
    }
  });

  it("whoever runs ideas sees the name, and the author sees themself", async () => {
    for (const [name, who] of Object.entries(RUNNERS)) {
      as(who);
      const res = await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
      expect(res.idea.author, name).toEqual({ id: "uA", name: "Jane Ames", avatar: null });
      expect(res.idea.authorShown, name).toBe("named");
      expect(res.history[0].actor, name).toEqual({ id: "uA", name: "Jane Ames" });
    }
    as(WHO.author);
    const own = await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
    expect(own.idea).toMatchObject({ authorShown: "self", mine: true, author: { id: "uA" } });
  });

  it("a named idea shows its author to every member", async () => {
    as(WHO.tenant);
    const res = await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(res.idea).toMatchObject({ author: { id: "uA", name: "Jane Ames" }, authorLabel: "Jane Ames", authorShown: "named" });
    expect(res.history[0].actor).toEqual({ id: "uA", name: "Jane Ames" });
  });

  it("a new anonymous idea answers its author, and reaches others as 'A neighbour'", async () => {
    as(WHO.author);
    const made = await create(ev({ body: { orgId: ORG, title: "Secret", body: "Shh", isAnonymous: true } }));
    as(WHO.tenant);
    const res = await getOne(ev({ params: { id: made.idea.id }, query: { orgId: ORG } }));
    expect(flat(res)).not.toMatch(/"uA"|Jane|Ames/);
    expect(res.history).toEqual([expect.objectContaining({ from: null, to: "submitted", actor: null })]);
  });
});

describe("POST / (create)", () => {
  it("creates a submitted idea authored as the member, not the token's user, with its creation event", async () => {
    as(WHO.tenant);
    const res = await create(ev({ body: { orgId: ORG, title: "  Dog park  ", body: "Line one\r\nLine two", category: "c-amen" } }));
    expect(res.idea).toMatchObject({ title: "Dog park", body: "Line one\nLine two", status: "submitted", statusText: "New", mine: true, supportCount: 0 });
    const row = state.db.hoa_ideas!.find((i) => i.id === res.idea.id)!;
    expect(row.user_created).toBe("uT");
    expect(row.user_created).not.toBe(TOKEN_USER);
    expect(row).toMatchObject({ organization: ORG, is_anonymous: false, is_hidden: false, category: "c-amen" });
    expect(state.db.hoa_idea_events!.filter((e) => e.idea === res.idea.id)).toEqual([
      expect.objectContaining({ from_status: null, to_status: "submitted", actor: "uT", organization: ORG }),
    ]);
  });

  it("every active member may, a board seat and a manager with no residency too", async () => {
    for (const who of [WHO.ownerB, WHO.tenant, WHO.board, WHO.manager, WHO.projects]) {
      as(who);
      await expect(create(ev({ body: { orgId: ORG, title: "T", body: "B" } }))).resolves.toBeTruthy();
    }
  });

  it("refuses an empty or long title, an empty or long body, and a bad anonymity flag", async () => {
    as(WHO.tenant);
    const bad = [
      { title: "", body: "B" },
      { title: "x".repeat(141), body: "B" },
      { title: "T", body: "  " },
      { title: "T", body: "x".repeat(5001) },
      { title: "T", body: "B", isAnonymous: "yes" },
    ];
    for (const b of bad) await expect(create(ev({ body: { orgId: ORG, ...b } }))).rejects.toMatchObject({ statusCode: 400 });
    expect(state.db.hoa_ideas!.filter((i) => i.user_created === "uT")).toHaveLength(0);
  });

  it("five a day per member: the sixth is a 429, counted from the stored ideas too", async () => {
    as(WHO.tenant);
    for (let i = 0; i < 5; i++) await create(ev({ body: { orgId: ORG, title: `T${i}`, body: "B" } }));
    await expect(create(ev({ body: { orgId: ORG, title: "T6", body: "B" } }))).rejects.toMatchObject({ statusCode: 429, data: { reason: "rate_limited" } });
    // Another member is not held back.
    as(WHO.ownerB);
    await expect(create(ev({ body: { orgId: ORG, title: "Mine", body: "B" } }))).resolves.toBeTruthy();
    // A fresh process (the in-memory limit reset) still counts the day's stored ideas.
    fixture.resetRateLimit();
    as(WHO.tenant);
    await expect(create(ev({ body: { orgId: ORG, title: "T7", body: "B" } }))).rejects.toMatchObject({ statusCode: 429 });
  });

  it("behind the caller's posting pause", async () => {
    as(WHO.tenant);
    posting.restricted = true;
    await expect(create(ev({ body: { orgId: ORG, title: "T", body: "B" } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("PATCH /:id: the author's window", () => {
  it("the author edits title, body, category and anonymity while submitted with no support or others' comments", async () => {
    as(WHO.author);
    const res = await patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, title: "Bike racks (covered)", body: "By the east gate.", category: null, isAnonymous: true } }));
    expect(res.idea).toMatchObject({ title: "Bike racks (covered)", body: "By the east gate.", category: null, categoryLabel: "Other", isAnonymous: true, authorShown: "self" });
    expect(flat(res)).not.toContain("user_updated");
  });

  it("closes on the first support", async () => {
    as(WHO.ownerB);
    await support(ev({ params: { id: "i-named" }, body: { orgId: ORG } }));
    as(WHO.author);
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, title: "New" } }))).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_editable" } });
    const detail = await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(detail.can).toMatchObject({ canEdit: false, canDelete: false, canEditImages: false });
  });

  it("closes on another's comment, but not on the author's own or an internal note", async () => {
    as(WHO.author);
    await comment(ev({ params: { id: "i-named" }, body: { orgId: ORG, body: "<p>Mine</p>" } }));
    as(WHO.board);
    await comment(ev({ params: { id: "i-named" }, body: { orgId: ORG, body: "<p>Board only</p>", isInternal: true } }));
    as(WHO.author);
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can).toMatchObject({ canEdit: true, editableFields: ["title", "body", "category", "is_anonymous"] });
    as(WHO.tenant);
    await comment(ev({ params: { id: "i-named" }, body: { orgId: ORG, body: "<p>Nice</p>" } }));
    as(WHO.author);
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, body: "Changed" } }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it("a member who is not the author edits nothing; a runner only the category", async () => {
    as(WHO.tenant);
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, title: "Mine now" } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.manager);
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, title: "Board's" } }))).rejects.toMatchObject({ statusCode: 403, data: { fields: ["title"] } });
    expect((await patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, category: null } }))).idea.category).toBeNull();
    expect(state.db.hoa_ideas!.find((i) => i.id === "i-named")!.title).toBe("Bike racks");
  });

  it("not once the idea has moved on from submitted", async () => {
    as(WHO.author);
    await expect(patch(ev({ params: { id: "i-anon" }, body: { orgId: ORG, title: "X" } }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses an empty change and bad values", async () => {
    as(WHO.author);
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, title: " " } }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(ev({ params: { id: "i-named" }, body: { orgId: ORG, isAnonymous: 1 } }))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("GET /:id: what the caller may do", () => {
  it("the author of a fresh idea; a runner; a projects helper; another member", async () => {
    as(WHO.author);
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can).toEqual({
      canEdit: true, editableFields: ["title", "body", "category", "is_anonymous"], canEditImages: true, canDelete: true,
      canSupport: false, canWithdraw: false, canReport: false, reported: false, canComment: true, canRun: false, canStartProject: false,
      nextStatuses: [],
    });
    as(WHO.tenant);
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can).toMatchObject({ canEdit: false, canSupport: true, canReport: true, canRun: false });
    as(WHO.ownerB);
    expect((await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).can).toMatchObject({ canSupport: false, canWithdraw: true });
    // Approved: support is closed; starting a project needs running ideas AND project write.
    as(WHO.manager);
    expect((await getOne(ev({ params: { id: "i-approved" }, query: { orgId: ORG } }))).can).toMatchObject({ canRun: true, canStartProject: false, canSupport: false });
    as(WHO.admin);
    expect((await getOne(ev({ params: { id: "i-approved" }, query: { orgId: ORG } }))).can).toMatchObject({ canRun: true, canStartProject: true });
    as(WHO.projects);
    expect((await getOne(ev({ params: { id: "i-approved" }, query: { orgId: ORG } }))).can).toMatchObject({ canRun: false, canStartProject: false });
  });

  it("carries the images in order, the history, and the decision's and project's status", async () => {
    state.db.hoa_ideas_images!.push({ id: "j-9", hoa_ideas_id: "i-anon", directus_files_id: FILE.loose, sort: 0 });
    as(WHO.board);
    const res = await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
    expect(res.images.map((i: any) => i.id)).toEqual([FILE.loose, FILE.anonImg]);
    expect(res.images[0]).toEqual({ id: FILE.loose, type: "image/jpeg", width: 640, height: 480, sort: 0, tone: null });
    expect(res.history.map((h: any) => [h.from, h.to, h.note])).toEqual([[null, "submitted", null], ["submitted", "under_review", "Looking"]]);
    expect(res.idea.decision).toMatchObject({ status: "draft" });
    expect(res.idea.project).toMatchObject({ status: "planning" });
  });
});

describe("DELETE /:id", () => {
  const seedCascade = () => {
    state.db.hoa_idea_reports!.push({ id: "r-1", idea: "i-named", organization: ORG, reporter: "uT", reason: "spam", status: "open" });
    state.db.hoa_comments!.push({ id: "cm-1", organization: ORG, target_collection: "hoa_ideas", target_id: "i-named", status: "published", user_created: "uA", body: "x" });
    state.db.hoa_comments!.push({ id: "cm-2", organization: ORG, target_collection: "hoa_ideas", target_id: "i-anon", status: "published", user_created: "uA", body: "y" });
    state.db.hoa_reactions!.push({ id: "re-1", organization: ORG, target_collection: "hoa_comments", target_id: "cm-1" });
    state.db.hoa_reactions!.push({ id: "re-2", organization: ORG, target_collection: "hoa_comments", target_id: "cm-2" });
  };

  it("the author in the window deletes the idea, its images and their files, reports, events, comments and reactions", async () => {
    seedCascade();
    as(WHO.author);
    const res = await remove(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(res).toMatchObject({ deleted: "i-named", files: 1 });
    expect(state.db.hoa_ideas!.some((i) => i.id === "i-named")).toBe(false);
    expect(state.db.hoa_ideas_images!.some((j) => j.hoa_ideas_id === "i-named")).toBe(false);
    expect(state.db.directus_files!.some((f) => f.id === FILE.namedImg)).toBe(false);
    expect(state.storage[ORG]).toBe(-1000);
    expect(state.db.hoa_idea_reports).toEqual([]);
    expect(state.db.hoa_idea_events!.some((e) => e.idea === "i-named")).toBe(false);
    expect(state.db.hoa_comments!.map((c) => c.id)).toEqual(["cm-2"]);
    expect(state.db.hoa_reactions!.map((r) => r.id)).toEqual(["re-2"]);
    // Another idea's rows are untouched.
    expect(state.db.hoa_idea_events!.filter((e) => e.idea === "i-anon")).toHaveLength(2);
    expect(state.db.directus_files!.some((f) => f.id === FILE.anonImg)).toBe(true);
  });

  it("a runner deletes an idea under review, supports included", async () => {
    as(WHO.manager);
    await remove(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }));
    expect(state.db.hoa_idea_supports).toEqual([]);
    expect(state.db.hoa_ideas!.some((i) => i.id === "i-anon")).toBe(false);
  });

  it("a runner is refused (409, hide instead) once the idea is past review or has a ledger outcome behind it", async () => {
    as(WHO.admin);
    await expect(remove(ev({ params: { id: "i-approved" }, query: { orgId: ORG } }))).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: "on_record" },
      statusMessage: expect.stringMatching(/Hide it instead/),
    });
    // Declined once, then back under review: the decline is in the ledger.
    state.db.hoa_idea_events!.push({ id: "e-9", idea: "i-anon", organization: ORG, from_status: "under_review", to_status: "declined", note: "No", actor: "uBd", at: "2026-11-05T10:00:00.000Z" });
    await expect(remove(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 409 });
    expect((await getOne(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).can.canDelete).toBe(false);
    expect(state.db.hoa_ideas!.filter((i) => i.organization === ORG)).toHaveLength(4);
  });

  it("refused to the author once the idea has support, and to another member", async () => {
    as(WHO.author);
    await expect(remove(ev({ params: { id: "i-anon" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.tenant);
    await expect(remove(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
    expect(state.db.hoa_ideas!.filter((i) => i.organization === ORG)).toHaveLength(4);
  });
});

describe("the thread: GET and POST /:id/comments", () => {
  const read = (id: string) => thread(ev({ params: { id }, query: { orgId: ORG } }));
  const say = (id: string, body: Record<string, unknown>) => comment(ev({ params: { id }, body: { orgId: ORG, ...body } }));

  it("stores clean HTML, and refuses a comment with nothing left of it", async () => {
    as(WHO.tenant);
    const { comment: made } = await say("i-named", { body: '<p onclick="x()">Hi</p><script>x()</script>' });
    expect(state.db.hoa_comments!.find((c) => c.id === made.id)!.body).toBe("<p>Hi</p>");
    await expect(say("i-named", { body: "<script>x()</script>" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("members post, authored as themselves; comment_count counts the public comments", async () => {
    as(WHO.tenant);
    const res = await say("i-named", { body: "<p>Yes please</p>" });
    expect(res.commentCount).toBe(1);
    const row = state.db.hoa_comments!.find((c) => c.id === res.comment.id)!;
    expect(row).toMatchObject({ target_collection: "hoa_ideas", target_id: "i-named", organization: ORG, user_created: "uT", is_internal: false });
    as(WHO.board);
    expect((await say("i-named", { body: "<p>Board note</p>", isInternal: true })).commentCount).toBe(1);
    expect(state.db.hoa_ideas!.find((i) => i.id === "i-named")!.comment_count).toBe(1);
  });

  it("members read no internal notes and only their own hidden comment; runners read everything", async () => {
    state.db.hoa_comments!.push(
      { id: "c1", organization: ORG, target_collection: "hoa_ideas", target_id: "i-named", status: "published", user_created: "uB", body: "a", date_created: "2026-11-01" },
      { id: "c2", organization: ORG, target_collection: "hoa_ideas", target_id: "i-named", status: "published", user_created: "uBd", body: "b", is_internal: true, date_created: "2026-11-02" },
      { id: "c3", organization: ORG, target_collection: "hoa_ideas", target_id: "i-named", status: "published", user_created: "uT", body: "c", is_hidden: true, date_created: "2026-11-03" },
      { id: "c4", organization: ORG, target_collection: "hoa_ideas", target_id: "i-named", status: "deleted", user_created: "uB", body: "d", date_created: "2026-11-04" },
      { id: "c5", organization: ORG, target_collection: "hoa_ideas", target_id: "i-anon", status: "published", user_created: "uB", body: "e", date_created: "2026-11-05" }
    );
    as(WHO.tenant);
    expect((await read("i-named")).comments.map((c: any) => c.id)).toEqual(["c1", "c3"]);
    as(WHO.ownerB);
    expect((await read("i-named")).comments.map((c: any) => c.id)).toEqual(["c1"]);
    as(WHO.manager);
    expect((await read("i-named")).comments.map((c: any) => c.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("an internal note is for whoever runs ideas; a reply must be on the same idea", async () => {
    as(WHO.tenant);
    await expect(say("i-named", { body: "<p>x</p>", isInternal: true })).rejects.toMatchObject({ statusCode: 403 });
    state.db.hoa_comments!.push({ id: "c5", organization: ORG, target_collection: "hoa_ideas", target_id: "i-anon", status: "published", user_created: "uB", body: "e" });
    await expect(say("i-named", { body: "<p>x</p>", parentComment: "c5" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(say("i-named", { body: "<p> </p>" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("a hidden idea's thread is a 404 for other members; its author and runners may read and write", async () => {
    as(WHO.tenant);
    await expect(read("i-hidden")).rejects.toMatchObject({ statusCode: 404 });
    await expect(say("i-hidden", { body: "<p>x</p>" })).rejects.toMatchObject({ statusCode: 404 });
    as(WHO.ownerB);
    await expect(say("i-hidden", { body: "<p>Why?</p>" })).resolves.toBeTruthy();
    as(WHO.board);
    expect((await read("i-hidden")).comments).toHaveLength(1);
  });

  it("another community's idea and a pending member are refused", async () => {
    await expect(read("i-foreign")).rejects.toMatchObject({ statusCode: 404 });
    as(WHO.pending);
    await expect(read("i-named")).rejects.toMatchObject({ statusCode: 403 });
  });

  it("behind the posting pause", async () => {
    as(WHO.tenant);
    posting.restricted = true;
    await expect(say("i-named", { body: "<p>x</p>" })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("the other community", () => {
  it("a member here creating with the other community's id is refused", async () => {
    as(WHO.tenant);
    await expect(create(ev({ body: { orgId: OTHER, title: "T", body: "B" } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
