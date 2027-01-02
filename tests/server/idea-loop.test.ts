/**
 * The loop from an idea to a Decision and to a Project (docs/spec-ideas.md,
 * "Statuses and the loop", Build order 4), against the in-memory community:
 *
 * - POST /api/org/ideas/:id/decision makes a DRAFT decision through the create
 *   route's code (no options, the idea's title, first line and escaped body,
 *   its first photo copied as a decision record file), links it, and leaves
 *   the idea's status alone; the draft is invisible to members;
 * - POST /api/org/polls/:id/open moves the linked ideas to voting once, even
 *   when retried, notifies the author and supporters, and writes no ledger row;
 * - deleting the draft clears the link (SET NULL) and leaves the status alone;
 * - voting by hand is refused on a draft or a closed decision;
 * - POST /api/org/ideas/:id/project starts a project (project write needed)
 *   or links one of this community only;
 * - the From-an-idea fields on the decision and project reads (a hidden idea
 *   only for runners and its author), and a closed decision's outcome
 *   sentence on the idea's read.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, ORG, OTHER, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState, type Who } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, _type: string, filename: string) => ({ bytes, filename }),
  imageDimensions: async () => ({ width: 640, height: 480 }),
}));

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let putToVote: Handler, openPoll: Handler, getPoll: Handler, deletePoll: Handler, move: Handler, getIdea: Handler;
let linkProject: Handler, createProjectRoute: Handler, getProject: Handler;
let moveIdeasToVoting: typeof import("#core/server/utils/idea-loop").moveIdeasToVoting;
let openIdeaSpecs: typeof import("#core/server/utils/idea-loop").openIdeaSpecs;

const runsDecisions = (w: Who) => !!(w.admin || w.board || w.feedback);
const projectWrite = (w: Who) => !!(w.admin || w.projects);

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("requirePollManage", async () => {
    if (!runsDecisions(state.who)) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    return { canManage: true };
  });
  vi.stubGlobal("getPollAccess", async () => ({ canManage: runsDecisions(state.who) }));
  vi.stubGlobal("getProjectAccess", async () => {
    const w = state.who;
    if (!w.memberId || w.status !== "active") throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    return { userId: w.userId, elevated: projectWrite(w), canWriteAll: projectWrite(w), leadTeamIds: [], teamIds: [] };
  });
  // Nobody here made a hidden project (tests/server/project-maker-read.test.ts has the maker).
  vi.stubGlobal("readsOwnProject", async () => false);
  vi.stubGlobal("getBoardSeatActor", async () => null);
  vi.stubGlobal("batchWithAccessSnapshot", async (_e: any, _org: string, specs: Record<string, any>) => (globalThis as any).readItemsBatch(specs));
  vi.stubGlobal("notifyReminderEvent", async () => null);
  vi.stubGlobal("requireInOrg", async () => {});
  vi.stubGlobal("requireOrgMembers", async () => {});
  vi.stubGlobal("PROJECT_BUDGET_FIELDS", ["budget_amount", "actual_spend"]);
  vi.stubGlobal("stripBudgetFields", (row: any, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k))));
  // Nitro auto-imports the server utils; the tests use the real ones.
  const reads = await import("#core/server/utils/decision-reads");
  for (const [name, fn] of Object.entries(reads)) if (typeof fn === "function") vi.stubGlobal(name, fn);

  const load = async (p: string) => (await import(p)).default as Handler;
  putToVote = await load("#core/server/api/org/ideas/[id]/decision.post");
  openPoll = await load("#core/server/api/org/polls/[id]/open.post");
  getPoll = await load("#core/server/api/org/polls/[id].get");
  deletePoll = await load("#core/server/api/org/polls/[id].delete");
  move = await load("#core/server/api/org/ideas/[id]/status.post");
  getIdea = await load("#core/server/api/org/ideas/[id].get");
  linkProject = await load("#core/server/api/org/ideas/[id]/project.post");
  createProjectRoute = await load("#core/server/api/org/projects/index.post");
  getProject = await load("#core/server/api/org/projects/[id].get");
  ({ moveIdeasToVoting, openIdeaSpecs } = await import("#core/server/utils/idea-loop"));
});

beforeEach(() => {
  state.db = ideasDb();
  // Units, for a poll's open preflight (it reads them whatever the kind).
  state.db.hoa_units = [{ id: "U1", organization: ORG, unit_number: "1A", status: "active", voting_weight: null }];
  state.db.hoa_member_units = [];
  state.db.hoa_poll_options = [];
  state.db.hoa_poll_votes = [];
  state.db.hoa_poll_eligible_units = [];
  state.db.hoa_poll_vote_log = [];
  state.db.hoa_poll_options_images = [];
  state.db.hoa_poll_options_attachments = [];
  state.who = WHO.admin;
  state.requests = [];
  state.notices = [];
  state.ledger = [];
  state.storage = {};
  state.failAsset = false;
});

const as = (who: Who) => (state.who = who);
const idea = (id: string) => state.db.hoa_ideas!.find((i) => i.id === id)!;
const poll = (id: string) => state.db.hoa_polls!.find((p) => p.id === id);
const events = (id: string) => state.db.hoa_idea_events!.filter((e) => e.idea === id);
const vote = (id: string, kind?: string) => putToVote(ev({ params: { id }, body: { orgId: ORG, ...(kind ? { kind } : {}) } }));
const open = (id: string) => openPoll(ev({ params: { id }, query: { confirm: "1" }, body: { orgId: ORG } }));
const readPoll = (id: string) => getPoll(ev({ params: { id }, query: { orgId: ORG } }));
const readIdea = (id: string) => getIdea(ev({ params: { id }, query: { orgId: ORG } }));
const readProject = (id: string) => getProject(ev({ params: { id }, query: { orgId: ORG } }));
const project = (id: string, projectId?: string) => linkProject(ev({ params: { id }, body: { orgId: ORG, ...(projectId ? { projectId } : {}) } }));
const addOptions = (pollId: string) =>
  state.db.hoa_poll_options!.push(
    { id: `${pollId}-a`, poll: pollId, organization: ORG, key: "a", sort: 1, label: "Yes" },
    { id: `${pollId}-b`, poll: pollId, organization: ORG, key: "b", sort: 2, label: "No" }
  );

describe("POST /api/org/ideas/:id/decision — put to a vote", () => {
  it("makes a draft poll from the idea, with no options, and links it; the status stays", async () => {
    idea("i-named").body = "First line <b>here</b>.\nSecond line & more.\n\nA new paragraph.";
    const res = await vote("i-named");
    expect(res).toMatchObject({ kind: "poll", status: "draft", ideaId: "i-named", cover: true });
    const row = poll(res.id)!;
    expect(row).toMatchObject({ organization: ORG, kind: "poll", status: "draft", title: "Bike racks", description: "First line <b>here</b>." });
    expect(row.body).toBe("<p>First line &lt;b&gt;here&lt;/b&gt;.<br>Second line &amp; more.</p><p>A new paragraph.</p>");
    expect(state.db.hoa_poll_options!.filter((o) => o.poll === res.id)).toEqual([]);
    expect(idea("i-named")).toMatchObject({ decision: res.id, status: "submitted" });
    expect(events("i-named")).toHaveLength(1);
  });

  it("a ballot when asked; anything else is 400; the summary is the title when the body has no text", async () => {
    await expect(vote("i-named", "referendum")).rejects.toMatchObject({ statusCode: 400, data: { reason: "kind" } });
    idea("i-named").body = "   ";
    const res = await vote("i-named", "ballot");
    expect(poll(res.id)).toMatchObject({ kind: "ballot", description: "Bike racks", body: null, target_audience: "owners" });
  });

  it("copies the first photo as a decision record file; the idea keeps its own", async () => {
    const res = await vote("i-named");
    const cover = poll(res.id)!.cover_image;
    expect(cover).toBeTruthy();
    expect(cover).not.toBe(FILE.namedImg);
    const copy = state.db.directus_files!.find((f) => f.id === cover)!;
    expect(copy).toMatchObject({ description: "record-decision", filename_download: "cover.jpg" });
    expect(state.db.directus_files!.find((f) => f.id === FILE.namedImg)).toMatchObject({ description: "record-idea" });
    expect(state.db.hoa_ideas_images!.find((j) => j.hoa_ideas_id === "i-named")!.directus_files_id).toBe(FILE.namedImg);
    expect(state.storage[ORG]).toBeGreaterThan(0);
  });

  it("no photo, or a photo that cannot be read: the draft is made with no cover", async () => {
    state.db.hoa_ideas_images = state.db.hoa_ideas_images!.filter((j) => j.hoa_ideas_id !== "i-named");
    expect((await vote("i-named")).cover).toBe(false);
    idea("i-named").decision = null;
    state.db.hoa_ideas_images!.push({ id: "j-9", hoa_ideas_id: "i-named", directus_files_id: FILE.namedImg, sort: 1 });
    state.failAsset = true;
    const res = await vote("i-named");
    expect(res.cover).toBe(false);
    expect(poll(res.id)!.cover_image ?? null).toBeNull();
  });

  it("the draft is invisible to members; the idea does not show it to them", async () => {
    const res = await vote("i-named");
    as(WHO.ownerB);
    await expect(readPoll(res.id)).rejects.toMatchObject({ statusCode: 404 });
    const detail = await readIdea("i-named");
    expect(detail.idea).toMatchObject({ status: "submitted", decision: null });
    as(WHO.admin);
    expect((await readIdea("i-named")).idea.decision).toMatchObject({ id: res.id, status: "draft" });
  });

  it("refused when a decision is linked and still exists; allowed again once it is deleted", async () => {
    await expect(vote("i-anon")).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked", decisionId: "dec-draft" } });
    state.db.hoa_polls = state.db.hoa_polls!.filter((p) => p.id !== "dec-draft"); // a link left dangling reads as none
    await expect(vote("i-anon")).resolves.toMatchObject({ status: "draft" });
  });

  it("a double click makes one decision", async () => {
    const [a, b] = await Promise.allSettled([vote("i-named"), vote("i-named")]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(state.db.hoa_polls!.filter((p) => p.title === "Bike racks")).toHaveLength(1);
  });

  it("whoever runs ideas and decisions; not a member, a projects helper or the author; 404 elsewhere; 409 hidden", async () => {
    for (const who of [WHO.author, WHO.ownerB, WHO.tenant, WHO.projects]) {
      as(who);
      await expect(vote("i-named")).rejects.toMatchObject({ statusCode: 403 });
    }
    as(WHO.manager);
    await expect(vote("i-foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(vote("i-hidden")).rejects.toMatchObject({ statusCode: 409, data: { reason: "hidden" } });
    await expect(vote("i-named")).resolves.toMatchObject({ status: "draft" });
    expect(state.db.hoa_polls!.filter((p) => p.title === "Rude idea")).toEqual([]);
  });

  it("reads once: the role context, the idea and its photos", async () => {
    await vote("i-named");
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context"]);
  });
});

describe("POST /api/org/polls/:id/open — the linked ideas go to voting", () => {
  it("moves every linked idea the table allows, writes its history (no actor), notifies, no ledger row", async () => {
    const res = await vote("i-named");
    addOptions(res.id);
    state.db.hoa_idea_supports!.push({ id: "s-9", idea: "i-named", organization: ORG, member: "mB", user: "uB" });
    // An approved idea linked to the same decision stays where it is.
    idea("i-approved").decision = res.id;
    as(WHO.board);
    const opened = await open(res.id);
    expect(opened).toMatchObject({ opened: true, ideasMoved: ["i-named"] });
    expect(idea("i-named")).toMatchObject({ status: "voting", status_note: null, status_changed_at: opened.openedAt });
    expect(idea("i-approved").status).toBe("approved");
    const [, last] = events("i-named");
    expect(last).toMatchObject({ from_status: "submitted", to_status: "voting", actor: null, note: null, at: opened.openedAt });
    expect(state.ledger).toEqual([]);
    const toAuthor = state.notices!.find((n) => n.recipientUserIds.includes("uA"));
    const toSupporter = state.notices!.find((n) => n.recipientUserIds.includes("uB"));
    expect(toAuthor).toMatchObject({ path: `/polls/${res.id}`, collection: "hoa_ideas", item: "i-named" });
    expect(toSupporter).toMatchObject({ path: `/polls/${res.id}`, category: "announcement" });
    expect(state.notices!.some((n) => n.recipientUserIds.includes("uBd"))).toBe(false);
  });

  it("the open's one read carries the linked ideas and their supporters", async () => {
    const res = await vote("i-named");
    addOptions(res.id);
    state.requests = [];
    await open(res.id);
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context"]);
  });

  it("exactly once when retried: a second move from the same read writes nothing more", async () => {
    const res = await vote("i-named");
    addOptions(res.id);
    const rows = Object.fromEntries(Object.entries(openIdeaSpecs(ORG, res.id)).map(([k, spec]) => [k, state.db[spec.collection]!.filter(() => true)]));
    // The read as the open saw it, before the move.
    const stale = { open_ideas: [{ ...idea("i-named") }], open_idea_supports: rows.open_idea_supports };
    await open(res.id);
    const noticesAfterOpen = state.notices!.length;
    const again = await moveIdeasToVoting(ORG, res.id, stale, "uAd");
    expect(again).toEqual({ moved: [], notified: 0 });
    expect(events("i-named").filter((e) => e.to_status === "voting")).toHaveLength(1);
    expect(state.notices!.length).toBe(noticesAfterOpen);
    // And a second open is refused before anything moves.
    await expect(open(res.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_open" } });
  });

  it("two opens racing write one history row", async () => {
    const res = await vote("i-named");
    addOptions(res.id);
    await Promise.allSettled([open(res.id), open(res.id)]);
    expect(events("i-named").filter((e) => e.to_status === "voting")).toHaveLength(1);
    expect(idea("i-named").status).toBe("voting");
  });

  it("a failure moving an idea never fails the open", async () => {
    const res = await vote("i-named");
    addOptions(res.id);
    state.failCreate = "hoa_idea_events";
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(open(res.id)).resolves.toMatchObject({ opened: true, ideasMoved: [] });
    expect(poll(res.id)!.status).toBe("open");
    expect(idea("i-named").status).toBe("submitted");
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("deleting the draft", () => {
  it("clears the link (SET NULL) and leaves the idea's status alone; the cover copy goes too", async () => {
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "under_review" } }));
    const res = await vote("i-named");
    const cover = poll(res.id)!.cover_image;
    await deletePoll(ev({ params: { id: res.id }, query: { orgId: ORG } }));
    expect(poll(res.id)).toBeUndefined();
    expect(idea("i-named")).toMatchObject({ decision: null, status: "under_review" });
    expect(state.db.directus_files!.some((f) => f.id === cover)).toBe(false);
    expect(state.db.directus_files!.some((f) => f.id === FILE.namedImg)).toBe(true);
    await expect(vote("i-named")).resolves.toMatchObject({ status: "draft" });
  });
});

describe("voting by hand", () => {
  const toVoting = (id: string) => move(ev({ params: { id }, body: { orgId: ORG, status: "voting" } }));

  it("refused while the linked decision is a draft or closed; allowed while it is open", async () => {
    const res = await vote("i-named");
    await expect(toVoting("i-named")).rejects.toMatchObject({ statusCode: 409, data: { reason: "decision_not_open" } });
    poll(res.id)!.status = "closed";
    await expect(toVoting("i-named")).rejects.toMatchObject({ statusCode: 409, data: { reason: "decision_not_open" } });
    poll(res.id)!.status = "open";
    await expect(toVoting("i-named")).resolves.toMatchObject({ to: "voting" });
  });
});

describe("POST /api/org/ideas/:id/project — start or link a project", () => {
  it("starts one from an approved idea: planning, shown to members, from the idea, authored as the caller", async () => {
    idea("i-approved").project = null;
    const res = await project("i-approved");
    expect(res).toMatchObject({ ideaId: "i-approved", created: true });
    const row = state.db.hoa_projects!.find((p) => p.id === res.projectId)!;
    expect(row).toMatchObject({ organization: ORG, status: "planning", title: "Garden", description: "Raised beds.", member_visible: true, user_created: "uAd" });
    expect(idea("i-approved")).toMatchObject({ project: res.projectId, status: "approved" });
  });

  it("needs project write: a feedback-only runner is refused (and may link instead); a projects helper who does not run ideas too", async () => {
    idea("i-approved").project = null;
    as(WHO.manager);
    await expect(project("i-approved")).rejects.toMatchObject({ statusCode: 403, data: { reason: "project_write" } });
    as(WHO.projects);
    await expect(project("i-approved")).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.manager);
    await expect(project("i-approved", "proj-hidden")).resolves.toMatchObject({ projectId: "proj-hidden", created: false });
    expect(state.db.hoa_projects).toHaveLength(2);
  });

  it("starting needs an approved idea; linking an approved or done one", async () => {
    await expect(project("i-named")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_approved" } });
    await expect(project("i-named", "proj-shown")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_approved" } });
    idea("i-approved").project = null;
    idea("i-approved").status = "done";
    await expect(project("i-approved")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_approved" } });
    await expect(project("i-approved", "proj-shown")).resolves.toMatchObject({ created: false });
  });

  it("links only a project of this community", async () => {
    idea("i-approved").project = null;
    state.db.hoa_projects!.push({ id: "proj-foreign", organization: OTHER, title: "Theirs", status: "planning", member_visible: true });
    await expect(project("i-approved", "proj-foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(project("i-approved", "proj-nope")).rejects.toMatchObject({ statusCode: 404 });
    expect(idea("i-approved").project).toBeNull();
  });

  it("409 while a linked project still exists; deleting it clears the link", async () => {
    await expect(project("i-approved")).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked", projectId: "proj-shown" } });
    state.db.hoa_projects = state.db.hoa_projects!.filter((p) => p.id !== "proj-shown");
    await expect(project("i-approved", "proj-hidden")).resolves.toMatchObject({ created: false });
  });

  it("POST /api/org/projects still creates through the same helper", async () => {
    const created = await createProjectRoute(ev({ body: { orgId: ORG, title: "  Lobby  ", member_visible: true } }));
    expect(state.db.hoa_projects!.find((p) => p.id === created.id)).toMatchObject({ title: "Lobby", status: "planning", organization: ORG, member_visible: true, user_created: "uAd" });
  });
});

describe("From an idea: the decision's and the project's reads", () => {
  it("GET /api/org/polls/:id names the idea, in the same read", async () => {
    const res = await vote("i-named");
    state.requests = [];
    expect((await readPoll(res.id)).idea).toEqual({ id: "i-named", title: "Bike racks" });
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context"]);
    poll(res.id)!.status = "open";
    as(WHO.tenant);
    expect((await readPoll(res.id)).idea).toEqual({ id: "i-named", title: "Bike racks" });
    expect((await readPoll("dec-open")).idea).toEqual({ id: "i-approved", title: "Garden" });
  });

  it("a hidden idea: only whoever runs ideas and its author", async () => {
    idea("i-hidden").decision = "dec-open";
    idea("i-approved").decision = null;
    for (const [who, seen] of [[WHO.admin, true], [WHO.manager, true], [WHO.ownerB, true], [WHO.tenant, false], [WHO.author, false]] as const) {
      as(who);
      expect((await readPoll("dec-open")).idea, who.first_name).toEqual(seen ? { id: "i-hidden", title: "Rude idea" } : null);
    }
  });

  it("GET /api/org/projects/:id names the idea, hidden ones as above", async () => {
    expect((await readProject("proj-shown")).idea).toEqual({ id: "i-approved", title: "Garden" });
    as(WHO.tenant);
    expect((await readProject("proj-shown")).idea).toEqual({ id: "i-approved", title: "Garden" });
    idea("i-approved").project = null;
    idea("i-hidden").project = "proj-shown";
    expect((await readProject("proj-shown")).idea).toBeNull();
    as(WHO.ownerB);
    expect((await readProject("proj-shown")).idea).toEqual({ id: "i-hidden", title: "Rude idea" });
    as(WHO.admin);
    expect((await readProject("proj-shown")).idea).toEqual({ id: "i-hidden", title: "Rude idea" });
    as(WHO.tenant);
    await expect(readProject("proj-hidden")).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("GET /api/org/ideas/:id — the decision's outcome once closed", () => {
  const closeWithVotes = (pollId: string, extra: Record<string, unknown> = {}) => {
    addOptions(pollId);
    Object.assign(poll(pollId)!, { status: "closed", closed_at: "2026-11-30T10:00:00.000Z", ...extra });
    state.db.hoa_poll_votes!.push(
      { id: "v1", poll: pollId, organization: ORG, option_id: "a", user: "uA" },
      { id: "v2", poll: pollId, organization: ORG, option_id: "a", user: "uB" },
      { id: "v3", poll: pollId, organization: ORG, option_id: "b", user: "uT" }
    );
  };

  it("none while the decision is open; the decision page's sentence once closed, for members too", async () => {
    addOptions("dec-open");
    expect((await readIdea("i-approved")).idea.decision.outcome).toBeNull();
    state.db.hoa_poll_options = [];
    closeWithVotes("dec-open");
    const detail = await readIdea("i-approved");
    expect(detail.idea.decision.outcome).toEqual(expect.any(String));
    expect(detail.idea.decision.outcome).toContain("Yes");
    const fromDecision = (await readPoll("dec-open")).decision.results.outcome.sentence;
    expect(detail.idea.decision.outcome).toBe(fromDecision);
    as(WHO.tenant);
    expect((await readIdea("i-approved")).idea.decision.outcome).toBe(fromDecision);
  });

  it("not to a member the decision does not reach", async () => {
    closeWithVotes("dec-open", { target_audience: "owners" });
    as(WHO.tenant);
    expect((await readIdea("i-approved")).idea.decision.outcome).toBeNull();
    as(WHO.admin);
    expect((await readIdea("i-approved")).idea.decision.outcome).toEqual(expect.any(String));
  });

  it("an idea with a decision is two reads: its turnout or outcome is known only once the idea is", async () => {
    state.requests = [];
    await readIdea("i-approved");
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context", "batch"]);
    closeWithVotes("dec-open");
    state.requests = [];
    await readIdea("i-approved");
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context", "batch"]);
  });
});
