/**
 * A meeting's audience on the member routes (docs/spec-meeting-audience.md):
 * the list leaves out a meeting that does not reach the caller; its RSVP,
 * calendar file and comments answer 404; whoever works meetings and a board
 * seat see every published meeting (the work rule every one, published or
 * not); another community's meeting is a 404. Run against the in-memory
 * Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
const posting = { paused: false };
vi.mock("#core/server/utils/member-restrictions", () => ({
  requireCanPost: async () => {
    if (posting.paused) throw Object.assign(new Error("Your posting is paused in this community."), { statusCode: 403 });
    return { status: "active", restricted: false, canPost: true };
  },
}));

const M = {
  all: uuid(3001),
  owners: uuid(3002),
  tenants: uuid(3003),
  board: uuid(3004),
  /** Owners only, not published. */
  draft: uuid(3005),
  theirs: uuid(3006),
  /** An audience no one is in. */
  odd: uuid(3007),
};
const C = { plain: uuid(3101), internal: uuid(3102), hiddenBob: uuid(3103), hiddenAnn: uuid(3104) };

/** `org`: the community the persona's seat is in. */
type Caller = Who & { org?: string };
const WHO = {
  admin: PERSONAS.admin as Caller,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Caller,
  helper: { userId: uuid(8), memberId: uuid(18), residency: "tenant", helps: ["meetings"] } as Caller,
  board: { ...PERSONAS.board, residency: "tenant" } as Caller,
  owner: { ...PERSONAS.owner, residency: "owner" } as Caller,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Caller,
  noResidency: { userId: uuid(10), memberId: uuid(20) } as Caller,
  /** An admin of the other community only. */
  theirAdmin: { ...PERSONAS.admin, org: OTHER } as Caller,
  outsider: PERSONAS.outsider as Caller,
  nobody: PERSONAS.nobody as Caller,
};

const FUTURE = "2999-01-01T18:00:00Z";
const meeting = (id: string, target_audience: string | null, over: Record<string, unknown> = {}) => ({
  id,
  organization: ORG,
  title: `Meeting ${target_audience}`,
  type: "board",
  status: "scheduled",
  meeting_date: FUTURE,
  location: "Clubhouse",
  agenda: "<p>Agenda</p>",
  minutes: null,
  is_published: true,
  target_audience,
  date_created: "2026-11-01T00:00:00Z",
  ...over,
});
const comment = (id: string, user: string, over: Record<string, unknown> = {}) => ({
  id,
  organization: ORG,
  target_collection: "hoa_meetings",
  target_id: M.owners,
  status: "published",
  body: "<p>Hi</p>",
  is_internal: false,
  is_hidden: false,
  user_created: user,
  date_created: "2026-11-02T00:00:00Z",
  ...over,
});

function db(): Db {
  return {
    ...seed(),
    hoa_meetings: [
      meeting(M.all, "all"),
      meeting(M.owners, "owners"),
      meeting(M.tenants, "tenants"),
      meeting(M.board, "board_members"),
      meeting(M.draft, "owners", { is_published: false }),
      meeting(M.theirs, "all", { organization: OTHER }),
      meeting(M.odd, "residents_abroad"),
    ],
    hoa_meeting_rsvps: [{ id: uuid(3201), organization: ORG, meeting: M.owners, member: ID.memberBob, response: "going", rsvp_key: `${M.owners}:${ID.memberBob}` }],
    hoa_comments: [
      comment(C.plain, ID.userAnn),
      comment(C.internal, ID.userAnn, { is_internal: true }),
      comment(C.hiddenBob, ID.userBob, { is_hidden: true }),
      comment(C.hiddenAnn, ID.userAnn, { is_hidden: true }),
      comment(uuid(3105), ID.userAnn, { status: "deleted" }),
      comment(uuid(3106), ID.userAnn, { target_id: M.all }),
    ],
  };
}

const state: { who: Caller; db: Db } = { who: WHO.admin, db: db() };

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};

/** Every persona that is not the work rule and not a board seat, with the meetings that reach them. */
const REACH: Array<[string, Caller, string[]]> = [
  ["an owner", WHO.owner, [M.all, M.owners]],
  ["a tenant", WHO.tenant, [M.all, M.tenants]],
  ["a member with no residency", WHO.noResidency, [M.all]],
];
const PUBLISHED_HERE = [M.all, M.owners, M.tenants, M.board, M.odd];

beforeAll(() => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireAuthenticatedUser", async () => {
    if (!state.who.userId) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { userId: state.who.userId };
  });
  vi.stubGlobal("setResponseHeader", (e: any, k: string, v: string) => ((e.__headers ??= {})[k] = v));
  // The fixture's context ignores the community asked about; this one does not.
  const base = { getRoleContext: (globalThis as any).getRoleContext, getRoleContextWith: (globalThis as any).getRoleContextWith };
  const outside = () => ({
    context: { membershipId: null, residency: "none", hats: { board: false, admin: false }, areas: { meetings: { canWork: false } } },
    allowed: false,
  });
  const inOrg = (orgId: string) => (state.who.org ?? ORG) === orgId;
  vi.stubGlobal("getRoleContext", async (e: any, orgId: string) => (inOrg(orgId) ? base.getRoleContext(e, orgId) : outside()));
  vi.stubGlobal("getRoleContextWith", async (e: any, orgId: string, extra: any) => {
    const read = await base.getRoleContextWith(e, orgId, extra);
    return inOrg(orgId) ? read : { ...outside(), rows: read.rows };
  });
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  posting.paused = false;
});

describe("GET /api/org/meetings/mine", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/meetings/mine.get");
  });
  const ids = async (orgId = ORG) => ((await call({ query: { orgId } })).meetings as any[]).map((m) => m.id).sort();

  it("refuses without a session, without an orgId, and to anyone with no place in the community", async () => {
    state.who = WHO.nobody;
    await expect(call({ query: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.owner;
    await expect(call({ query: {} })).rejects.toMatchObject({ statusCode: 400 });
    for (const who of [WHO.outsider, WHO.theirAdmin]) {
      state.who = who;
      await expect(call({ query: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("leaves out the published meetings whose audience does not reach the caller", async () => {
    for (const [label, who, reach] of REACH) {
      state.who = who;
      expect(await ids(), label).toEqual([...reach].sort());
    }
  });

  it("a board seat and whoever works meetings get every published meeting, never a draft", async () => {
    for (const who of [WHO.board, WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      expect(await ids()).toEqual([...PUBLISHED_HERE].sort());
    }
  });

  it("keeps the audience, the community and the publication flag on the server", async () => {
    state.who = WHO.owner;
    const { meetings } = await call({ query: { orgId: ORG } });
    for (const m of meetings) {
      expect(m).not.toHaveProperty("target_audience");
      expect(m).not.toHaveProperty("organization");
      expect(m).not.toHaveProperty("is_published");
    }
    expect(meetings[0]).toMatchObject({ title: expect.any(String), meeting_date: FUTURE, location: "Clubhouse" });
  });

  it("is one Directus request: the role context and the meetings together", async () => {
    state.who = WHO.owner;
    const before = (globalThis as any).getTypedDirectus().calls.length;
    await call({ query: { orgId: ORG } });
    const reads = (globalThis as any).getTypedDirectus().calls.slice(before).filter((c: any) => c.collection === "hoa_meetings");
    expect(reads).toHaveLength(1);
  });
});

describe("GET /api/org/meetings/mine?with=attachments", () => {
  let call: Call;
  const F = { photo: uuid(3301), packet: uuid(3302), board: uuid(3303), draft: uuid(3304) };
  beforeAll(async () => {
    call = await route("#core/server/api/org/meetings/mine.get");
  });
  beforeEach(() => {
    state.db.directus_files = [
      ...(state.db.directus_files ?? []),
      { id: F.photo, type: "image/png", filename_download: "site.png", filesize: 1200, description: "record-meeting" },
      { id: F.packet, type: "application/pdf", filename_download: "packet.pdf", filesize: 5000, description: "record-meeting" },
      { id: F.board, type: "application/pdf", filename_download: "board.pdf", filesize: 10, description: "record-meeting" },
      { id: F.draft, type: "image/png", filename_download: "draft.png", filesize: 10, description: "record-meeting" },
    ];
    state.db.hoa_meetings_files = [
      { id: 1, hoa_meetings_id: M.owners, directus_files_id: F.photo },
      { id: 2, hoa_meetings_id: M.owners, directus_files_id: F.packet },
      { id: 3, hoa_meetings_id: M.board, directus_files_id: F.board },
      { id: 4, hoa_meetings_id: M.draft, directus_files_id: F.draft },
    ];
  });
  const filesBy = async (w = "attachments") => {
    const { meetings } = await call({ query: { orgId: ORG, with: w } });
    return Object.fromEntries((meetings as any[]).map((m) => [m.id, m.attachments]));
  };

  it("lists each reached meeting's files through the asset proxy, images marked, the link id left out", async () => {
    state.who = WHO.owner;
    const files = await filesBy();
    expect(files[M.owners]).toEqual([
      { id: F.photo, type: "image/png", filename: "site.png", filesize: 1200, isImage: true, url: `/api/directus/assets/${F.photo}` },
      { id: F.packet, type: "application/pdf", filename: "packet.pdf", filesize: 5000, isImage: false, url: `/api/directus/assets/${F.packet}` },
    ]);
    expect(files[M.all]).toEqual([]);
  });

  it("never carries the files of a meeting the caller is not reached by, or of a draft", async () => {
    state.who = WHO.tenant;
    const files = await filesBy("presentations,attachments");
    expect(files).not.toHaveProperty(M.owners);
    expect(files).not.toHaveProperty(M.board);
    expect(JSON.stringify(files)).not.toContain(F.photo);
    state.who = WHO.board;
    expect(JSON.stringify(await filesBy())).not.toContain(F.draft);
  });

  it("is still one meetings read, and without the ask carries no files", async () => {
    state.who = WHO.owner;
    const before = (globalThis as any).getTypedDirectus().calls.length;
    const { meetings } = await call({ query: { orgId: ORG } });
    expect(meetings.every((m: any) => !("attachments" in m))).toBe(true);
    await filesBy();
    const reads = (globalThis as any).getTypedDirectus().calls.slice(before).filter((c: any) => c.collection === "hoa_meetings");
    expect(reads).toHaveLength(2);
  });
});

describe("GET and POST /api/org/meetings/:id/rsvp", () => {
  let get: Call;
  let post: Call;
  beforeAll(async () => {
    get = await route("#core/server/api/org/meetings/[id]/rsvp.get");
    post = await route("#core/server/api/org/meetings/[id]/rsvp.post");
  });
  const read = (id: string, orgId = ORG) => get({ params: { id }, query: { orgId } });
  const answer = (id: string, orgId = ORG) => post({ params: { id }, body: { orgId, response: "going" } });

  it("answers for a meeting that reaches the caller", async () => {
    state.who = WHO.owner;
    await expect(read(M.owners)).resolves.toMatchObject({ mine: "going", counts: expect.anything(), open: true });
    state.who = WHO.tenant;
    await expect(answer(M.tenants)).resolves.toMatchObject({ mine: "going", open: true });
  });

  it("is a 404 for a meeting that does not reach the caller, read or answered, and writes nothing", async () => {
    for (const [label, who, reach] of REACH) {
      state.who = who;
      for (const id of [...PUBLISHED_HERE, M.draft].filter((m) => !reach.includes(m))) {
        await expect(read(id), `${label} ${id}`).rejects.toMatchObject({ statusCode: 404 });
        await expect(answer(id), `${label} ${id}`).rejects.toMatchObject({ statusCode: 404 });
      }
    }
    expect(state.db.hoa_meeting_rsvps).toHaveLength(1);
  });

  it("a board seat reads and answers any published meeting, not a draft", async () => {
    state.who = WHO.board;
    for (const id of PUBLISHED_HERE) await expect(read(id), id).resolves.toMatchObject({ open: true });
    await expect(answer(M.owners)).resolves.toMatchObject({ mine: "going" });
    await expect(read(M.draft)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("whoever works meetings reads every meeting, the draft too", async () => {
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      for (const id of [...PUBLISHED_HERE, M.draft]) await expect(read(id), id).resolves.toHaveProperty("counts");
    }
  });

  it("another community's meeting is a 404, whoever asks", async () => {
    for (const who of [WHO.owner, WHO.board, WHO.admin]) {
      state.who = who;
      await expect(read(M.theirs)).rejects.toMatchObject({ statusCode: 404 });
      await expect(answer(M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    }
  });
});

describe("GET /api/meetings/:id/calendar", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/meetings/[id]/calendar.get");
  });
  const ics = (id: string) => call({ params: { id } });

  it("hands a meeting that reaches the caller", async () => {
    state.who = WHO.owner;
    await expect(ics(M.owners)).resolves.toMatch(/BEGIN:VCALENDAR/);
  });

  it("is a 404 for a meeting that does not reach the caller, or a draft", async () => {
    for (const [label, who, reach] of REACH) {
      state.who = who;
      for (const id of [...PUBLISHED_HERE, M.draft].filter((m) => !reach.includes(m))) {
        await expect(ics(id), `${label} ${id}`).rejects.toMatchObject({ statusCode: 404 });
      }
    }
  });

  it("a board seat gets every published meeting; whoever works meetings the draft too", async () => {
    state.who = WHO.board;
    await expect(ics(M.owners)).resolves.toMatch(/BEGIN:VCALENDAR/);
    await expect(ics(M.draft)).rejects.toMatchObject({ statusCode: 404 });
    for (const who of [WHO.admin, WHO.manager, WHO.helper]) {
      state.who = who;
      await expect(ics(M.draft)).resolves.toMatch(/BEGIN:VCALENDAR/);
    }
  });

  it("another community's meeting is a 404 (it was a 403), even to an admin here", async () => {
    for (const who of [WHO.owner, WHO.admin]) {
      state.who = who;
      await expect(ics(M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    }
    state.who = WHO.theirAdmin;
    await expect(ics(M.theirs)).resolves.toMatch(/BEGIN:VCALENDAR/);
  });
});

describe("GET and POST /api/org/meetings/:id/comments", () => {
  let get: Call;
  let post: Call;
  beforeAll(async () => {
    get = await route("#core/server/api/org/meetings/[id]/comments.get");
    post = await route("#core/server/api/org/meetings/[id]/comments.post");
  });
  const thread = async (id: string) => ((await get({ params: { id }, query: { orgId: ORG } })).comments as any[]).map((c) => c.id).sort();
  const write = (id: string, body: Record<string, unknown> = {}) => post({ params: { id }, body: { orgId: ORG, body: "<p>Noted</p>", ...body } });

  it("a member the meeting reaches reads its thread: no internal notes, a hidden comment only their own", async () => {
    state.who = WHO.owner;
    expect(await thread(M.owners)).toEqual([C.plain, C.hiddenBob].sort());
  });

  it("a board seat and whoever works meetings read every comment on it", async () => {
    for (const who of [WHO.board, WHO.admin, WHO.manager]) {
      state.who = who;
      expect(await thread(M.owners)).toEqual([C.plain, C.internal, C.hiddenBob, C.hiddenAnn].sort());
    }
  });

  it("is a 404 for a meeting that does not reach the caller, read or written, and writes nothing", async () => {
    const before = state.db.hoa_comments!.length;
    for (const [label, who, reach] of REACH) {
      state.who = who;
      for (const id of [...PUBLISHED_HERE, M.draft].filter((m) => !reach.includes(m))) {
        await expect(thread(id), `${label} ${id}`).rejects.toMatchObject({ statusCode: 404 });
        await expect(write(id), `${label} ${id}`).rejects.toMatchObject({ statusCode: 404 });
      }
    }
    state.who = WHO.board;
    await expect(write(M.draft)).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.hoa_comments).toHaveLength(before);
  });

  it("another community's meeting is a 404", async () => {
    for (const who of [WHO.owner, WHO.admin]) {
      state.who = who;
      await expect(thread(M.theirs)).rejects.toMatchObject({ statusCode: 404 });
      await expect(write(M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("writing is the board's and the work rule's, authored as the caller", async () => {
    state.who = WHO.owner;
    await expect(write(M.owners)).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.board;
    const { comment: made } = await write(M.owners, { parentComment: C.plain });
    expect(made).toMatchObject({ target_collection: "hoa_meetings", target_id: M.owners, organization: ORG, parent_comment: C.plain, user_created: ID.userAnn });
    state.who = WHO.manager;
    await expect(write(M.tenants, { isInternal: true })).resolves.toMatchObject({ comment: { is_internal: true } });
  });

  it("stores clean HTML, and refuses a comment with nothing left of it", async () => {
    state.who = WHO.board;
    expect((await write(M.owners, { body: '<p onclick="x()">Hi</p><script>x()</script>' })).comment.body).toBe("<p>Hi</p>");
    await expect(write(M.owners, { body: "<script>x()</script>" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a blank comment, a reply to another meeting's comment, and a paused poster", async () => {
    state.who = WHO.board;
    await expect(write(M.owners, { body: "<p> </p>" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(write(M.owners, { parentComment: uuid(3106) })).rejects.toMatchObject({ statusCode: 400 });
    posting.paused = true;
    await expect(write(M.owners)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("a pending membership sees no meeting (decided 2026-12-03)", () => {
  /** A pending owner, a pending board seat, and a pending admin (who still works meetings). */
  const PENDING = {
    owner: { userId: uuid(11), memberId: uuid(21), residency: "owner", pending: true } as Caller,
    board: { ...PERSONAS.board, residency: "owner", pending: true } as Caller,
    admin: { ...PERSONAS.admin, pending: true } as Caller,
  };
  const calls: Record<string, Call> = {};
  beforeAll(async () => {
    calls.mine = await route("#core/server/api/org/meetings/mine.get");
    calls.rsvpGet = await route("#core/server/api/org/meetings/[id]/rsvp.get");
    calls.rsvpPost = await route("#core/server/api/org/meetings/[id]/rsvp.post");
    calls.ics = await route("#core/server/api/meetings/[id]/calendar.get");
    calls.commentsGet = await route("#core/server/api/org/meetings/[id]/comments.get");
    calls.commentsPost = await route("#core/server/api/org/meetings/[id]/comments.post");
  });

  it("lists none, with or without decks: an empty list, so home and the feed load quietly", async () => {
    for (const who of [PENDING.owner, PENDING.board]) {
      state.who = who;
      await expect(calls.mine!({ query: { orgId: ORG } })).resolves.toEqual({ meetings: [] });
      await expect(calls.mine!({ query: { orgId: ORG, with: "presentations" } })).resolves.toEqual({ meetings: [] });
    }
  });

  it("is a 404 for one meeting: its RSVP, calendar file and comments, read or written, and writes nothing", async () => {
    const rsvps = state.db.hoa_meeting_rsvps!.length;
    const comments = state.db.hoa_comments!.length;
    for (const who of [PENDING.owner, PENDING.board]) {
      state.who = who;
      for (const id of [M.all, M.owners, M.board]) {
        const label = `${JSON.stringify(who)} ${id}`;
        await expect(calls.rsvpGet!({ params: { id }, query: { orgId: ORG } }), label).rejects.toMatchObject({ statusCode: 404 });
        await expect(calls.rsvpPost!({ params: { id }, body: { orgId: ORG, response: "going" } }), label).rejects.toMatchObject({ statusCode: 404 });
        await expect(calls.ics!({ params: { id } }), label).rejects.toMatchObject({ statusCode: 404 });
        await expect(calls.commentsGet!({ params: { id }, query: { orgId: ORG } }), label).rejects.toMatchObject({ statusCode: 404 });
        await expect(calls.commentsPost!({ params: { id }, body: { orgId: ORG, body: "<p>Hi</p>" } }), label).rejects.toMatchObject({ statusCode: 404 });
      }
    }
    expect(state.db.hoa_meeting_rsvps).toHaveLength(rsvps);
    expect(state.db.hoa_comments).toHaveLength(comments);
  });

  it("a pending admin still works meetings, as today", async () => {
    state.who = PENDING.admin;
    const { meetings } = await calls.mine!({ query: { orgId: ORG } });
    expect(meetings.map((m: any) => m.id).sort()).toEqual([...PUBLISHED_HERE].sort());
    await expect(calls.commentsGet!({ params: { id: M.board }, query: { orgId: ORG } })).resolves.toHaveProperty("comments");
  });

  it("the same person, once active, sees what reaches them", async () => {
    state.who = { ...PENDING.owner, pending: false };
    const { meetings } = await calls.mine!({ query: { orgId: ORG } });
    expect(meetings.map((m: any) => m.id).sort()).toEqual([M.all, M.owners].sort());
  });
});
