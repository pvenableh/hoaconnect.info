/**
 * PUT /api/org/meetings/:id/quorum (docs/plan-meeting-papers.md §4, MP.6a): who may
 * record it, that it writes only `quorum`, that it leaves the minutes and an approval
 * alone, that posted PDFs are redrawn, and that a member reads it only for a meeting
 * they can see and once its minutes are posted. In-memory Directus; jsPDF draws for real.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { areaGate } from "./__fixtures__/presentations-db";
import type { PaperLayout } from "#core/shared/meetings/paper/layout";

vi.mock("@directus/sdk", async () => ({
  ...(await (await import("./__fixtures__/responsibilities-db")).sdkMock()),
  readAssetArrayBuffer: (id: string) => ({ op: "asset", id }),
}));
vi.mock("#core/server/utils/meeting-paper-send", () => ({
  memberClaim: (id: string) => `member-${id}`,
  planPaperSend: async () => ({ audience: [], emailTo: [], addresses: [], bellTo: [], demo: false }),
  sendPaperNotice: vi.fn(async () => ({ skipped: "nobody", told: 0, bell: 0, push: 0, email: 0, emailFailed: 0, already: 0, demo: false })),
  alreadyToldUsers: async () => new Set<string>(),
  paperVersionKey: () => "v",
}));
vi.mock("#core/server/utils/reminders", () => ({ reminderSchema: async () => true }));

const drawn: PaperLayout[] = [];
vi.mock("#core/server/utils/meeting-paper-pdf", async (orig) => {
  const real = (await orig()) as typeof import("#core/server/utils/meeting-paper-pdf");
  return { ...real, renderMeetingPaperPdf: (ctx: any, layout: PaperLayout) => (drawn.push(layout), real.renderMeetingPaperPdf(ctx, layout)) };
});

const M = { mine: uuid(5001), theirs: uuid(5002), unposted: uuid(5003), hidden: uuid(5004) };
const WHO = {
  admin: PERSONAS.admin,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  plainManager: PERSONAS.manager,
  board: { ...PERSONAS.board, residency: "tenant" } as Who,
  owner: { ...PERSONAS.owner, residency: "owner" } as Who,
  outsider: PERSONAS.outsider,
};
const meeting = (id: string, over: Record<string, unknown> = {}) => ({
  id, organization: ORG, title: "Board of Directors Meeting", type: "board", status: "completed", meeting_date: "2999-01-01T23:00:00Z",
  end_date: null, location: "Clubhouse", virtual_url: null, agenda: null, minutes: "Typed minutes", is_published: true, target_audience: "all", quorum: null,
  attendees: [{ id: 1, hoa_member: { first_name: "Ann", last_name: "Lee" }, role_at_meeting: "President", attendance: "present" }],
  ...over,
});
const db = (): Db => ({
  ...seed(),
  hoa_meetings: [
    meeting(M.mine), meeting(M.theirs, { organization: OTHER }), meeting(M.unposted, { quorum: "met" }),
    meeting(M.hidden, { target_audience: "board_members", quorum: "met" }),
  ],
  hoa_meeting_papers: [],
});
const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
const bytes = new Map<string, Buffer>();

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};
let setQuorum: Call, putPaper: Call, post: Call, approve: Call, getPaper: Call;
beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  const base = (globalThis as any).getTypedDirectus;
  vi.stubGlobal("getTypedDirectus", () => {
    const real = base();
    return {
      ...real,
      request: async (op: any) => {
        if (op.op === "asset") {
          const b = bytes.get(op.id);
          if (!b) throw new Error("no such file");
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
        if (op.op === "updateItem" && op.collection === "directus_files" && op.data instanceof FormData) {
          bytes.set(op.id, Buffer.from(await (op.data.get("file") as File).arrayBuffer()));
          return { id: op.id };
        }
        const out = await real.request(op);
        if (op.op === "uploadFiles") bytes.set(out.id, Buffer.from(await (op.form.get("file") as File).arrayBuffer()));
        return out;
      },
    };
  });
  const dir = "#core/server/api/org/meetings/[id]";
  setQuorum = await route(`${dir}/quorum.put`);
  putPaper = await route(`${dir}/papers/[kind].put`);
  getPaper = await route(`${dir}/papers/[kind].get`);
  post = await route(`${dir}/papers/[kind]/post.post`);
  approve = await route(`${dir}/papers/[kind]/approve.post`);
});
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  bytes.clear();
  drawn.length = 0;
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errors.mockRestore());

const set = (quorum: unknown, id = M.mine) => setQuorum({ params: { id }, body: { orgId: ORG, quorum } });
const row = (id = M.mine) => state.db.hoa_meetings!.find((m) => m.id === id)!;
const para = (text: string) => ({ type: "paragraph", id: `p-${text}`, text });
const minutes = (id = M.mine) => ({ params: { id, kind: "minutes" }, query: { orgId: ORG }, body: { orgId: ORG } });
const attendance = () => drawn.at(-1)!.groups.flatMap((g) => g.rows).find((r) => r.kind === "attendance") as { quorum: string | null } | undefined;
async function postMinutes(id = M.mine) {
  await putPaper({ params: { id, kind: "minutes" }, body: { orgId: ORG, blocks: [para("Called to order")] } });
  return post(minutes(id));
}

describe("who may record it", () => {
  it("admin and a manager with the meetings grant", async () => {
    await set("met");
    expect(row().quorum).toBe("met");
    state.who = WHO.manager;
    await set("not_met");
    expect(row().quorum).toBe("not_met");
  });
  it("not a manager without the grant, a board member, an owner or an outsider", async () => {
    for (const who of [WHO.plainManager, WHO.board, WHO.owner, WHO.outsider]) {
      state.who = who;
      await expect(set("met")).rejects.toMatchObject({ statusCode: expect.any(Number) });
      expect(row().quorum).toBeNull();
    }
  });
  it("404 for another community's meeting, and nothing written", async () => {
    await expect(set("met", M.theirs)).rejects.toMatchObject({ statusCode: 404 });
    expect(row(M.theirs).quorum).toBeNull();
  });
  it("refuses a value that is not met, not_met or null", async () => {
    for (const bad of ["yes", "", 1, undefined, true]) await expect(set(bad)).rejects.toMatchObject({ statusCode: 400 });
    expect(row().quorum).toBeNull();
  });
});

describe("what it writes", () => {
  it("changes only `quorum`, in each direction, including back to not recorded", async () => {
    const before = JSON.stringify({ ...row(), quorum: undefined });
    for (const v of ["met", "not_met", null] as const) {
      expect(await set(v)).toEqual({ quorum: v });
      expect(row().quorum).toBe(v);
      expect(JSON.stringify({ ...row(), quorum: undefined })).toBe(before);
    }
  });
  it("leaves the minutes as posted and an approval standing, and tells nobody", async () => {
    await postMinutes();
    await approve({ params: { id: M.mine, kind: "minutes" }, body: { orgId: ORG, date: "2027-01-12" } });
    const paper = () => ({ ...state.db.hoa_meeting_papers![0]! });
    const { sent_at, ...rest } = paper() as any;
    const { sendPaperNotice } = await import("#core/server/utils/meeting-paper-send");
    await set("met");
    expect({ ...paper(), sent_at }).toEqual({ ...rest, sent_at });
    expect(paper()).toMatchObject({ status: "approved", approved_at: "2027-01-12" });
    expect(sendPaperNotice).not.toHaveBeenCalled();
  });
});

describe("the stored PDF", () => {
  it("is drawn again with the quorum, the same file, for each state", async () => {
    await postMinutes();
    const fileId = state.db.hoa_meeting_papers![0]!.pdf_file;
    expect(fileId).toBeTruthy();
    drawn.length = 0;
    await set("met");
    expect(attendance()?.quorum).toBe("Quorum present");
    await set("not_met");
    expect(attendance()?.quorum).toBe("No quorum");
    await set(null);
    expect(attendance()?.quorum).toBeNull();
    expect(state.db.hoa_meeting_papers![0]!.pdf_file).toBe(fileId);
  });
  it("a meeting with nothing posted draws nothing", async () => {
    await set("met");
    expect(drawn).toHaveLength(0);
  });
});

describe("what a reader gets", () => {
  it("a member sees it once the minutes are posted, not before", async () => {
    await set("met");
    state.who = WHO.owner;
    expect(await getPaper(minutes())).toMatchObject({ paper: null, quorum: null });
    state.who = WHO.admin;
    await postMinutes();
    state.who = WHO.owner;
    expect(await getPaper(minutes())).toMatchObject({ quorum: "met" });
    state.who = WHO.admin;
    await set("not_met");
    state.who = WHO.owner;
    expect(await getPaper(minutes())).toMatchObject({ quorum: "not_met" });
    state.who = WHO.admin;
    await set(null);
    state.who = WHO.owner;
    expect((await getPaper(minutes())).quorum).toBeNull();
  });
  it("a draft is never revealed through it, and an agenda carries none", async () => {
    await set("met", M.unposted);
    state.who = WHO.owner;
    const res = await getPaper(minutes(M.unposted));
    expect(res.paper).toBeNull();
    expect(res.quorum).toBeNull();
    expect(await getPaper({ params: { id: M.mine, kind: "agenda" }, query: { orgId: ORG } })).not.toHaveProperty("quorum");
  });
  it("a meeting the member cannot see is a 404, with no quorum", async () => {
    state.who = WHO.owner;
    await expect(getPaper(minutes(M.hidden))).rejects.toMatchObject({ statusCode: 404 });
  });
  it("someone who works meetings sees it as recorded, before posting", async () => {
    await set("met");
    expect(await getPaper(minutes())).toMatchObject({ quorum: "met" });
  });
});
