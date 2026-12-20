/**
 * The board vote and the meeting it belongs to (docs/spec-decision-track.md, slice 2):
 * method, meeting, named votes, hand vote, close, ratify, the meeting's motions.
 * Against the in-memory community of the hand-off tests.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, RELATIONS, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState, type Who } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.board, db: ideasDb(), storage: {}, requests: [] };
let read: Handler, send: Handler, decide: Handler, method: Handler, meeting: Handler, vote: Handler, hand: Handler, close: Handler, ratify: Handler, meetings: Handler, motions: Handler, screen: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("requireInOrg", async () => {});
  vi.stubGlobal("requireOrgMembers", async () => {});
  const api = "#core/server/api/org";
  read = (await import(`${api}/board-approvals/index.get`)).default;
  send = (await import(`${api}/board-approvals/index.post`)).default;
  decide = (await import(`${api}/board-approvals/[id]/decide.post`)).default;
  method = (await import(`${api}/board-approvals/[id]/method.post`)).default;
  meeting = (await import(`${api}/board-approvals/[id]/meeting.post`)).default;
  vote = (await import(`${api}/board-approvals/[id]/vote.post`)).default;
  hand = (await import(`${api}/board-approvals/[id]/hand-vote.post`)).default;
  close = (await import(`${api}/board-approvals/[id]/close.post`)).default;
  ratify = (await import(`${api}/board-approvals/[id]/ratify.post`)).default;
  meetings = (await import(`${api}/board-approvals/meetings.get`)).default;
  motions = (await import(`${api}/meetings/[id]/motions.get`)).default;
  screen = (await import(`${api}/board-approvals/[id]/screen.get`)).default;
});

/** Two more directors and a meetings helper: made here, so no other test's community has them. */
const MORE = {
  director2: { userId: "uD2", memberId: "mD2", first_name: "Dee", last_name: "Dir", status: "active", board: true },
  director3: { userId: "uD3", memberId: "mD3", first_name: "Eli", last_name: "Dirk", status: "active", board: true },
  meetings: { userId: "uMt", memberId: "mMt", first_name: "Meg", last_name: "Minutes", status: "active", meetings: true },
} satisfies Record<string, Who>;
const WHOS = { ...WHO, ...MORE };

const table = (name: string) => (state.db[name] ??= []);
const as = (who: Who) => (state.who = who);

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.board;
  for (const w of Object.values(MORE)) {
    table("directus_users").push({ id: w.userId, first_name: w.first_name, last_name: w.last_name, avatar: null });
    table("hoa_members").push({ id: w.memberId, user: w.userId, organization: ORG, status: "active", first_name: w.first_name, last_name: w.last_name, role: "role-member", manager_permissions: null });
  }
  state.ledger = [];
  state.notices = [];
  state.failLedger = false;
  state.beforeRequest = null;
  table("hoa_polls").push({ id: "dec-closed", organization: ORG, kind: "poll", status: "closed", title: "Lobby", description: "Refresh it.", allow_multiple: false });
  table("hoa_poll_options").push({ id: "o-b", poll: "dec-closed", organization: ORG, key: "b", sort: 1, label: "Dark", cost: "18400.00" });
  table("hoa_poll_votes").push({ id: "v1", poll: "dec-closed", organization: ORG, option_id: "b", user: "uB" });
  table("hoa_ideas").find((i) => i.id === "i-named")!.decision = "dec-closed";
  // Three seats: Bea Board, Dee Dir, Eli Dirk.
  table("hoa_board_members").push(
    { id: "term-2", hoa_member: "mD2", status: "published", term_start: "2026-01-01", term_end: null },
    { id: "term-3", hoa_member: "mD3", status: "published", term_start: "2026-01-01", term_end: null }
  );
  table("hoa_meetings").push(
    { id: "mt-1", organization: ORG, title: "January board meeting", type: "board", status: "scheduled", meeting_date: "2027-01-14T18:00:00.000Z", quorum: null },
    { id: "mt-2", organization: ORG, title: "February board meeting", type: "board", status: "scheduled", meeting_date: "2027-02-11T18:00:00.000Z", quorum: null },
    { id: "mt-annual", organization: ORG, title: "Annual meeting", type: "annual", status: "scheduled", meeting_date: "2027-03-01T18:00:00.000Z", quorum: null },
    { id: "mt-done", organization: ORG, title: "Old meeting", type: "board", status: "completed", meeting_date: "2026-11-01T18:00:00.000Z", quorum: "met" }
  );
});

const approvalRow = () => table("hoa_board_approvals")[0];
const idea = () => table("hoa_ideas").find((i) => i.id === "i-named")!;
const papers = (meetingId: string, kind: string) => table("hoa_meeting_papers").find((p) => p.meeting === meetingId && p.kind === kind);
const blocksOf = (meetingId: string, kind: string): any[] => papers(meetingId, kind)?.blocks ?? [];

async function newApproval() {
  const { approval } = await send(ev({ body: { orgId: ORG, decisionId: "dec-closed" } }));
  return approval!.id as string;
}
const call = (h: Handler, id: string, body: Record<string, unknown> = {}) => h(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const asMember = async <T>(who: Who, fn: () => Promise<T>) => {
  const was = state.who;
  state.who = who;
  try {
    return await fn();
  } finally {
    state.who = was;
  }
};

describe("choosing the method", () => {
  it("is for a board seat or an admin, and a meeting vote needs a meeting", async () => {
    const id = await newApproval();
    expect((await call(method, id, { method: "board_vote" })).approval.method).toBe("board_vote");
    await expect(call(method, id, { method: "meeting_vote" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "needs_meeting" } });
    await expect(call(method, id, { method: "unanimous" })).rejects.toMatchObject({ statusCode: 400 });
    as(WHO.projects);
    await expect(call(method, id, { method: "sign_off" })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("cannot change once a vote is cast, and the sign-off button no longer decides it", async () => {
    const id = await newApproval();
    await call(method, id, { method: "board_vote" });
    await call(vote, id, { vote: "yes" });
    await expect(call(method, id, { method: "sign_off" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "has_votes" } });
    await expect(call(decide, id, { status: "passed" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "method" } });
  });
});

describe("a vote of the board without a meeting", () => {
  async function open() {
    const id = await newApproval();
    await call(method, id, { method: "board_vote" });
    return id;
  }

  it("passes only when every seat votes yes, names each vote, and the idea follows", async () => {
    const id = await open();
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "no" });
    // Dee changes her mind before the vote closes.
    const mid = await call(vote, id, { vote: "yes" });
    expect(mid).toMatchObject({ myVote: "yes", isSeat: true, can: { vote: true } });
    expect(mid.votes.map((v: any) => [v.name, v.vote])).toEqual([["Bea Board", "yes"], ["Dee Dir", "yes"]]);
    expect(mid.seats.map((s: any) => [s.name, s.voted])).toEqual([["Bea Board", true], ["Dee Dir", true], ["Eli Dirk", false]]);
    expect(table("hoa_board_approval_votes")).toHaveLength(2);
    as(WHOS.director3);
    await call(vote, id, { vote: "yes" });
    as(WHO.board);
    const res = await call(close, id);
    expect(res).toMatchObject({ approval: { status: "passed", yes: 3, no: 0 }, recorded: true, ideaMoved: "approved", minutes: "none" });
    expect(res.outcome.sentence).toBe("Passed 3 to 0. Yes: Bea Board, Dee Dir, Eli Dirk.");
    const entry = state.ledger![0];
    expect(entry.event_type).toBe("board_approval_passed");
    expect(entry.summary).toContain("Passed 3 to 0. Yes: Bea Board, Dee Dir, Eli Dirk.");
    expect(entry.payload).toMatchObject({ method: "board_vote", roll_call: { yes: ["Bea Board", "Dee Dir", "Eli Dirk"], no: [], not_voting: [] } });
    expect(idea().status).toBe("approved");
  });

  it("fails when one seat did not vote, and lists it as not voting", async () => {
    const id = await open();
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "yes" });
    as(WHO.admin);
    const res = await call(close, id);
    expect(res.approval).toMatchObject({ status: "failed", yes: 2, no: 0 });
    expect(res.outcome.notVoting).toEqual(["Eli Dirk"]);
    expect(state.ledger![0].payload.roll_call.not_voting).toEqual(["Eli Dirk"]);
    expect(state.ledger![0].event_type).toBe("board_approval_failed");
    expect(approvalRow().note).toMatch(/Not voting: Eli Dirk/);
    expect(idea().status).toBe("declined");
  });

  it("is voted by current seats only: an admin or manager with no seat cannot", async () => {
    const id = await open();
    for (const who of [WHO.admin, WHO.manager, WHO.tenant]) {
      as(who);
      await expect(call(vote, id, { vote: "yes" })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(table("hoa_board_approval_votes")).toHaveLength(0);
    // A seat whose term ended votes no more.
    table("hoa_board_members").find((t) => t.id === "term-2")!.term_end = "2026-06-01";
    as(WHOS.director2);
    await expect(call(vote, id, { vote: "yes" })).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_a_seat" } });
  });

  it("is fixed once closed", async () => {
    const id = await open();
    await call(vote, id, { vote: "no" });
    await call(close, id);
    await expect(call(vote, id, { vote: "yes" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_open" } });
    await expect(call(close, id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_decided" } });
  });

  it("two closes at once leave one answer and one ledger row", async () => {
    const id = await open();
    await call(vote, id, { vote: "yes" });
    const results = await Promise.allSettled([call(close, id), call(close, id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(state.ledger!.filter((e) => e.event_type.startsWith("board_approval_"))).toHaveLength(1);
  });

  it("a sign-off approval has no vote to close", async () => {
    const id = await newApproval();
    await expect(call(close, id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "method" } });
    await expect(call(vote, id, { vote: "yes" })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("putting a motion on a meeting", () => {
  it("offers the next board meeting and the others, soonest first, and never an annual or a past one", async () => {
    const res = await meetings(ev({ query: { orgId: ORG } }));
    expect(res.next).toMatchObject({ id: "mt-1", title: "January board meeting" });
    expect(res.others.map((m: any) => m.id)).toEqual(["mt-2"]);
    as(WHO.tenant);
    await expect(meetings(ev({ query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it("writes meeting and an agenda item under Motions, moves it, and takes it off", async () => {
    const id = await newApproval();
    table("hoa_meeting_papers").push({ id: "p-1", meeting: "mt-1", organization: ORG, kind: "agenda", status: "posted", blocks: [{ id: "s1", type: "section", title: "Call to order" }, { id: "i1", type: "item", text: "Roll call", children: [] }], posted_blocks: [{ id: "s1", type: "section", title: "Call to order" }] });
    const put = await call(meeting, id, { meeting: "mt-1" });
    expect(put.approval.meeting).toMatchObject({ id: "mt-1", title: "January board meeting", date: "2027-01-14T18:00:00.000Z" });
    const agenda = blocksOf("mt-1", "agenda");
    expect(agenda.map((b) => b.title ?? b.text)).toEqual(["Call to order", "Roll call", "Motions", approvalRow().motion]);
    expect(agenda[3]).toMatchObject({ approval: id, note: "Decision: Lobby" });
    // A posted agenda keeps what was posted.
    expect(papers("mt-1", "agenda").posted_blocks).toHaveLength(1);
    expect(papers("mt-1", "agenda").status).toBe("posted");

    const moved = await call(meeting, id, { meeting: "mt-2" });
    expect(moved.approval.meeting.id).toBe("mt-2");
    expect(blocksOf("mt-1", "agenda").some((b) => b.approval === id || b.title === "Motions")).toBe(false);
    expect(blocksOf("mt-2", "agenda").some((b) => b.approval === id)).toBe(true);

    const off = await call(meeting, id, { meeting: null });
    expect(off.approval.meeting).toBeNull();
    expect(blocksOf("mt-2", "agenda").some((b) => b.approval === id)).toBe(false);
    expect(approvalRow().meeting).toBeNull();
  });

  it("refuses an annual, a past or another community's meeting", async () => {
    const id = await newApproval();
    await expect(call(meeting, id, { meeting: "mt-annual" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "meeting_type" } });
    await expect(call(meeting, id, { meeting: "mt-done" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "meeting_over" } });
    table("hoa_meetings").push({ id: "mt-x", organization: "org-2", title: "Theirs", type: "board", status: "scheduled", meeting_date: null });
    await expect(call(meeting, id, { meeting: "mt-x" })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("taking a meeting vote off its meeting puts the method back to a sign-off", async () => {
    const id = await newApproval();
    await call(meeting, id, { meeting: "mt-1" });
    await call(method, id, { method: "meeting_vote" });
    const off = await call(meeting, id, { meeting: null });
    expect(off).toMatchObject({ methodReset: true, approval: { method: "sign_off", meeting: null } });
  });
});

describe("a vote at a meeting", () => {
  async function atMeeting() {
    const id = await newApproval();
    await call(meeting, id, { meeting: "mt-1" });
    await call(method, id, { method: "meeting_vote" });
    return id;
  }

  it("closes only once the meeting's quorum is recorded as met", async () => {
    const id = await atMeeting();
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "yes" });
    as(WHO.board);
    await expect(call(close, id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quorum" } });
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "not_met";
    await expect(call(close, id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "quorum" } });
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    expect((await call(close, id)).approval.status).toBe("passed");
  });

  it("is typed in by whoever runs the meeting, then closed: ledger, idea and the minutes row all say the same", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    as(WHOS.meetings);
    const recorded = await call(hand, id, { movedBy: "mBd", secondedBy: "mD2", votes: [{ memberId: "mBd", vote: "yes" }, { memberId: "mD2", vote: "yes" }, { memberId: "mD3", vote: "no" }] });
    expect(recorded.approval).toMatchObject({ status: "pending", movedBy: { name: "Bea Board" }, secondedBy: { name: "Dee Dir" } });
    expect(recorded.standing.sentence).toBe("Passed 2 to 1. Yes: Bea Board, Dee Dir. No: Eli Dirk.");
    const res = await call(close, id);
    expect(res).toMatchObject({ approval: { status: "passed", yes: 2, no: 1, abstain: 0, movedBy: { name: "Bea Board" } }, recorded: true, ideaMoved: "approved", minutes: "written" });
    expect(approvalRow()).toMatchObject({ status: "passed", yes: 2, no: 1, moved_by: "mBd", seconded_by: "mD2", decided_by: "uMt" });
    const entry = state.ledger![0];
    expect(entry.payload).toMatchObject({ meeting_id: "mt-1", meeting_title: "January board meeting", roll_call: { yes: ["Bea Board", "Dee Dir"], no: ["Eli Dirk"] } });
    // No minutes existed: a draft is made, holding the row.
    const minutes = papers("mt-1", "minutes");
    expect(minutes).toMatchObject({ status: "draft", posted_blocks: null, paper_key: "mt-1:minutes" });
    const callout = minutes.blocks.find((b: any) => b.kind === "decisions");
    expect(callout.rows).toEqual([expect.objectContaining({ approval: id, movedBy: "Bea Board", seconded: "Dee Dir", result: "passed", tally: "2 to 1" })]);
    expect(callout.rows[0].decision).toContain("Yes: Bea Board, Dee Dir. No: Eli Dirk.");
    expect(idea().status).toBe("approved");
  });

  it("adds to the minutes already written, and a second close of the same approval cannot add a second row", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    table("hoa_meeting_papers").push({ id: "p-m", meeting: "mt-1", organization: ORG, kind: "minutes", status: "approved", blocks: [{ id: "c", type: "callout", kind: "decisions", rows: [{ id: "r0", decision: "Earlier", movedBy: "", seconded: "", result: "passed" }] }], posted_blocks: [] });
    await call(vote, id, { vote: "yes" });
    await call(close, id);
    await expect(call(close, id)).rejects.toMatchObject({ statusCode: 409 });
    const rows = blocksOf("mt-1", "minutes")[0].rows;
    expect(rows.map((r: any) => r.decision.split(". Yes")[0])).toEqual(["Earlier", approvalRow().motion]);
    expect(papers("mt-1", "minutes").status).toBe("approved");
  });

  it("tabled keeps the motion open for another meeting, with the votes cleared and the roll call kept", async () => {
    const id = await atMeeting();
    await call(vote, id, { vote: "yes" });
    await expect(call(close, id, { tabled: true })).rejects.toMatchObject({ statusCode: 400, data: { reason: "note_required" } });
    const res = await call(close, id, { tabled: true, note: "Waiting on quotes" });
    expect(res.approval).toMatchObject({ status: "tabled", note: "Waiting on quotes", yes: 0 });
    expect(table("hoa_board_approval_votes")).toHaveLength(0);
    expect(state.ledger![0]).toMatchObject({ event_type: "board_approval_tabled" });
    expect(state.ledger![0].payload.roll_call.yes).toEqual(["Bea Board"]);
    expect(idea().status).toBe("submitted");
    expect(blocksOf("mt-1", "minutes")[0].rows[0]).toMatchObject({ result: "tabled", approval: id });
    // Offered the next meeting; it can vote again there.
    await call(meeting, id, { meeting: "mt-2" });
    table("hoa_meetings").find((m) => m.id === "mt-2")!.quorum = "met";
    await call(vote, id, { vote: "yes" });
    as(WHOS.director3);
    await call(vote, id, { vote: "yes" });
    as(WHO.board);
    expect((await call(close, id)).approval.status).toBe("passed");
  });

  it("a vote that lands while the vote is closing is counted, not answered as counted and left out", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "no" });
    as(WHO.board);
    // Eli's yes is written after close reads the votes and before its write lands.
    state.beforeRequest = (cmd) => {
      if (cmd.cmd !== "updateMany" || cmd.collection !== "hoa_board_approvals" || !cmd.data?.status) return;
      state.beforeRequest = null;
      table("hoa_board_approval_votes").push({ id: "late", approval: id, organization: ORG, member: "mD3", vote: "yes" });
    };
    const res = await call(close, id);
    expect(res.approval).toMatchObject({ status: "passed", yes: 2, no: 1 });
    expect(approvalRow()).toMatchObject({ status: "passed", yes: 2, no: 1 });
    expect(res.outcome.sentence).toBe("Passed 2 to 1. Yes: Bea Board, Eli Dirk. No: Dee Dir.");
    expect(state.ledger![0]).toMatchObject({ event_type: "board_approval_passed" });
    expect(blocksOf("mt-1", "minutes")[0].rows[0]).toMatchObject({ result: "passed", tally: "2 to 1" });
  });

  it("a hand vote that fails to write leaves the director's earlier vote standing", async () => {
    const id = await atMeeting();
    await call(vote, id, { vote: "yes" });
    as(WHOS.meetings);
    state.failCreate = "hoa_board_approval_votes";
    await expect(call(hand, id, { votes: [{ memberId: "mBd", vote: "no" }] })).rejects.toThrow();
    expect(table("hoa_board_approval_votes").map((v) => [v.member, v.vote])).toEqual([["mBd", "yes"]]);
    // Written in place once it goes through: still one row for her, now no.
    await call(hand, id, { votes: [{ memberId: "mBd", vote: "no" }, { memberId: "mD2", vote: "yes" }] });
    expect(table("hoa_board_approval_votes").map((v) => [v.member, v.vote])).toEqual([["mBd", "no"], ["mD2", "yes"]]);
    await call(hand, id, { votes: [{ memberId: "mBd", vote: null }] });
    expect(table("hoa_board_approval_votes").map((v) => v.member)).toEqual(["mD2"]);
  });

  it("a hand vote that lands as the vote closes is put back and refused, never left uncounted", async () => {
    const id = await atMeeting();
    await call(vote, id, { vote: "yes" });
    as(WHOS.meetings);
    // Another server closes the vote while the hand vote is being written.
    state.beforeRequest = (cmd) => {
      if (cmd.collection !== "hoa_board_approval_votes") return;
      state.beforeRequest = null;
      Object.assign(approvalRow(), { status: "passed", decided_at: "2027-01-14T19:00:00.000Z" });
    };
    await expect(call(hand, id, { votes: [{ memberId: "mBd", vote: "no" }, { memberId: "mD2", vote: "yes" }] })).rejects.toMatchObject({ statusCode: 409, data: { reason: "closed" } });
    expect(table("hoa_board_approval_votes").map((v) => [v.member, v.vote])).toEqual([["mBd", "yes"]]);
  });

  it("a hand vote is for a meeting vote, from a seat, an admin or the meetings grant, and never a stranger", async () => {
    const id = await atMeeting();
    as(WHO.tenant);
    await expect(call(hand, id, { votes: [] })).rejects.toMatchObject({ statusCode: 403 });
    as(WHOS.meetings);
    await expect(call(hand, id, { votes: [{ memberId: "mT", vote: "yes" }] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call(hand, id, { movedBy: "mT" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("a passed vote at a meeting names the vote and links to the work from the meeting page", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "abstain" });
    as(WHO.board);
    await call(close, id);
    const page = await motions(ev({ params: { id: "mt-1" }, query: { orgId: ORG } }));
    expect(page.motions).toHaveLength(1);
    expect(page.motions[0]).toMatchObject({ approval: { id, status: "passed" }, decision: { id: "dec-closed", title: "Lobby" }, roll: { yes: ["Bea Board"], abstain: ["Dee Dir"], notVoting: ["Eli Dirk"] } });
    expect(page.minutes).toMatchObject({ meetingId: "mt-1", posted: false });
    // Once posted, the approval and the meeting page link to the minutes.
    papers("mt-1", "minutes").status = "posted";
    papers("mt-1", "minutes").posted_blocks = papers("mt-1", "minutes").blocks;
    const res = await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }));
    expect(res.minutes).toMatchObject({ meetingId: "mt-1", posted: true, status: "posted" });
    expect(res.votes.map((v: any) => v.name)).toEqual(["Bea Board", "Dee Dir"]);
    as(WHO.tenant);
    await expect(motions(ev({ params: { id: "mt-1" }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 403 });
  });

  it("once decided, the record names the seats held then: a director who joined later is not listed as not voting", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "yes" });
    as(WHO.board);
    await call(close, id);
    approvalRow().decided_at = "2026-01-15T19:00:00.000Z";
    // Meg takes a seat after the vote.
    table("hoa_board_members").push({ id: "term-4", hoa_member: "mMt", status: "published", term_start: "2026-02-01", term_end: null });
    const page = await motions(ev({ params: { id: "mt-1" }, query: { orgId: ORG } }));
    expect(page.motions[0].roll).toMatchObject({ yes: ["Bea Board", "Dee Dir"], notVoting: ["Eli Dirk"] });
    expect(page.motions[0].roll.sentence).toMatch(/^Passed 2 to 0\./);
    const res = await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }));
    expect(res.seats.map((s: any) => s.name)).toEqual(["Bea Board", "Dee Dir", "Eli Dirk"]);
    expect(res.standing.notVoting).toEqual(["Eli Dirk"]);
  });

  it("a majority is not enough on a vote taken outside a meeting, and a tie fails at one", async () => {
    const id = await atMeeting();
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(hand, id, { votes: [{ memberId: "mBd", vote: "yes" }, { memberId: "mD2", vote: "no" }] });
    const res = await call(close, id);
    expect(res.approval).toMatchObject({ status: "failed", yes: 1, no: 1 });
    expect(res.outcome.sentence).toMatch(/^Failed 1 to 1\. A tie fails\./);
    expect(idea().status).toBe("declined");
    expect(blocksOf("mt-1", "minutes")[0].rows[0]).toMatchObject({ result: "failed", tally: "1 to 1" });
  });
});

describe("ratifying", () => {
  it("brings a passed sign-off to a later meeting: minutes row and agenda item, original date kept", async () => {
    const id = await newApproval();
    await call(decide, id, { status: "passed" });
    const decidedAt = approvalRow().decided_at;
    const res = await call(ratify, id, { meeting: "mt-2" });
    expect(res).toMatchObject({ approval: { status: "passed", meeting: { id: "mt-2" } }, minutes: "written", agenda: "written" });
    expect(approvalRow().decided_at).toBe(decidedAt);
    const row = blocksOf("mt-2", "minutes")[0].rows[0];
    expect(row).toMatchObject({ result: "passed", approval: id });
    expect(row.decision).toMatch(/^Ratified: .*Signed off by Bea Board on /);
    expect(blocksOf("mt-2", "agenda").find((b) => b.approval === id).text).toMatch(/^To ratify: /);
    await expect(call(ratify, id, { meeting: "mt-1" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_on_meeting" } });
  });

  it("refuses a motion that is not passed, or was passed at a meeting", async () => {
    const id = await newApproval();
    await expect(call(ratify, id, { meeting: "mt-1" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_ratifiable" } });
    await call(meeting, id, { meeting: "mt-1" });
    await call(method, id, { method: "meeting_vote" });
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(vote, id, { vote: "yes" });
    await call(close, id);
    await expect(call(ratify, id, { meeting: "mt-2" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("a board vote keeps its roll call in the ratifying row", async () => {
    const id = await newApproval();
    await call(method, id, { method: "board_vote" });
    for (const who of [WHO.board, WHOS.director2, WHOS.director3]) {
      as(who);
      await call(vote, id, { vote: "yes" });
    }
    as(WHO.board);
    await call(close, id);
    await call(ratify, id, { meeting: "mt-1" });
    expect(blocksOf("mt-1", "minutes")[0].rows[0]).toMatchObject({ tally: "3 to 0" });
    expect(blocksOf("mt-1", "minutes")[0].rows[0].decision).toContain("Yes: Bea Board, Dee Dir, Eli Dirk.");
  });

  it("the ratifying row is the roll call of the vote as it was, though the board has changed since", async () => {
    const id = await newApproval();
    await call(method, id, { method: "board_vote" });
    for (const who of [WHO.board, WHOS.director2, WHOS.director3]) {
      as(who);
      await call(vote, id, { vote: "yes" });
    }
    as(WHO.board);
    await call(close, id);
    // Dee leaves the board and someone new takes a seat.
    table("hoa_board_members").find((t) => t.id === "term-2")!.term_end = "2026-06-01";
    table("hoa_board_members").push({ id: "term-4", hoa_member: "mMt", status: "published", term_start: "2026-01-01", term_end: null });
    await call(ratify, id, { meeting: "mt-1" });
    const row = blocksOf("mt-1", "minutes")[0].rows[0];
    expect(row).toMatchObject({ tally: "3 to 0" });
    // Today's seats first, in the board's order; a director who has left after them.
    expect(row.decision).toContain("Yes: Bea Board, Eli Dirk, Dee Dir.");
    expect(row.decision).not.toContain("Not voting");
  });
});

describe("the read", () => {
  it("carries the seats, the named votes and what the caller may do", async () => {
    const id = await newApproval();
    await call(method, id, { method: "board_vote" });
    await call(vote, id, { vote: "abstain" });
    const res = await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }));
    expect(res).toMatchObject({ myVote: "abstain", can: { vote: true, voting: true, decide: true, runMeeting: true } });
    expect(res.seats).toHaveLength(3);
    expect(res.votes).toEqual([expect.objectContaining({ name: "Bea Board", vote: "abstain" })]);
    expect(res.standing).toMatchObject({ result: "failed" });
    as(WHO.admin);
    expect((await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }))).can).toMatchObject({ vote: false, voting: true });
    as(WHOS.meetings);
    expect((await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }))).can).toMatchObject({ decide: false, runMeeting: true });
  });
});

describe("the motion on the meeting room's screen", () => {
  Object.assign(RELATIONS, {
    hoa_poll_options_images: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
    hoa_poll_options: { poll: "hoa_polls" },
  });
  const look = (id: string, query: Record<string, string> = {}) => screen(ev({ params: { id }, query: { orgId: ORG, ...query } }));

  it("while open, says how many seats have voted and never who or how; a director gets their own vote", async () => {
    table("directus_files").push({ id: "f-dark" });
    table("hoa_poll_options_images").push({ id: "j1", hoa_poll_options_id: "o-b", directus_files_id: "f-dark", sort: 1 });
    const id = await newApproval();
    await call(meeting, id, { meeting: "mt-1" });
    await call(method, id, { method: "meeting_vote" });
    await call(vote, id, { vote: "yes" });
    as(WHOS.director2);
    await call(vote, id, { vote: "no" });

    const mine = await look(id);
    expect(mine).toMatchObject({
      open: true,
      turnout: "2 of 3 directors have voted",
      roll: null,
      option: { label: "Dark", cost: 18400, image: "/api/directus/assets/f-dark" },
      viewer: { canVote: true, myVote: "no" },
    });
    expect(JSON.stringify(mine)).not.toMatch(/Bea Board|Eli Dirk/);
    // The reads that follow leave the image out.
    expect((await look(id, { image: "0" })).option.image).toBeNull();

    as(WHO.admin);
    expect((await look(id)).viewer).toEqual({ canVote: false, myVote: null });
    as(WHO.tenant);
    await expect(look(id)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("once closed, names the roll call", async () => {
    const id = await newApproval();
    await call(meeting, id, { meeting: "mt-1" });
    await call(method, id, { method: "meeting_vote" });
    table("hoa_meetings").find((m) => m.id === "mt-1")!.quorum = "met";
    await call(hand, id, { votes: [{ memberId: "mBd", vote: "yes" }, { memberId: "mD2", vote: "yes" }, { memberId: "mD3", vote: "no" }] });
    await call(close, id);
    const res = await look(id);
    expect(res).toMatchObject({ status: "passed", open: false, viewer: { canVote: false } });
    expect(res.roll).toMatchObject({ result: "Passed 2 to 1.", yes: ["Bea Board", "Dee Dir"], no: ["Eli Dirk"] });
  });
});
