/**
 * What a page's track tells each caller (docs/spec-decision-track.md, slice 3):
 * the idea, decision and project reads and GET /api/org/tracks, against the
 * in-memory community. A member never gets a hidden idea, a draft decision, a
 * decision whose audience leaves them out, a board vote by name, or a project
 * not shown to members.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, RELATIONS, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState, type Who } from "./__fixtures__/ideas-db";
import { trackOf, type TrackFacts } from "#core/shared/track/stage";

// The list reads votes and options through their decision.
for (const c of ["hoa_poll_votes", "hoa_poll_options", "hoa_poll_eligible_units"]) RELATIONS[c] = { ...RELATIONS[c], poll: "hoa_polls" };

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let getIdea: Handler, getPoll: Handler, getProject: Handler, getTracks: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("getPollAccess", async () => ({ canManage: !!(state.who.admin || state.who.board || state.who.feedback) }));
  vi.stubGlobal("getProjectAccess", async () => ({ userId: state.who.userId, elevated: !!(state.who.admin || state.who.projects) }));
  vi.stubGlobal("batchWithAccessSnapshot", async (_e: any, _o: string, specs: Record<string, any>) => (globalThis as any).readItemsBatch(specs));
  vi.stubGlobal("readsOwnProject", async () => false);
  vi.stubGlobal("getBoardSeatActor", async () => null);
  vi.stubGlobal("PROJECT_BUDGET_FIELDS", ["budget_amount", "actual_spend"]);
  vi.stubGlobal("stripBudgetFields", (row: any, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k))));
  const reads = await import("#core/server/utils/decision-reads");
  for (const [name, fn] of Object.entries(reads)) if (typeof fn === "function") vi.stubGlobal(name, fn);
  getIdea = (await import("#core/server/api/org/ideas/[id].get")).default as Handler;
  getPoll = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
  getProject = (await import("#core/server/api/org/projects/[id].get")).default as Handler;
  getTracks = (await import("#core/server/api/org/tracks.get")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.db.hoa_poll_options = [
    { id: "o-a", poll: "dec-open", organization: ORG, key: "a", sort: 1, label: "Yes" },
    { id: "o-b", poll: "dec-open", organization: ORG, key: "b", sort: 2, label: "No" },
  ];
  state.db.hoa_poll_votes = [{ id: "v1", poll: "dec-open", organization: ORG, option_id: "a", user: "uB" }];
  for (const c of ["hoa_poll_eligible_units", "hoa_poll_vote_log", "hoa_poll_options_images", "hoa_poll_options_attachments", "hoa_member_units", "hoa_board_approval_votes"]) state.db[c] = [];
  state.db.hoa_meetings = [{ id: "m1", organization: ORG, title: "Board meeting", meeting_date: "2027-01-14T18:00:00Z", is_published: true, target_audience: "all" }];
  state.db.hoa_board_approvals = [];
  state.who = WHO.admin;
  state.requests = [];
});

const as = (who: Who) => (state.who = who);
const idea = (id: string) => state.db.hoa_ideas!.find((i) => i.id === id)!;
const poll = (id: string) => state.db.hoa_polls!.find((p) => p.id === id)!;
const at = { query: { orgId: ORG } };
const readIdea = async (id: string) => (await getIdea(ev({ params: { id }, ...at }))).track as TrackFacts;
const readPoll = async (id: string) => (await getPoll(ev({ params: { id }, ...at }))).track as TrackFacts;
const readProject = async (id: string) => (await getProject(ev({ params: { id }, ...at }))).track as TrackFacts;
const list = async () => (await getTracks(ev({ params: {}, ...at }))).tracks as TrackFacts[];

/** dec-open closed, approved by the board 4 to 1, with the garden project from it. */
function approved(extra: Record<string, unknown> = {}) {
  Object.assign(poll("dec-open"), { status: "closed", ...extra });
  state.db.hoa_board_approvals = [
    { id: "ap1", organization: ORG, decision: "dec-open", idea: "i-approved", meeting: "m1", method: "meeting_vote", status: "passed", yes: 4, no: 1, decided_at: "2027-01-14T20:00:00Z", project: "proj-shown", motion: "Approve the garden", date_created: "2026-12-01T00:00:00Z" },
  ];
  state.db.hoa_board_approval_votes = [{ id: "bv1", approval: "ap1", organization: ORG, member: "mBd", vote: "yes" }];
}

const boardSentence = (f: TrackFacts) => trackOf(f).stages[3]!.sentence;

describe("the track on the idea, decision and project pages", () => {
  it("is the same journey from all three, for a member", async () => {
    approved();
    as(WHO.tenant);
    for (const facts of [await readIdea("i-approved"), await readPoll("dec-open"), await readProject("proj-shown")]) {
      expect(facts).toMatchObject({ idea: { id: "i-approved" }, decision: { id: "dec-open" }, approval: { status: "passed", yes: 4, no: 1 }, project: { id: "proj-shown" } });
      expect(boardSentence(facts)).toBe("Approved by the board at the Board meeting on January 14, 2027, 4 to 1.");
    }
  });

  it("never carries a board vote by name, a seat or the motion", async () => {
    approved();
    for (const who of [WHO.tenant, WHO.admin]) {
      as(who);
      for (const facts of [await readIdea("i-approved"), await readPoll("dec-open"), await readProject("proj-shown")]) {
        // The approval's id is for whoever runs (the pipeline's hand-off); a member is not told it.
        const keys = ["decidedAt", "decidedByName", "meeting", "method", "no", "status", "yes"];
        expect(Object.keys(facts.approval!).sort()).toEqual(who === WHO.admin ? ["decidedAt", "decidedByName", "id", ...keys.slice(2)] : keys);
        expect(JSON.stringify(facts)).not.toMatch(/mBd|bv1|Approve the garden/);
      }
    }
  });

  it("names the meeting only to a member it reaches", async () => {
    approved();
    const meeting = state.db.hoa_meetings![0]!;
    for (const change of [{ is_published: false }, { target_audience: "board_members" }]) {
      Object.assign(meeting, { is_published: true, target_audience: "all" }, change);
      as(WHO.tenant);
      for (const facts of [await readIdea("i-approved"), await readPoll("dec-open"), await readProject("proj-shown"), ...(await list())]) {
        if (!facts.approval || "withheld" in facts.approval) continue;
        expect(facts.approval.meeting).toBeNull();
        expect(boardSentence(facts)).toBe("Approved by a board vote on January 14, 2027, 4 to 1.");
        expect(JSON.stringify(facts)).not.toMatch(/Board meeting|m1/);
      }
      // A pending approval on that meeting's agenda does not name it either.
      Object.assign(state.db.hoa_board_approvals![0]!, { status: "pending", yes: 0, no: 0, decided_at: null, project: null });
      expect(boardSentence(await readPoll("dec-open"))).toBe("Waiting for the board.");
      approved();
      // Whoever works meetings still sees it.
      as(WHO.admin);
      expect((await readPoll("dec-open")).approval).toMatchObject({ meeting: { id: "m1", title: "Board meeting" } });
    }
  });

  it("keeps a project not shown to members from a member", async () => {
    approved();
    state.db.hoa_board_approvals![0]!.project = "proj-hidden";
    idea("i-approved").project = "proj-hidden";
    as(WHO.tenant);
    for (const facts of [await readIdea("i-approved"), await readPoll("dec-open")]) {
      expect(facts.project).toEqual({ withheld: true, finished: false });
      expect(JSON.stringify(facts)).not.toMatch(/proj-hidden|Board-only/);
    }
    as(WHO.admin);
    expect((await readPoll("dec-open")).project).toMatchObject({ id: "proj-hidden" });
  });

  it("names no hidden phase or parent to a member, and sends no phase money", async () => {
    const row = state.db.hoa_projects!.find((p) => p.id === "proj-shown")!;
    Object.assign(row, {
      children: [{ id: "f-open", title: "Windows", status: "active", member_visible: true }, { id: "f-shut", title: "Lawsuit", status: "active", member_visible: false }],
      parent_project: { id: "whole", title: "Quiet plan", member_visible: false },
    });
    as(WHO.tenant);
    const sent = await getProject(ev({ params: { id: "proj-shown" }, ...at }));
    expect(sent.children).toEqual([{ id: "f-open", title: "Windows", status: "active" }]);
    expect(JSON.stringify(sent)).not.toMatch(/Lawsuit|f-shut|Quiet plan|"phases"|"payments"/);
    as(WHO.admin);
    expect(JSON.stringify(await getProject(ev({ params: { id: "proj-shown" }, ...at })))).toMatch(/Lawsuit/);
  });

  it("keeps a draft decision from a member", async () => {
    idea("i-anon").project = null;
    as(WHO.tenant);
    const facts = await readIdea("i-anon");
    expect(facts.decision).toBeNull();
    expect(trackOf(facts).current).toBe("idea");
    expect(JSON.stringify(facts)).not.toMatch(/dec-draft|Draft vote/);
    as(WHO.admin);
    expect((await readIdea("i-anon")).decision).toMatchObject({ id: "dec-draft", status: "draft" });
  });

  it("keeps a decision, and the board's answer to it, from a member it does not reach", async () => {
    approved({ target_audience: "owners" });
    as(WHO.tenant);
    for (const facts of [await readIdea("i-approved"), await readProject("proj-shown")]) {
      expect(facts.decision).toEqual({ withheld: true, status: "closed" });
      expect(facts.approval).toEqual({ withheld: true });
      expect(JSON.stringify(facts)).not.toMatch(/Open vote|Board meeting/);
    }
  });

  it("keeps a hidden idea from a member on the decision and project pages", async () => {
    idea("i-approved").is_hidden = true;
    approved();
    as(WHO.tenant);
    for (const facts of [await readPoll("dec-open"), await readProject("proj-shown")]) {
      expect(facts.idea).toEqual({ withheld: true });
      expect(JSON.stringify(facts)).not.toMatch(/i-approved|"Garden"/);
    }
    as(WHO.ownerB);
    expect((await readPoll("dec-open")).idea).toMatchObject({ id: "i-approved" });
  });

  it("asks for nothing more on the decision page", async () => {
    await readPoll("dec-open");
    expect(state.requests).toEqual(["batch+context"]);
  });
});

describe("GET /api/org/tracks", () => {
  const ids = (tracks: TrackFacts[]) => tracks.map((f) => trackOf(f).furthest!.id);

  it("lists each unfinished track once, at its furthest record, in one request", async () => {
    const tracks = await list();
    expect(state.requests).toEqual(["batch+context"]);
    // Both decisions came from ideas, so neither is listed again on its own.
    expect(ids(tracks).sort()).toEqual(["i-hidden", "i-named", "proj-hidden", "proj-shown"]);
  });

  it("leaves out what is finished", async () => {
    idea("i-named").status = "declined";
    state.db.hoa_projects!.find((p) => p.id === "proj-shown")!.status = "completed";
    const found = ids(await list());
    expect(found).not.toContain("i-named");
    expect(found).not.toContain("proj-shown");
  });

  it("gives a member only what they may open", async () => {
    idea("i-anon").project = null;
    as(WHO.tenant);
    const tracks = await list();
    expect(ids(tracks).sort()).toEqual(["i-anon", "i-named", "proj-shown"]);
    expect(JSON.stringify(tracks)).not.toMatch(/dec-draft|Rude idea|proj-hidden/);
  });

  it("keeps an idea's decision however many newer decisions there are", async () => {
    for (let n = 0; n < 120; n++) {
      state.db.hoa_polls!.push({ id: `dec-new-${n}`, organization: ORG, kind: "poll", status: "closed", title: `Newer ${n}`, date_created: `2027-02-01T00:00:${String(n % 60).padStart(2, "0")}Z` });
    }
    const facts = (await list()).find((f) => f.idea && "id" in f.idea && f.idea.id === "i-approved")!;
    expect(facts.decision).toMatchObject({ id: "dec-open" });
  });

  it("is not for someone outside the community", async () => {
    as(WHO.outsider);
    await expect(list()).rejects.toMatchObject({ statusCode: 403 });
  });
});
