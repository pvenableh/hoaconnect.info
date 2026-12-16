/**
 * A meeting paper's PDF (docs/plan-meeting-papers.md §5, §6): stored as a
 * meeting file on post and refreshed on approval, a failure that never loses
 * the post, and the PDF route's rule that a member gets the posted paper and
 * never learns of a draft. Run against the in-memory Directus; jsPDF draws for
 * real, and the layout handed to it is what the tests read.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { areaGate } from "./__fixtures__/presentations-db";
import type { PaperLayout } from "#core/shared/meetings/paper/layout";

vi.mock("@directus/sdk", async () => ({
  ...(await (await import("./__fixtures__/responsibilities-db")).sdkMock()),
  readAssetArrayBuffer: (id: string) => ({ op: "asset", id }),
}));

vi.mock("#core/server/utils/meeting-paper-send", () => ({
  memberClaim: (id: string) => `member-${id}`,
  planPaperSend: async () => ({ audience: [], emailTo: [], addresses: [], bellTo: [], demo: false }),
  sendPaperNotice: async () => ({ skipped: "nobody", told: 0, bell: 0, push: 0, email: 0, emailFailed: 0, already: 0, demo: false }),
  alreadyToldUsers: async () => new Set<string>(),
  paperVersionKey: () => "v",
}));
vi.mock("#core/server/utils/reminders", () => ({ reminderSchema: async () => true }));

/** Every layout the drawing was asked for, in order. */
const drawn: PaperLayout[] = [];
vi.mock("#core/server/utils/meeting-paper-pdf", async (orig) => {
  const real = (await orig()) as typeof import("#core/server/utils/meeting-paper-pdf");
  return {
    ...real,
    renderMeetingPaperPdf: (ctx: any, layout: PaperLayout) => {
      drawn.push(layout);
      return real.renderMeetingPaperPdf(ctx, layout);
    },
  };
});

const M = { all: uuid(4001), owners: uuid(4002), unpublished: uuid(4003), theirs: uuid(4004) };
const WHO = {
  admin: PERSONAS.admin,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  board: { ...PERSONAS.board, residency: "tenant" } as Who,
  owner: { ...PERSONAS.owner, residency: "owner" } as Who,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Who,
  outsider: PERSONAS.outsider,
  nobody: PERSONAS.nobody,
};
const DRAFT = "SECRET DRAFT WORDING";

const meeting = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  organization: ORG,
  title: "Board of Directors Meeting",
  type: "board",
  status: "scheduled",
  meeting_date: "2999-01-01T23:00:00Z",
  end_date: null,
  location: "Clubhouse",
  virtual_url: null,
  agenda: null,
  minutes: null,
  is_published: true,
  target_audience: "all",
  attendees: [{ id: 1, hoa_member: { first_name: "Ann", last_name: "Lee" }, role_at_meeting: "President", attendance: "present" }],
  ...over,
});
const block = (text: string) => ({ type: "item", id: `i-${text}`, text, children: [] });

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: [{ ...base.hoa_organizations![0], name: "Lenox Plaza Association", timezone: "America/New_York" }, ...base.hoa_organizations!.slice(1)],
    hoa_meetings: [
      meeting(M.all),
      meeting(M.owners, { target_audience: "owners" }),
      meeting(M.unpublished, { is_published: false }),
      meeting(M.theirs, { organization: OTHER }),
    ],
    hoa_meeting_papers: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
/** The bytes each uploaded file carries, by file id; and what to break. */
const bytes = new Map<string, Buffer>();
const fail = { upload: false, asset: false, replace: false };
const usage: number[] = [];

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => {
    const e = ev(o);
    return handler(e).then((out) => (Buffer.isBuffer(out) ? Object.assign(out, { headers: e.__headers }) : out));
  };
};

let put: Call, post: Call, approve: Call, pdf: Call, patchMeeting: Call, removeMeeting: Call;
beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_org: string, n: number) => void usage.push(n));
  const base = (globalThis as any).getTypedDirectus;
  vi.stubGlobal("getTypedDirectus", () => {
    const real = base();
    return {
      ...real,
      request: async (op: any) => {
        if (op.op === "asset") {
          if (fail.asset || !bytes.has(op.id)) throw new Error("no such file");
          const b = bytes.get(op.id)!;
          return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        }
        if (op.op === "uploadFiles" && fail.upload) throw new Error("storage is down");
        if (op.op === "updateItem" && op.collection === "directus_files" && op.data instanceof FormData) {
          // A file's bytes replaced under the same id.
          if (fail.upload || fail.replace) throw new Error("storage is down");
          bytes.set(op.id, Buffer.from(await (op.data.get("file") as File).arrayBuffer()));
          return { id: op.id };
        }
        const out = await real.request(op);
        if (op.op === "uploadFiles") bytes.set(out.id, Buffer.from(await (op.form.get("file") as File).arrayBuffer()));
        return out;
      },
    };
  });
  const dir = "#core/server/api/org/meetings/[id]/papers";
  put = await route(`${dir}/[kind].put`);
  post = await route(`${dir}/[kind]/post.post`);
  approve = await route(`${dir}/[kind]/approve.post`);
  pdf = await route(`${dir}/[kind]/pdf.get`);
  patchMeeting = await route("#core/server/api/org/meetings/[id].patch");
  removeMeeting = await route("#core/server/api/org/meetings/[id].delete");
});
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  bytes.clear();
  usage.length = 0;
  drawn.length = 0;
  fail.upload = false;
  fail.asset = false;
  fail.replace = false;
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => errors.mockRestore());

const q = (meetingId = M.all, kind = "agenda", extra: Record<string, unknown> = {}) => ({ params: { id: meetingId, kind }, query: { orgId: ORG, ...extra }, body: { orgId: ORG } });
const save = (blocks: unknown[], extra: Record<string, unknown> = {}, meetingId = M.all, kind = "agenda") =>
  put({ params: { id: meetingId, kind }, body: { orgId: ORG, blocks, ...extra } });
const papers = () => state.db.hoa_meeting_papers!;
const files = () => (state.db.directus_files ?? []).filter((f) => f.description === "record-meeting");
const touch = (stamp: string) => papers().forEach((r) => (r.date_updated = stamp));
const isPdf = (b: Buffer) => b.subarray(0, 5).toString() === "%PDF-";
const rowTexts = (l: PaperLayout) => l.groups.flatMap((g) => g.rows).flatMap((r) => (r.kind === "item" || r.kind === "paragraph" ? [r.text] : []));

describe("posting stores the PDF as a meeting file", () => {
  it("draws the posted blocks and stores a record-meeting PDF the paper names", async () => {
    await save([block("Call to order"), block("Adjournment")]);
    const out = await post(q());
    expect(out).toMatchObject({ dryRun: false, pdf: true, paper: { status: "posted" } });
    const row = papers()[0]!;
    const file = files().find((f) => f.id === row.pdf_file)!;
    expect(file).toMatchObject({ type: "application/pdf", description: "record-meeting", filename_download: "Board-of-Directors-Meeting-agenda.pdf", folder: `meetings-${ORG}`, uploaded_by: ID.userAdmin });
    expect(isPdf(bytes.get(file.id)!)).toBe(true);
    expect(usage).toEqual([bytes.get(file.id)!.length]);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ community: "Lenox Plaza Association", kindLabel: "AGENDA", where: "Clubhouse", draftLine: null });
    expect(rowTexts(drawn[0]!)).toEqual(["Call to order", "Adjournment"]);
    expect(drawn[0]!.footer).toMatch(/^Lenox Plaza Association · Posted /);
  });

  it("a dry run draws and stores nothing", async () => {
    await save([block("a")]);
    await post({ ...q(), body: { orgId: ORG, dryRun: true } });
    expect(drawn).toHaveLength(0);
    expect(files()).toHaveLength(0);
  });

  it("a repost replaces the file's bytes in place: the id an email linked, its mark, folder and name all stay", async () => {
    await save([block("v1")]);
    await post(q());
    const first = papers()[0]!.pdf_file;
    const before = Buffer.from(bytes.get(first)!);
    const meta = { ...files().find((f) => f.id === first)! };
    touch("2026-12-02T09:00:00.000Z");
    await save([block("v2")], { date_updated: "2026-12-02T09:00:00.000Z" });
    const out = await post(q());
    expect(out.pdf).toBe(true);
    expect(papers()[0]!.pdf_file).toBe(first);
    expect(files().map((f) => f.id)).toEqual([first]);
    expect(files()[0]).toMatchObject({ description: "record-meeting", folder: meta.folder, filename_download: meta.filename_download, title: meta.title });
    expect(bytes.get(first)!.equals(before)).toBe(false);
    expect(isPdf(bytes.get(first)!)).toBe(true);
    expect(usage).toHaveLength(1); // counted when first stored, not again
    expect(drawn.at(-1)!.footer).toContain("Revised ");
    expect(rowTexts(drawn.at(-1)!)).toEqual(["v2"]);
  });

  it("when the bytes cannot be replaced a repost stores a new file, names it, and deletes the old one", async () => {
    await save([block("v1")]);
    await post(q());
    const first = papers()[0]!.pdf_file;
    const size = bytes.get(first)!.length;
    state.db.directus_files!.find((f) => f.id === first)!.filesize = size;
    touch("2026-12-02T09:00:00.000Z");
    await save([block("v2")], { date_updated: "2026-12-02T09:00:00.000Z" });
    fail.replace = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const out = await post(q());
    warn.mockRestore();
    expect(out.pdf).toBe(true);
    const second = papers()[0]!.pdf_file;
    expect(second).not.toBe(first);
    expect(files().map((f) => f.id)).toEqual([second]);
    expect(usage.at(-1)).toBe(-size);
  });

  it("keeps an agenda's PDF and the minutes' PDF apart", async () => {
    await save([block("a")]);
    await post(q());
    await save([{ type: "paragraph", text: "We met." }], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
    expect(papers().map((r) => r.kind).sort()).toEqual(["agenda", "minutes"]);
    expect(new Set(papers().map((r) => r.pdf_file)).size).toBe(2);
    expect(files()).toHaveLength(2);
  });

  it("a PDF that cannot be stored does not lose the post: it stays posted, the failure is logged, no file is left", async () => {
    fail.upload = true;
    await save([block("Still posted")]);
    const out = await post(q());
    expect(out).toMatchObject({ dryRun: false, pdf: false, paper: { status: "posted", has_changes: false } });
    expect(papers()[0]).toMatchObject({ status: "posted" });
    expect(papers()[0]!.pdf_file ?? null).toBeNull();
    expect(state.db.hoa_meetings!.find((m) => m.id === M.all)!.agenda).toBe("1. Still posted");
    expect(errors).toHaveBeenCalledWith("[meeting-papers] PDF not stored:", "storage is down");
    expect(files()).toHaveLength(0);
  });

  it("a PDF that cannot be drawn does not lose the post either, and a failed repost keeps the old file", async () => {
    await save([block("v1")]);
    await post(q());
    const first = papers()[0]!.pdf_file;
    touch("2026-12-02T09:00:00.000Z");
    await save([block("v2")], { date_updated: "2026-12-02T09:00:00.000Z" });
    fail.upload = true;
    const out = await post(q());
    expect(out).toMatchObject({ pdf: false, paper: { status: "posted" } });
    expect(papers()[0]!.pdf_file).toBe(first);
    expect(files().map((f) => f.id)).toEqual([first]);
  });
});

describe("approving refreshes the stored PDF", () => {
  const postMinutes = async () => {
    await save([{ type: "paragraph", text: "We met." }], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
  };
  const body = (extra: Record<string, unknown> = {}) => ({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, ...extra } });

  it("draws the minutes again without the draft line, in the same file", async () => {
    await postMinutes();
    const first = papers()[0]!.pdf_file;
    expect(drawn.at(-1)).toMatchObject({ kindLabel: "MINUTES", draftLine: "DRAFT — NOT YET APPROVED" });
    const out = await approve(body({ date: "2027-02-11" }));
    expect(out).toMatchObject({ pdf: true, paper: { status: "approved" } });
    expect(drawn.at(-1)).toMatchObject({ draftLine: null });
    expect(drawn.at(-1)!.footer).toContain("Approved Feb 11, 2027");
    expect(papers()[0]!.pdf_file).toBe(first);
    expect(files().map((f) => f.id)).toEqual([first]);
  });

  it("an approval stands when the PDF cannot be refreshed, and the old file stays", async () => {
    await postMinutes();
    const first = papers()[0]!.pdf_file;
    fail.upload = true;
    const out = await approve(body());
    expect(out).toMatchObject({ pdf: false, paper: { status: "approved" } });
    expect(papers()[0]).toMatchObject({ status: "approved", pdf_file: first });
  });

  it("draws the POSTED blocks, not edits made since", async () => {
    await postMinutes();
    touch("2026-12-02T09:00:00.000Z");
    await save([{ type: "paragraph", text: DRAFT }], { date_updated: "2026-12-02T09:00:00.000Z" }, M.all, "minutes");
    await approve(body());
    expect(rowTexts(drawn.at(-1)!)).toEqual(["We met."]);
  });
});

describe("GET papers/[kind]/pdf", () => {
  const posted = async (kind = "agenda", meetingId = M.all) => {
    await save([block("Posted wording")], {}, meetingId, kind);
    await post(q(meetingId, kind));
  };
  const editDraft = async (kind = "agenda", meetingId = M.all) => {
    touch("2026-12-05T10:00:00.000Z");
    await save([block(DRAFT)], { date_updated: "2026-12-05T10:00:00.000Z" }, meetingId, kind);
  };

  it("gives a member the stored posted file, never a drawing of the draft", async () => {
    await posted();
    await editDraft();
    const stored = bytes.get(papers()[0]!.pdf_file)!;
    drawn.length = 0;
    for (const who of [WHO.owner, WHO.tenant, WHO.board]) {
      state.who = who;
      const out = await pdf(q());
      expect(Buffer.compare(out, stored)).toBe(0);
      expect(out.headers).toMatchObject({ "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "Content-Disposition": 'inline; filename="Board-of-Directors-Meeting-agenda.pdf"' });
    }
    expect(drawn).toHaveLength(0);
  });

  it("is a 404 before anything is posted, the same whether or not a draft exists, for a member and for whoever works meetings", async () => {
    for (const who of [WHO.owner, WHO.tenant, WHO.board, WHO.admin, WHO.manager]) {
      state.who = who;
      await expect(pdf(q()), "no paper").rejects.toMatchObject({ statusCode: 404, message: "Nothing has been posted yet." });
    }
    state.who = WHO.admin;
    await save([block(DRAFT)]);
    for (const who of [WHO.owner, WHO.tenant, WHO.board, WHO.admin, WHO.manager]) {
      state.who = who;
      await expect(pdf(q()), "a draft").rejects.toMatchObject({ statusCode: 404, message: "Nothing has been posted yet." });
    }
    expect(drawn).toHaveLength(0);
  });

  it("draws the working copy for whoever works meetings who asks for the draft, marked as a preview", async () => {
    await save([block(DRAFT)]);
    for (const who of [WHO.admin, WHO.manager]) {
      state.who = who;
      const out = await pdf(q(M.all, "agenda", { draft: "1" }));
      expect(isPdf(out)).toBe(true);
      expect(rowTexts(drawn.at(-1)!)).toEqual([DRAFT]);
      expect(drawn.at(-1)!.footer).toContain("Draft preview, not posted");
    }
    expect(files()).toHaveLength(0);
  });

  it("draws the edits made since posting when the draft is asked for, and the posted copy when it is not", async () => {
    await posted();
    await editDraft();
    drawn.length = 0;
    await pdf(q(M.all, "agenda", { draft: "1" }));
    expect(rowTexts(drawn[0]!)).toEqual([DRAFT]);
  });

  it("ignores ?draft=1 from anyone else: a member gets exactly what they get without it, and learns nothing", async () => {
    // Nothing posted, a draft exists: the answer is the 404 they would get anyway.
    await save([block(DRAFT)]);
    for (const who of [WHO.owner, WHO.tenant, WHO.board, WHO.outsider]) {
      state.who = who;
      const withFlag = await pdf(q(M.all, "agenda", { draft: "1" })).then(() => "served", (e) => `${e.statusCode} ${e.message}`);
      const without = await pdf(q()).then(() => "served", (e) => `${e.statusCode} ${e.message}`);
      expect(withFlag).toBe(without);
    }
    // Posted, then edited: the flag changes nothing.
    state.who = WHO.admin;
    await post(q());
    await editDraft();
    drawn.length = 0;
    state.who = WHO.owner;
    const a = await pdf(q(M.all, "agenda", { draft: "1" }));
    const b = await pdf(q());
    expect(Buffer.compare(a, b)).toBe(0);
    expect(drawn).toHaveLength(0);
  });

  it("draws from the posted blocks when no file is stored (the PDF failed at post time)", async () => {
    fail.upload = true;
    await posted();
    fail.upload = false;
    await editDraft();
    drawn.length = 0;
    state.who = WHO.owner;
    const out = await pdf(q());
    expect(isPdf(out)).toBe(true);
    expect(rowTexts(drawn[0]!)).toEqual(["Posted wording"]);
    expect(drawn[0]!.footer).toMatch(/Posted /);
    expect(drawn[0]!.footer).not.toContain("Draft preview");
  });

  it("draws from the posted blocks when the stored file cannot be read", async () => {
    await posted();
    fail.asset = true;
    drawn.length = 0;
    state.who = WHO.tenant;
    expect(isPdf(await pdf(q()))).toBe(true);
    expect(rowTexts(drawn[0]!)).toEqual(["Posted wording"]);
  });

  it("serves minutes as minutes: the draft line until approved, then none", async () => {
    await posted("minutes");
    state.who = WHO.owner;
    drawn.length = 0;
    fail.asset = true;
    await pdf(q(M.all, "minutes"));
    expect(drawn[0]).toMatchObject({ kindLabel: "MINUTES", draftLine: "DRAFT — NOT YET APPROVED" });
    fail.asset = false;
    state.who = WHO.admin;
    await approve({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG } });
    drawn.length = 0;
    fail.asset = true;
    state.who = WHO.owner;
    await pdf(q(M.all, "minutes"));
    expect(drawn[0]).toMatchObject({ draftLine: null });
  });

  it("follows the meeting: a 404 for a meeting the caller may not see, a 403 for no place in the community, a 401 without a session", async () => {
    await posted("agenda", M.owners);
    await posted("agenda", M.unpublished).catch(() => undefined);
    state.who = WHO.tenant;
    await expect(pdf(q(M.owners))).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.owner;
    expect(isPdf(await pdf(q(M.owners)))).toBe(true);
    await expect(pdf(q(M.unpublished))).rejects.toMatchObject({ statusCode: 404 });
    await expect(pdf(q(M.theirs))).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.outsider;
    await expect(pdf(q(M.owners))).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.nobody;
    await expect(pdf(q(M.owners))).rejects.toMatchObject({ statusCode: 401 });
  });

  it("is a 400 for a bad kind or a missing orgId", async () => {
    await expect(pdf(q(M.all, "notes"))).rejects.toMatchObject({ statusCode: 400 });
    await expect(pdf({ params: { id: M.all, kind: "agenda" }, query: {} })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("editing the meeting after posting", () => {
  const edit = (over: Record<string, unknown> = {}) =>
    patchMeeting({
      params: { id: M.all },
      body: { orgId: ORG, title: "Board of Directors Meeting", type: "board", status: "scheduled", meeting_date: "2999-01-01T23:00:00Z", location: "Clubhouse", virtual_url: "", is_published: true, target_audience: "all", ...over },
    });

  it("draws the stored PDF again with the new title, place and date, in the same file, without revising or telling anyone", async () => {
    await save([block("Call to order")]);
    await post(q());
    const before = { ...papers()[0]! };
    const bytesBefore = bytes.get(before.pdf_file)!;
    drawn.length = 0;
    await edit({ title: "Special Board Meeting", location: "The Library", meeting_date: "2999-02-03T23:00:00Z" });
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ title: "Special Board Meeting", where: "The Library" });
    expect(drawn[0]!.when).toContain("February 3, 2999");
    const after = papers()[0]!;
    expect(after.pdf_file).toBe(before.pdf_file);
    expect(files().map((f) => f.id)).toEqual([before.pdf_file]);
    expect(bytes.get(before.pdf_file)!.equals(bytesBefore)).toBe(false);
    expect(isPdf(bytes.get(before.pdf_file)!)).toBe(true);
    // Not revised, not sent, and what members see is untouched.
    expect(after).toMatchObject({ revised_at: null, status: "posted" });
    expect(after.sent_at ?? null).toBe(before.sent_at ?? null);
    expect(after.sent_count ?? null).toBe(before.sent_count ?? null);
    expect(after.posted_blocks).toEqual(before.posted_blocks);
  });

  it("draws what was POSTED, not the edits since", async () => {
    await save([block("Posted wording")]);
    await post(q());
    touch("2026-12-02T09:00:00.000Z");
    await save([block(DRAFT)], { date_updated: "2026-12-02T09:00:00.000Z" });
    await edit({ location: "Elsewhere" });
    expect(rowTexts(drawn.at(-1)!)).toEqual(["Posted wording"]);
  });

  it("a meeting with nothing posted draws nothing, and a failed redraw never fails the edit", async () => {
    await edit({ title: "Renamed" });
    expect(drawn).toHaveLength(0);
    await save([block("a")]);
    await post(q());
    const file = papers()[0]!.pdf_file;
    fail.upload = true;
    await expect(edit({ title: "Renamed again" })).resolves.toMatchObject({ meeting: { id: M.all } });
    expect(papers()[0]!.pdf_file).toBe(file);
  });
});

describe("deleting a meeting removes its papers' PDFs", () => {
  it("deletes both stored PDFs, the agenda's and the minutes', and gives their bytes back", async () => {
    await save([block("a")]);
    await post(q());
    await save([{ type: "paragraph", text: "We met." }], {}, M.all, "minutes");
    await post(q(M.all, "minutes"));
    const stored = papers().map((r) => r.pdf_file);
    expect(stored).toHaveLength(2);
    expect(files()).toHaveLength(2);
    for (const f of files()) f.filesize = bytes.get(f.id)!.length;
    usage.length = 0;
    await removeMeeting({ params: { id: M.all }, query: { orgId: ORG } });
    expect(state.db.hoa_meetings!.some((m) => m.id === M.all)).toBe(false);
    expect(files()).toHaveLength(0);
    expect(usage.reduce((n, v) => n + v, 0)).toBeLessThan(0);
  });

  it("leaves another meeting's PDFs alone", async () => {
    await save([block("a")]);
    await post(q());
    await save([block("b")], {}, M.owners);
    await post(q(M.owners));
    await removeMeeting({ params: { id: M.all }, query: { orgId: ORG } });
    expect(files().map((f) => f.id)).toEqual([papers().find((r) => r.meeting === M.owners)!.pdf_file]);
  });
});

describe("GET /files/paper/[token]: the emailed link, with no account", () => {
  let open: Call;
  const redirects: string[] = [];
  beforeAll(async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" }, payLinkSecret: Buffer.alloc(32, 7).toString("base64") }));
    vi.stubGlobal("sendRedirect", (_e: unknown, to: string) => (redirects.push(to), { to }));
    vi.stubGlobal("getUserSession", async () => (state.who === WHO.nobody ? {} : { user: { id: state.who.userId } }));
    open = await route("#core/server/routes/files/paper/[token].get");
  });
  beforeEach(() => void (redirects.length = 0));

  const linkTo = async (now?: Date, audience = "all") => {
    const { paperLinkUrl } = await import("#core/server/utils/meeting-paper-link");
    return paperLinkUrl(papers()[0]!.id, { target_audience: audience }, now);
  };
  const click = async (url: string | null, query: Record<string, unknown> = {}) => {
    state.who = WHO.nobody;
    return open({ params: { token: url!.split("/").pop() }, query });
  };
  const posted = async () => {
    await save([block("Posted wording")]);
    await post(q());
  };
  const theMeeting = () => state.db.hoa_meetings!.find((m) => m.id === M.all)!;

  it("opens the posted PDF signed out, not cached or indexed, and never the draft", async () => {
    await posted();
    touch("2026-12-05T10:00:00.000Z");
    await save([block(DRAFT)], { date_updated: "2026-12-05T10:00:00.000Z" });
    const stored = bytes.get(papers()[0]!.pdf_file)!;
    const url = await linkTo();
    const out = await click(url);
    expect(Buffer.compare(out, stored)).toBe(0);
    expect(out.headers).toMatchObject({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer", "Content-Disposition": 'attachment; filename="Board-of-Directors-Meeting-agenda.pdf"' });
    expect((await click(url, { open: "1" })).headers["Content-Disposition"]).toMatch(/^inline/);
    expect(redirects).toEqual([]);
  });

  it("a changed token, or a pay link's, is a 404", async () => {
    await posted();
    const token = (await linkTo())!.split("/").pop()!;
    const { signPayToken } = await import("#core/shared/billing/pay-link-token");
    const pay = signPayToken({ linkId: papers()[0]!.id, exp: 4_000_000_000 }, Buffer.alloc(32, 7));
    for (const bad of [`${token[0] === "A" ? "B" : "A"}${token.slice(1)}`, `${token.slice(0, 30)}${token[30] === "x" ? "y" : "x"}${token.slice(31)}`, pay, "nope"]) await expect(click(bad)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("a link that ran out, an unpublished meeting, or one narrowed to the board: sign-in decides", async () => {
    await posted();
    const url = await linkTo();
    const file = `/files/${papers()[0]!.pdf_file}`;
    await click(await linkTo(new Date("2020-01-01")));
    theMeeting().is_published = false;
    await click(url);
    theMeeting().is_published = true;
    theMeeting().target_audience = "board_members";
    await click(url);
    expect(redirects).toEqual([file, file, file]);
  });

  it("a paper that was never posted does not open, and a board-only meeting gets no link", async () => {
    await save([block(DRAFT)]);
    await click(await linkTo());
    expect(redirects).toEqual(["/auth/login"]);
    expect(await linkTo(undefined, "board_members")).toBeNull();
  });
});
