/**
 * POST /api/org/ideas/:id/status (docs/spec-ideas.md, "Statuses and the
 * loop", "The ledger", "Notifications"; Decided 6 and 9): who may move an
 * idea; the transition table; the history row (actor = the runner); the
 * ledger row, written once, of the right type, never naming the author, with
 * reversals and the reconsideration carrying what they set aside; and the
 * notices: the author unless they moved it, supporters on voting, approved,
 * declined and done, and no anonymous author's name anywhere. Against the
 * in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let move: Handler, getOne: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  move = (await import("#core/server/api/org/ideas/[id]/status.post")).default as Handler;
  getOne = (await import("#core/server/api/org/ideas/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.admin;
  state.requests = [];
  state.notices = [];
  state.ledger = [];
  state.failLedger = false;
});

const as = (who: (typeof WHO)[keyof typeof WHO]) => (state.who = who);
const to = (id: string, status: string, note?: string) => move(ev({ params: { id }, body: { orgId: ORG, status, ...(note !== undefined ? { note } : {}) } }));
const idea = (id: string) => state.db.hoa_ideas!.find((i) => i.id === id)!;
const events = (id: string) => state.db.hoa_idea_events!.filter((e) => e.idea === id);
const noticesTo = (user: string) => state.notices!.filter((n) => n.recipientUserIds.includes(user));
/** The anonymous idea's author, every way they could be named. */
const AUTHOR_MARKS = [`"uA"`, `"mA"`, "Jane", "Ames"];

describe("who may move an idea", () => {
  it("whoever runs ideas: admin, board seat, feedback manager", async () => {
    for (const [who, from, next] of [
      [WHO.admin, "submitted", "under_review"],
      [WHO.board, "under_review", "submitted"],
      [WHO.manager, "submitted", "under_review"],
    ] as const) {
      as(who);
      expect(idea("i-named").status).toBe(from);
      expect((await to("i-named", next)).to).toBe(next);
    }
  });

  it("401 without a session; 403 for members who do not run ideas; 404 for another community's idea", async () => {
    as(WHO.nobody);
    await expect(to("i-named", "under_review")).rejects.toMatchObject({ statusCode: 401 });
    for (const who of [WHO.author, WHO.ownerB, WHO.tenant, WHO.projects]) {
      as(who);
      await expect(to("i-named", "under_review")).rejects.toMatchObject({ statusCode: 403 });
    }
    as(WHO.pending);
    await expect(to("i-named", "under_review")).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.admin);
    await expect(to("i-foreign", "under_review")).rejects.toMatchObject({ statusCode: 404 });
    expect(idea("i-named").status).toBe("submitted");
    expect(events("i-named")).toHaveLength(1);
  });

  it("reads once: the role context, the idea, its supporters, the community's and the caller's names", async () => {
    await to("i-named", "under_review");
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"))).toEqual(["batch+context"]);
  });
});

describe("the transition table", () => {
  it("refuses a move the table does not allow, an unchanged status and an unknown one", async () => {
    await expect(to("i-approved", "submitted")).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_allowed" } });
    await expect(to("i-approved", "approved")).rejects.toMatchObject({ statusCode: 409, data: { reason: "unchanged" } });
    await expect(to("i-approved", "archived")).rejects.toMatchObject({ statusCode: 400, data: { reason: "unknown_status" } });
    expect(events("i-approved")).toHaveLength(0);
    expect(state.ledger).toEqual([]);
  });

  it("declining needs a note, at most 1 000 characters", async () => {
    await expect(to("i-named", "declined")).rejects.toMatchObject({ statusCode: 400, data: { reason: "note_required" } });
    await expect(to("i-named", "declined", "   ")).rejects.toMatchObject({ statusCode: 400, data: { reason: "note_required" } });
    await expect(to("i-named", "declined", "x".repeat(1001))).rejects.toMatchObject({ statusCode: 400, data: { reason: "note_too_long" } });
    expect(idea("i-named").status).toBe("submitted");
  });

  it("voting by hand needs a linked decision, and an open one", async () => {
    await expect(to("i-named", "voting")).rejects.toMatchObject({ statusCode: 409, data: { reason: "no_decision" } });
    // i-anon's decision is a draft.
    await expect(to("i-anon", "voting")).rejects.toMatchObject({ statusCode: 409, data: { reason: "decision_not_open" } });
    state.db.hoa_polls!.find((p) => p.id === "dec-draft")!.status = "closed";
    await expect(to("i-anon", "voting")).rejects.toMatchObject({ statusCode: 409, data: { reason: "decision_not_open" } });
    expect(events("i-anon")).toHaveLength(2);
    idea("i-anon").decision = "dec-open";
    const res = await to("i-anon", "voting");
    expect(res.idea.status).toBe("voting");
  });
});

describe("what a change writes", () => {
  it("the history row (actor = the runner), the status, its note and time", async () => {
    as(WHO.board);
    const before = Date.now();
    const res = await to("i-named", "under_review", "  Looking into it  ");
    const row = idea("i-named");
    expect(row).toMatchObject({ status: "under_review", status_note: "Looking into it" });
    expect(Date.parse(row.status_changed_at)).toBeGreaterThanOrEqual(before);
    const [, last] = events("i-named");
    expect(last).toMatchObject({ organization: ORG, from_status: "submitted", to_status: "under_review", note: "Looking into it", actor: "uBd", at: row.status_changed_at });
    expect(res).toMatchObject({ from: "submitted", to: "under_review", ledger: null, recorded: false, recordError: null });
    expect(res.idea).toMatchObject({ status: "under_review", statusNote: "Looking into it" });
  });

  it("a move with no note clears the previous note", async () => {
    await to("i-anon", "approved");
    expect(idea("i-anon").status_note).toBeNull();
  });

  it("the detail offers runners the next statuses, and the new history", async () => {
    await to("i-named", "under_review");
    const res = await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }));
    expect(res.can.nextStatuses).toEqual(["voting", "approved", "declined", "submitted"]);
    expect(res.history.map((h: any) => h.to)).toEqual(["submitted", "under_review"]);
    as(WHO.tenant);
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can.nextStatuses).toEqual([]);
  });
});

describe("the ledger", () => {
  it("submitted, under review and voting write no row", async () => {
    await to("i-named", "under_review");
    await to("i-named", "submitted");
    idea("i-anon").decision = "dec-open";
    await to("i-anon", "voting");
    expect(state.ledger).toEqual([]);
  });

  it("an approval: idea_approved, owner-visible, the runner as actor, the idea's facts, no author", async () => {
    as(WHO.board);
    const res = await to("i-anon", "approved", "Approved at the December meeting");
    expect(res).toMatchObject({ ledger: "idea_approved", recorded: true });
    // The board seat's Approve also leaves the board's own row, as the panel does.
    expect(state.ledger!.map((e) => e.event_type)).toEqual(["idea_approved", "board_approval_passed"]);
    const [entry] = state.ledger!;
    expect(entry).toMatchObject({
      organization: ORG,
      event_type: "idea_approved",
      visibility: "owners",
      actor_user: "uBd",
      actor_name: "Bea Board",
      summary: "Idea “Quiet hours” was approved: Approved at the December meeting.",
    });
    expect(entry.payload).toMatchObject({
      idea_id: "i-anon",
      title: "Quiet hours",
      category: "Parking",
      status: "approved",
      previous_status: "under_review",
      replaces: null,
      decision_id: "dec-draft",
      decision_title: "Draft vote",
      project_id: "proj-hidden",
      support_count: 1,
    });
    const text = JSON.stringify(entry);
    for (const mark of AUTHOR_MARKS) expect(text, mark).not.toContain(mark);
  });

  it("a named idea's author is not in the ledger either", async () => {
    await to("i-named", "declined", "Not this year");
    expect(state.ledger!.map((e) => e.event_type)).toEqual(["idea_declined"]);
    const text = JSON.stringify(state.ledger);
    for (const mark of AUTHOR_MARKS) expect(text, mark).not.toContain(mark);
  });

  it("a reversal carries the outcome it replaces, with that outcome's note and time", async () => {
    Object.assign(idea("i-approved"), { status_note: "Go ahead", status_changed_at: "2026-11-06T10:00:00.000Z" });
    await to("i-approved", "declined", "Quotes came in at twice the estimate");
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger![0]).toMatchObject({
      event_type: "idea_declined",
      payload: { replaces: "approved", previous_status: "approved", replaced_note: "Go ahead", replaced_at: "2026-11-06T10:00:00.000Z" },
    });
  });

  it("done → approved is a reversal; approved → done is not", async () => {
    await to("i-approved", "done");
    await to("i-approved", "approved", "Reopened: snagging list");
    expect(state.ledger!.map((e) => [e.event_type, e.payload.replaces])).toEqual([
      ["idea_done", null],
      ["idea_approved", "done"],
    ]);
  });

  it("declined → under_review writes idea_reconsidered, naming the decline it sets aside (Decided 9)", async () => {
    await to("i-named", "declined", "Reserve study covers it");
    const declinedAt = idea("i-named").status_changed_at;
    await to("i-named", "under_review", "New quotes are in");
    expect(state.ledger!.map((e) => e.event_type)).toEqual(["idea_declined", "idea_reconsidered"]);
    expect(state.ledger![1]).toMatchObject({
      visibility: "owners",
      actor_user: "uAd",
      payload: { status: "under_review", replaces: "declined", replaced_note: "Reserve study covers it", replaced_at: declinedAt, note: "New quotes are in" },
    });
    const text = JSON.stringify(state.ledger);
    for (const mark of AUTHOR_MARKS) expect(text, mark).not.toContain(mark);
  });

  it("is written once under a double click: the second request is a 409 and writes nothing", async () => {
    const results = await Promise.allSettled([to("i-anon", "approved"), to("i-anon", "approved")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ statusCode: 409, data: { reason: "changed" } });
    expect(state.ledger!.filter((e) => e.event_type === "idea_approved")).toHaveLength(1);
    expect(state.ledger!.filter((e) => e.event_type === "board_approval_passed")).toHaveLength(1);
    expect(events("i-anon").filter((e) => e.to_status === "approved")).toHaveLength(1);
    expect(noticesTo("uA")).toHaveLength(1);
  });

  it("the same move later, after another change, is a new row", async () => {
    await to("i-named", "under_review");
    await new Promise((r) => setTimeout(r, 2));
    await to("i-named", "submitted");
    await new Promise((r) => setTimeout(r, 2));
    await to("i-named", "under_review");
    expect(events("i-named").filter((e) => e.to_status === "under_review")).toHaveLength(2);
  });

  it("a failed ledger write keeps the change and says so", async () => {
    state.failLedger = true;
    const res = await to("i-anon", "approved");
    expect(res).toMatchObject({ recorded: false, recordError: "ledger down" });
    expect(idea("i-anon").status).toBe("approved");
  });
});

describe("the notices", () => {
  it("the author on every change, with the note, in the app only", async () => {
    as(WHO.board);
    await to("i-named", "under_review");
    await to("i-named", "declined", "Covered by the reserve study");
    const mine = noticesTo("uA");
    expect(mine.map((n) => n.subject)).toEqual(["The board is reviewing your idea “Bike racks”", "Your idea “Bike racks” is not going ahead"]);
    expect(mine[1]).toMatchObject({ category: "request", collection: "hoa_ideas", item: "i-named", path: "/ideas/i-named", message: "The board's note: Covered by the reserve study" });
    expect(state.notices!.every((n) => !n.email)).toBe(true);
  });

  it("not the author when they moved it themselves", async () => {
    idea("i-named").user_created = "uAd"; // the admin's own idea
    await to("i-named", "under_review");
    expect(state.notices).toEqual([]);
  });

  it("supporters on voting, approved, declined and done; not on review moves; never the runner who moved it", async () => {
    state.db.hoa_idea_supports!.push({ id: "s-2", idea: "i-anon", organization: ORG, member: "mBd", user: "uBd" });
    idea("i-anon").decision = "dec-open";
    as(WHO.board);
    await to("i-anon", "submitted");
    expect(noticesTo("uB")).toEqual([]);
    await to("i-anon", "voting");
    const [vote] = noticesTo("uB");
    expect(vote).toMatchObject({ category: "announcement", subject: "An idea you support, “Quiet hours”, was put to a vote", path: "/polls/dec-open" });
    expect(noticesTo("uBd")).toEqual([]);
    await to("i-anon", "approved");
    await to("i-anon", "declined", "Budget");
    expect(noticesTo("uB").map((n) => n.subject)).toEqual([
      "An idea you support, “Quiet hours”, was put to a vote",
      "An idea you support, “Quiet hours”, was approved",
      "An idea you support, “Quiet hours”, is not going ahead",
    ]);
  });

  it("an anonymous author's name is in no notice, to anyone", async () => {
    idea("i-anon").decision = "dec-open";
    for (const [status, note] of [["voting", undefined], ["approved", "Yes"], ["done", undefined]] as const) await to("i-anon", status, note);
    expect(state.notices!.length).toBeGreaterThan(0);
    for (const n of state.notices!) {
      const text = JSON.stringify({ subject: n.subject, message: n.message, path: n.path });
      for (const mark of ["Jane", "Ames"]) expect(text, mark).not.toContain(mark);
    }
    // The author still hears, as the author.
    expect(noticesTo("uA").length).toBe(3);
  });
});
