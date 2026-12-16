/**
 * A meeting's agenda and minutes (docs/plan-meeting-papers.md §8): who may read,
 * write and approve them, the stale-save 409, and that a draft never reaches a
 * member. Run against the in-memory Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { areaGate } from "./__fixtures__/presentations-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const send = vi.hoisted(() => ({
  logged: true,
  plan: vi.fn(async () => ({ audience: ["u1", "u2", "u3"], emailTo: ["u1", "u2"], addresses: [], bellTo: ["u1", "u2", "u3"], demo: false })),
  notice: vi.fn(async () => ({ skipped: null, told: 3, bell: 3, push: 0, email: 2, emailFailed: 0, already: 0, demo: false })),
  told: vi.fn(async () => new Set<string>()),
}));
vi.mock("#core/server/utils/meeting-paper-send", () => ({ memberClaim: (id: string) => `member-${id}`, planPaperSend: send.plan, sendPaperNotice: send.notice, alreadyToldUsers: send.told, paperVersionKey: () => "v" }));
vi.mock("#core/server/utils/reminders", () => ({ reminderSchema: async () => send.logged }));

const M = { all: uuid(4001), owners: uuid(4002), unpublished: uuid(4003), theirs: uuid(4004), approver: uuid(4005) };
const WHO = {
  admin: PERSONAS.admin,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  helper: { userId: uuid(8), memberId: uuid(18), residency: "tenant", helps: ["meetings"] } as Who,
  /** A board seat with no meetings grant. */
  board: { ...PERSONAS.board, residency: "tenant" } as Who,
  /** A manager with some other grant. */
  otherManager: PERSONAS.manager,
  owner: { ...PERSONAS.owner, residency: "owner" } as Who,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Who,
  outsider: PERSONAS.outsider,
  nobody: PERSONAS.nobody,
};

const meeting = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  organization: ORG,
  title: "Board meeting",
  type: "board",
  status: "scheduled",
  meeting_date: "2999-01-01T18:00:00Z",
  agenda: "Call to order\nAdjournment",
  minutes: null,
  is_published: true,
  target_audience: "all",
  ...over,
});
const block = (text: string) => ({ type: "item", id: `i-${text}`, text, children: [] });
const DRAFT = "SECRET DRAFT WORDING";

function db(): Db {
  return {
    ...seed(),
    hoa_meetings: [
      meeting(M.all),
      meeting(M.owners, { target_audience: "owners" }),
      meeting(M.unpublished, { is_published: false }),
      meeting(M.theirs, { organization: OTHER }),
      meeting(M.approver),
    ],
    hoa_meeting_papers: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};

let get: Call, put: Call, post: Call, approve: Call;
beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  const base = "#core/server/api/org/meetings/[id]/papers";
  get = await route(`${base}/[kind].get`);
  put = await route(`${base}/[kind].put`);
  post = await route(`${base}/[kind]/post.post`);
  approve = await route(`${base}/[kind]/approve.post`);
});
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
});

const q = (meetingId = M.all, kind = "agenda", orgId = ORG) => ({ params: { id: meetingId, kind }, query: { orgId }, body: { orgId } });
const save = (blocks: unknown[], extra: Record<string, unknown> = {}, meetingId = M.all, kind = "agenda") =>
  put({ params: { id: meetingId, kind }, body: { orgId: ORG, blocks, ...extra } });
const rows = () => state.db.hoa_meeting_papers!;
const texts = (blocks: any[]) => blocks.map((b) => b.text);
/** Directus stamps date_updated on every write; the fake does not. */
const touch = (stamp: string) => rows().forEach((r) => (r.date_updated = stamp));

describe("GET papers/[kind]", () => {
  it("refuses without a session, without an orgId, for a bad kind, and for someone with no place in the community", async () => {
    state.who = WHO.nobody;
    await expect(get(q())).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.owner;
    await expect(get({ params: { id: M.all, kind: "agenda" }, query: {} })).rejects.toMatchObject({ statusCode: 400 });
    await expect(get(q(M.all, "notes"))).rejects.toMatchObject({ statusCode: 400 });
    state.who = WHO.outsider;
    await expect(get(q())).rejects.toMatchObject({ statusCode: 403 });
  });

  it("is a 404 for a meeting the member may not see: unpublished, another audience, another community", async () => {
    state.who = WHO.tenant;
    await expect(get(q(M.owners))).rejects.toMatchObject({ statusCode: 404 });
    await expect(get(q(M.unpublished))).rejects.toMatchObject({ statusCode: 404 });
    await expect(get(q(M.theirs))).rejects.toMatchObject({ statusCode: 404 });
  });

  it("gives a member nothing before posting, and says nothing about a draft that exists", async () => {
    state.who = WHO.admin;
    await save([block(DRAFT)]);
    for (const who of [WHO.owner, WHO.tenant, WHO.board]) {
      state.who = who;
      const out = await get(q());
      expect(out).toEqual({ kind: "agenda", paper: null });
      expect(JSON.stringify(out)).not.toContain(DRAFT);
    }
  });

  it("gives a member the posted version only, never the working copy", async () => {
    await save([block("Posted wording")]);
    await post(q());
    await save([block(DRAFT)], { date_updated: rows()[0]!.date_created });
    expect(rows()[0]!.blocks[0].text).toBe(DRAFT);
    for (const who of [WHO.owner, WHO.tenant, WHO.board]) {
      state.who = who;
      const out = await get(q());
      expect(texts(out.paper.blocks)).toEqual(["Posted wording"]);
      expect(Object.keys(out.paper).sort()).toEqual(["approved_at", "blocks", "posted_at", "revised_at", "status"]);
      const text = JSON.stringify(out);
      expect(text).not.toContain(DRAFT);
      expect(text).not.toMatch(/posted_blocks|has_changes|date_updated/);
    }
  });

  it("gives whoever works meetings the draft, the posted copy, and a seed from the old text when there is no paper", async () => {
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      const empty = await get(q());
      expect(empty.paper).toBeNull();
      expect(texts(empty.seed)).toEqual(["Call to order", "Adjournment"]);
    }
    state.who = WHO.admin;
    await save([block("Mine")]);
    state.who = WHO.helper;
    const out = await get(q());
    expect(texts(out.paper.blocks)).toEqual(["Mine"]);
    expect(out.paper).toMatchObject({ status: "draft", posted_blocks: null, has_changes: false });
    expect(out.seed).toEqual([]);
  });

  it("lets a draft meeting's paper be read by whoever works meetings, and no one else", async () => {
    await save([block("x")], {}, M.unpublished);
    state.who = WHO.owner;
    await expect(get(q(M.unpublished))).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.manager;
    expect((await get(q(M.unpublished))).paper.blocks).toHaveLength(1);
  });

  it("answers 'no paper' rather than an error until the collection exists", async () => {
    const real = (globalThis as any).getTypedDirectus();
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (op: any) => {
        if (op.collection === "hoa_meeting_papers") throw Object.assign(new Error("no such collection"), { statusCode: 403 });
        return real.request(op);
      },
    }));
    try {
      state.who = WHO.owner;
      expect(await get(q())).toEqual({ kind: "agenda", paper: null });
      state.who = WHO.admin;
      expect((await get(q())).paper).toBeNull();
      await expect(save([block("x")])).rejects.toMatchObject({ statusCode: 503 });
    } finally {
      vi.stubGlobal("getTypedDirectus", () => real);
    }
  });
});

describe("PUT papers/[kind]", () => {
  it("lets whoever works meetings save, and refuses everyone else (a board seat included)", async () => {
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      state.db = db();
      expect((await save([block("a")])).paper.blocks).toHaveLength(1);
    }
    for (const who of [WHO.board, WHO.otherManager, WHO.owner, WHO.tenant, WHO.outsider]) {
      state.who = who;
      await expect(save([block("a")]), who.userId ?? "").rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.nobody;
    await expect(save([block("a")])).rejects.toMatchObject({ statusCode: 401 });
    expect(rows()).toHaveLength(1);
  });

  it("is a 404 for another community's meeting, and checks the community before it writes", async () => {
    await expect(save([block("a")], {}, M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    expect(rows()).toHaveLength(0);
  });

  it("creates a draft authored as the caller, one row per meeting and kind", async () => {
    const out = await save([block("a")]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ meeting: M.all, organization: ORG, kind: "agenda", status: "draft", posted_blocks: null, paper_key: `${M.all}:agenda`, user_created: ID.userAdmin });
    expect(out.paper).toMatchObject({ status: "draft", posted_blocks: null });
    await save([block("a")], { date_updated: out.paper.date_updated }, M.all, "agenda");
    await save([{ type: "paragraph", text: "m" }], {}, M.all, "minutes");
    expect(rows().map((r) => r.paper_key).sort()).toEqual([`${M.all}:agenda`, `${M.all}:minutes`].sort());
  });

  it("saves over its own copy and refuses a stale one with a 409", async () => {
    const first = await save([block("one")]);
    touch("2026-12-01T10:00:00.000Z");
    // The editor that last read the paper before that save.
    await expect(save([block("lost")], { date_updated: first.paper.date_updated })).rejects.toMatchObject({ statusCode: 409, data: { date_updated: "2026-12-01T10:00:00.000Z" } });
    expect(rows()[0]!.blocks[0].text).toBe("one");
    // Another way of printing the same instant is the same copy.
    const ok = await save([block("two")], { date_updated: "2026-12-01T10:00:00Z" });
    expect(texts(ok.paper.blocks)).toEqual(["two"]);
  });

  it("refuses a save with no date_updated over a paper that exists, and one that names a paper that does not", async () => {
    await save([block("one")]);
    await expect(save([block("two")])).rejects.toMatchObject({ statusCode: 409 });
    state.db = db();
    await expect(save([block("two")], { date_updated: "2026-12-01T10:00:00Z" })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("strips unknown fields, names the limit it refuses, and rejects a body that is not blocks", async () => {
    const out = await save([{ ...block("a"), html: "<b>x</b>", onclick: "x" }, { type: "script", text: "x" }]);
    expect(Object.keys(rows()[0]!.blocks[0]).sort()).toEqual(["children", "id", "text", "type"]);
    expect(out.paper.blocks).toHaveLength(1);
    state.db = db();
    await expect(save([{ type: "paragraph", text: "x".repeat(20001) }])).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("20,000") });
    await expect(save(Array.from({ length: 401 }, () => ({ type: "paragraph", text: "x" })))).rejects.toMatchObject({ statusCode: 400 });
    await expect(put({ params: { id: M.all, kind: "agenda" }, body: { orgId: ORG, blocks: "nope" } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(save([], {}, M.all, "notes")).rejects.toMatchObject({ statusCode: 400 });
    expect(rows()).toHaveLength(0);
  });
});

describe("POST papers/[kind]/post", () => {
  it("is for whoever works meetings", async () => {
    await save([block("a")]);
    for (const who of [WHO.board, WHO.owner, WHO.tenant, WHO.outsider]) {
      state.who = who;
      await expect(post(q())).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(rows()[0]!.posted_blocks).toBeNull();
    for (const who of [WHO.manager, WHO.helper]) {
      state.who = who;
      expect((await post(q())).paper.status).toBe("posted");
    }
  });

  it("needs a published meeting, a paper, and something in it", async () => {
    await expect(post(q())).rejects.toMatchObject({ statusCode: 404 });
    await save([block("a")], {}, M.unpublished);
    await expect(post(q(M.unpublished))).rejects.toMatchObject({ statusCode: 409 });
    await save([{ type: "paragraph", text: "" }]);
    await expect(post(q())).rejects.toMatchObject({ statusCode: 400 });
    expect(rows().every((r) => r.posted_blocks == null)).toBe(true);
  });

  it("a dry run writes nothing", async () => {
    await save([block("a"), block("b")]);
    const out = await post({ ...q(), body: { orgId: ORG, dryRun: true } });
    expect(out).toMatchObject({ dryRun: true, revising: false, blockCount: 2, recipients: 2, notified: 3, demo: false, audience: "all", emailBlocked: null });
    expect(send.notice).not.toHaveBeenCalled();
    expect(rows()[0]!.posted_blocks).toBeNull();
    expect(state.db.hoa_meetings!.find((m) => m.id === M.all)!.agenda).toBe("Call to order\nAdjournment");
  });

  it("a dry run counts who a send would really reach: bell without email, and not people already told", async () => {
    await save([block("a")]);
    send.plan.mockResolvedValueOnce({ audience: ["u1", "u2", "u3"], emailTo: ["u1"], addresses: [], bellTo: ["u1", "u2"], demo: false });
    send.told.mockResolvedValueOnce(new Set(["u2"]));
    const out = await post({ ...q(), body: { orgId: ORG, dryRun: true } });
    expect(out).toMatchObject({ recipients: 1, notified: 1, alreadyTold: 1, emailBlocked: null });
  });

  it("without the reminder log nothing can go, so the dry run promises no email and no bell", async () => {
    await save([block("a")]);
    send.logged = false;
    try {
      expect(await post({ ...q(), body: { orgId: ORG, dryRun: true } })).toMatchObject({ recipients: 0, notified: 0, emailBlocked: "no-log" });
    } finally {
      send.logged = true;
    }
  });

  it("a demo community offers the bell and push but no email", async () => {
    await save([block("a")]);
    send.plan.mockResolvedValueOnce({ audience: ["u1", "u2"], emailTo: [], addresses: [], bellTo: ["u1", "u2"], demo: true });
    expect(await post({ ...q(), body: { orgId: ORG, dryRun: true } })).toMatchObject({ recipients: 0, notified: 2, demo: true });
  });

  describe("the send choice", () => {
    beforeEach(() => send.notice.mockClear());
    const withSend = (send: boolean | undefined) => ({ ...q(), body: { orgId: ORG, send } });

    it("posting without the tick sends nothing and stamps no send", async () => {
      await save([block("a")]);
      const out = await post(withSend(false));
      expect(send.notice).not.toHaveBeenCalled();
      expect(out.notice).toBeNull();
      expect(rows()[0]!.sent_at ?? null).toBeNull();
    });

    it("with the tick it tells the audience once and stamps sent_at and sent_count", async () => {
      await save([block("a")]);
      const out = await post(withSend(true));
      expect(send.notice).toHaveBeenCalledOnce();
      expect(send.notice.mock.calls[0]![0]).toMatchObject({ orgId: ORG, kind: "agenda", revised: false });
      expect(out.notice).toMatchObject({ email: 2 });
      expect(rows()[0]!.sent_at).toBeTruthy();
      expect(rows()[0]!.sent_count).toBe(2);
    });

    it("a send that sent nobody stamps nothing, and one that throws never undoes the post", async () => {
      await save([block("a")]);
      send.notice.mockResolvedValueOnce({ skipped: "already-sent", told: 0, bell: 0, push: 0, email: 0, emailFailed: 0, already: 3, demo: false } as any);
      await post(withSend(true));
      expect(rows()[0]!.sent_at ?? null).toBeNull();
      send.notice.mockRejectedValueOnce(new Error("boom"));
      const out = await post(withSend(true));
      expect(out.notice).toEqual({ error: true });
      expect(rows()[0]).toMatchObject({ status: "posted" });
    });

    it("a repost with the tick sends for the new version (revised: true)", async () => {
      await save([block("v1")]);
      await post(withSend(false));
      await post(withSend(true));
      expect(send.notice.mock.calls[0]![0]).toMatchObject({ revised: true });
    });
  });

  it("freezes the blocks and rewrites the plain-text mirror on the meeting", async () => {
    await save([block("Call to order"), { ...block("Reserves"), children: [block("Study")] }]);
    const out = await post(q());
    expect(out).toMatchObject({ dryRun: false, paper: { status: "posted", has_changes: false } });
    expect(rows()[0]).toMatchObject({ status: "posted", posted_by: ID.userAdmin, revised_at: null });
    expect(rows()[0]!.posted_blocks).toEqual(rows()[0]!.blocks);
    expect(state.db.hoa_meetings!.find((m) => m.id === M.all)!.agenda).toBe("1. Call to order\n2. Reserves\n   a. Study");
    expect(state.db.hoa_meetings!.find((m) => m.id === M.all)!.minutes).toBeNull();
  });

  it("reposting replaces what members see, stamps the revision, and an edit alone changes nothing for them", async () => {
    await save([block("v1")]);
    await post(q());
    const stamp = "2026-12-02T09:00:00.000Z";
    touch(stamp);
    const edited = await save([block("v2")], { date_updated: stamp });
    expect(edited.paper).toMatchObject({ status: "posted", has_changes: true });
    state.who = WHO.owner;
    expect(texts((await get(q())).paper.blocks)).toEqual(["v1"]);
    state.who = WHO.admin;
    expect((await post({ ...q(), body: { orgId: ORG, dryRun: true } })).revising).toBe(true);
    await post(q());
    expect(rows()[0]!.revised_at).not.toBeNull();
    expect(state.db.hoa_meetings!.find((m) => m.id === M.all)!.agenda).toBe("1. v2");
    state.who = WHO.owner;
    expect(texts((await get(q())).paper.blocks)).toEqual(["v2"]);
  });

  it("refuses to post a copy that has since changed", async () => {
    const first = await save([block("seen")]);
    touch("2026-12-03T00:00:00.000Z");
    await expect(post({ ...q(), body: { orgId: ORG, date_updated: first.paper.date_updated } })).rejects.toMatchObject({ statusCode: 409 });
    expect(rows()[0]!.posted_blocks).toBeNull();
  });
});

describe("POST papers/minutes/approve", () => {
  const postMinutes = async () => {
    await save([{ type: "paragraph", text: "We met." }], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
  };
  const approveBody = (extra: Record<string, unknown> = {}, id = M.all, kind = "minutes") => ({ params: { id, kind }, body: { orgId: ORG, ...extra } });

  it("is for an admin or a board seat, not for whoever merely works meetings", async () => {
    await postMinutes();
    for (const who of [WHO.manager, WHO.helper, WHO.otherManager, WHO.owner, WHO.tenant, WHO.outsider]) {
      state.who = who;
      await expect(approve(approveBody()), who.userId ?? "").rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.nobody;
    await expect(approve(approveBody())).rejects.toMatchObject({ statusCode: 401 });
    expect(rows()[0]!.status).toBe("posted");
    state.who = WHO.board;
    expect((await approve(approveBody({ date: "2027-01-14", atMeeting: M.approver }))).paper).toMatchObject({ status: "approved", approved_at: "2027-01-14", approved_at_meeting: M.approver });
  });

  it("an admin approves; members then see the approval", async () => {
    await postMinutes();
    const out = await approve(approveBody());
    expect(out.paper.status).toBe("approved");
    expect(rows()[0]!.approved_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    state.who = WHO.owner;
    const seen = (await get(q(M.all, "minutes"))).paper;
    expect(seen).toMatchObject({ status: "approved" });
    expect(seen.approved_at).toBe(rows()[0]!.approved_at);
  });

  it("the minutes read says who may approve, exactly as the approve route decides, and the agenda read never does", async () => {
    await save([block("Posted wording")], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
    for (const [who, may] of [[WHO.admin, true], [WHO.board, true], [WHO.manager, false], [WHO.helper, false], [WHO.owner, false], [WHO.tenant, false]] as const) {
      state.who = who;
      expect((await get(q(M.all, "minutes"))).may_approve === true).toBe(may);
      expect(await get(q(M.all, "agenda"))).not.toHaveProperty("may_approve");
      const tried = await approve(approveBody()).then(() => true, (e) => (expect(e.statusCode).toBe(403), false));
      expect(tried).toBe(may);
    }
  });

  it("refuses an approval of a version the approver has not read", async () => {
    await save([block("First")], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
    const read = rows()[0]!.posted_at;
    rows()[0]!.revised_at = "2999-02-01T00:00:00.000Z";
    state.who = WHO.board;
    await expect(approve(approveBody({ seen: read }))).rejects.toMatchObject({ statusCode: 409 });
    expect(rows()[0]!.status).toBe("posted");
    expect((await approve(approveBody({ seen: "2999-02-01T00:00:00Z" }))).paper.status).toBe("approved");
  });

  it("approves minutes only, only once posted, and only against this community's meeting", async () => {
    await expect(approve(approveBody({}, M.all, "agenda"))).rejects.toMatchObject({ statusCode: 400 });
    await expect(approve(approveBody())).rejects.toMatchObject({ statusCode: 409 });
    await save([{ type: "paragraph", text: "draft" }], {}, M.all, "minutes");
    await expect(approve(approveBody())).rejects.toMatchObject({ statusCode: 409 });
    await post(q(M.all, "minutes"));
    await expect(approve(approveBody({ atMeeting: M.theirs }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(approve(approveBody({ date: "January 14" }))).rejects.toMatchObject({ statusCode: 400 });
    expect(rows()[0]!.status).toBe("posted");
  });

  it("a repost of approved minutes asks for a new approval", async () => {
    await postMinutes();
    await approve(approveBody());
    touch("2026-12-05T00:00:00.000Z");
    await save([{ type: "paragraph", text: "changed" }], { date_updated: "2026-12-05T00:00:00.000Z" }, M.all, "minutes");
    await post(q(M.all, "minutes"));
    expect(rows()[0]).toMatchObject({ status: "posted", approved_at: null, approved_at_meeting: null });
  });
});
