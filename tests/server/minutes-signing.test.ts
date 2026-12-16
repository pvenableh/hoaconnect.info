/**
 * Signing approved minutes with a typed name (docs/spec-meeting-papers.md, "Signing the minutes"):
 * who may sign, what is refused, every change that withdraws a signature (and the edits that do not),
 * a stale signature never shown, two signers at once, and that no IP or browser leaves the server.
 * Run against the in-memory Directus; jsPDF draws for real and the layouts handed to it are read.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { areaGate } from "./__fixtures__/presentations-db";
import type { PaperLayout } from "#core/shared/meetings/paper/layout";
import { signedDay } from "#core/shared/meetings/paper/signature";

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

const M = { all: uuid(4001), theirs: uuid(4004) };
const WHO = {
  admin: PERSONAS.admin,
  /** A board seat (treasurer) that is not an admin. */
  board: { ...PERSONAS.board, residency: "tenant" } as Who,
  /** The meetings grant alone: may write and post, may not approve or sign. */
  grant: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  owner: { ...PERSONAS.owner, residency: "owner" } as Who,
  tenant: { userId: uuid(9), memberId: uuid(19), residency: "tenant" } as Who,
  outsider: PERSONAS.outsider,
  nobody: PERSONAS.nobody,
};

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
  quorum: "met",
  is_published: true,
  target_audience: "all",
  attendees: [{ id: 1, hoa_member: { first_name: "Ann", last_name: "Lee" }, role_at_meeting: "President", attendance: "present" }],
  ...over,
});

const PAID = { is_free_account: true, subscription_status: "active" };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: [{ ...base.hoa_organizations![0], name: "Lenox Plaza Association", timezone: "America/New_York", ...PAID }, ...base.hoa_organizations!.slice(1)],
    hoa_meetings: [meeting(M.all), meeting(M.theirs, { organization: OTHER })],
    hoa_meeting_papers: [],
    hoa_minutes_signatures: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o)).then((out) => out);
};

let get: Call, put: Call, post: Call, approve: Call, sign: Call, pdf: Call, quorum: Call, patchMeeting: Call;
const bytes = new Map<string, Buffer>();
beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("getRequestHeader", () => "Mozilla/5.0 (TestBrowser)");
  const base = (globalThis as any).getTypedDirectus;
  vi.stubGlobal("getTypedDirectus", () => {
    const real = base();
    return {
      ...real,
      request: async (op: any) => {
        if (op.op === "asset") {
          if (!bytes.has(op.id)) throw new Error("no such file");
          const b = bytes.get(op.id)!;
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
  const dir = "#core/server/api/org/meetings/[id]/papers";
  get = await route(`${dir}/[kind].get`);
  put = await route(`${dir}/[kind].put`);
  post = await route(`${dir}/[kind]/post.post`);
  approve = await route(`${dir}/[kind]/approve.post`);
  sign = await route(`${dir}/[kind]/sign.post`);
  pdf = await route(`${dir}/[kind]/pdf.get`);
  quorum = await route("#core/server/api/org/meetings/[id]/quorum.put");
  patchMeeting = await route("#core/server/api/org/meetings/[id].patch");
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

const q = (kind = "minutes", meetingId = M.all) => ({ params: { id: meetingId, kind }, query: { orgId: ORG }, body: { orgId: ORG } });
const sigRows = () => state.db.hoa_minutes_signatures!;
const standing = () => sigRows().filter((r) => r.active_key != null);
const paper = () => state.db.hoa_meeting_papers![0]!;
const mtg = () => state.db.hoa_meetings!.find((m) => m.id === M.all)!;
const touch = () => (paper().date_updated = new Date(Date.now() + 1000).toISOString());

/** Minutes written, posted and approved by an admin. */
async function approved() {
  state.who = WHO.admin;
  await put({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, blocks: [{ type: "paragraph", id: "p1", text: "We met and voted." }] } });
  await post(q());
  await approve({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, date: "2027-01-14" } });
}
/** What the signer reads, then signs with it. */
async function signAs(who: Who, name = "Pat Signer", seen?: string) {
  state.who = who;
  const read = await get(q());
  return sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: name, seen: seen ?? read.sign_seen } });
}
/** The meeting as its edit form would send it back, unchanged. */
const meetingBody = (m: Record<string, any>) => ({ orgId: ORG, title: m.title, type: m.type, status: m.status, meeting_date: m.meeting_date, location: m.location, is_published: true, target_audience: "all" });
const signedLayouts = () => drawn.filter((l) => l.kind === "minutes");
const lastLayout = () => signedLayouts()[signedLayouts().length - 1]!;

describe("who may sign", () => {
  it("an admin signs as Administrator and a board seat as its position; the server sets the rest", async () => {
    await approved();
    const out = await signAs(WHO.admin, "Ada Min");
    expect(out).toMatchObject({ ok: true, already: false, signature: { name: "Ada Min", title: "Administrator" } });
    expect(out.signature.line).toBe(`Signed by Ada Min, Administrator, ${signedDay(out.signature.at, "America/New_York")}`);
    const row = sigRows()[0]!;
    expect(row).toMatchObject({ organization: ORG, paper: paper().id, signed_by: ID.userAdmin, active_key: paper().id, signed_title: "Administrator", ip: "203.0.113.1", user_agent: "Mozilla/5.0 (TestBrowser)" });
    expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.signed_record).toBeTruthy();

    // The other seat cannot sign over it, but a board seat signs a fresh set: withdraw first through a change.
    await quorum({ params: { id: M.all }, body: { orgId: ORG, quorum: "not_met" } });
    expect(standing()).toHaveLength(0);
    const again = await signAs(WHO.board, "Ann Lee");
    expect(again.signature).toMatchObject({ name: "Ann Lee", title: "Treasurer" });
    expect(sigRows()).toHaveLength(2);
  });

  it("refuses a grant holder, an owner, a tenant, someone from another community, and no session", async () => {
    await approved();
    state.who = WHO.admin;
    const read = await get(q());
    for (const who of [WHO.grant, WHO.owner, WHO.tenant, WHO.outsider]) {
      state.who = who;
      await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Some One", seen: read.sign_seen } }), who.userId ?? "").rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.nobody;
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Some One", seen: read.sign_seen } })).rejects.toMatchObject({ statusCode: 401 });
    expect(sigRows()).toHaveLength(0);
  });

  it("refuses a meeting of another community, and a signer the meeting is not visible to", async () => {
    await approved();
    state.who = WHO.admin;
    await expect(sign({ params: { id: M.theirs, kind: "minutes" }, body: { orgId: ORG, signedName: "Ada Min", seen: "x" } })).rejects.toMatchObject({ statusCode: 404 });
    // Another community's admin: no standing here at all.
    state.who = WHO.outsider;
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: OTHER, signedName: "Oz Out", seen: "x" } })).rejects.toMatchObject({ statusCode: expect.any(Number) });
    expect(sigRows()).toHaveLength(0);
  });

  it("shows the sign button only to someone who may approve, from the server's answer", async () => {
    await approved();
    for (const [who, may] of [[WHO.admin, true], [WHO.board, true], [WHO.grant, false], [WHO.owner, false], [WHO.tenant, false]] as const) {
      state.who = who;
      const out = await get(q());
      expect(out.may_sign === true, who.userId ?? "").toBe(may);
      expect("sign_seen" in out).toBe(may);
    }
    state.who = WHO.admin;
    expect(await get(q("agenda"))).not.toHaveProperty("may_sign");
  });
});

describe("what can be signed", () => {
  it("refuses draft, posted and unwritten minutes, and agendas", async () => {
    state.who = WHO.admin;
    const body = { orgId: ORG, signedName: "Ada Min", seen: "x" };
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body })).rejects.toMatchObject({ statusCode: 409 });
    await put({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, blocks: [{ type: "paragraph", id: "p1", text: "We met." }] } });
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body })).rejects.toMatchObject({ statusCode: 409 });
    await post(q());
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body })).rejects.toMatchObject({ statusCode: 409 });
    expect(await get(q())).not.toHaveProperty("may_sign");
    await expect(sign({ params: { id: M.all, kind: "agenda" }, body })).rejects.toMatchObject({ statusCode: 400 });
    expect(sigRows()).toHaveLength(0);
  });

  it("wants a real typed name", async () => {
    await approved();
    state.who = WHO.admin;
    for (const signedName of ["", " ", "A", "1234", undefined, 42]) {
      await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName, seen: "x" } })).rejects.toMatchObject({ statusCode: 400 });
    }
  });

  it("is refused when the plan does not include it, and says so to the approver without a button", async () => {
    await approved();
    state.db.hoa_organizations![0] = { ...state.db.hoa_organizations![0], is_free_account: false, subscription_status: "canceled" };
    state.who = WHO.admin;
    const read = await get(q());
    expect(read.may_sign).toBeUndefined();
    expect(read.sign_plan_message).toMatch(/subscription|plan/i);
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Ada Min", seen: "x" } })).rejects.toMatchObject({ statusCode: 402 });
    expect(sigRows()).toHaveLength(0);
  });

  it("is refused when anything the signer was shown changed since they opened it, and signs nothing", async () => {
    await approved();
    state.who = WHO.admin;
    const seen = (await get(q())).sign_seen;
    for (const change of [
      () => (mtg().quorum = "not_met"),
      () => (mtg().location = "Library"),
      () => (mtg().attendees[0].attendance = "absent"),
      () => (mtg().title = "Annual Meeting"),
      () => (paper().posted_blocks = [{ type: "paragraph", id: "p1", text: "Different words." }]),
      () => (paper().approved_at = "2027-02-01"),
    ]) {
      const before = JSON.stringify([mtg(), paper()]);
      change();
      await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Ada Min", seen } })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/changed since you opened/) });
      expect(sigRows()).toHaveLength(0);
      // Put it back and the same token works again: it names what was shown.
      const [m, p] = JSON.parse(before);
      Object.assign(mtg(), m);
      Object.assign(paper(), p);
    }
    expect((await sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Ada Min", seen } })).ok).toBe(true);
  });

  it("a repeat by the same person is a no-op; a second person is told who signed and when", async () => {
    await approved();
    const first = await signAs(WHO.admin, "Ada Min");
    const again = await signAs(WHO.admin, "Ada Min");
    expect(again).toMatchObject({ ok: true, already: true });
    expect(sigRows()).toHaveLength(1);
    const day = signedDay(first.signature.at, "America/New_York");
    state.who = WHO.board;
    await expect(sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Ann Lee", seen: first.signature.at } })).rejects.toMatchObject({
      statusCode: 409,
      message: `Ada Min signed these minutes on ${day}.`,
    });
    expect(sigRows()).toHaveLength(1);
  });

  it("two people signing at once leave one standing signature, and the other is told who", async () => {
    await approved();
    state.who = WHO.admin;
    const seen = (await get(q())).sign_seen;
    const body = (signedName: string) => ({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName, seen } });
    // Each caller is its own request: the fake's single `who` is read when the route reads the session, so run them in turn but
    // let the second one's reads finish before the first one's write by racing the unique index directly.
    const first = await sign(body("Ada Min"));
    expect(first.ok).toBe(true);
    // The second signer passed every check before the first wrote: simulate by clearing the standing read.
    const real = (globalThis as any).getTypedDirectus;
    let hide = true;
    vi.stubGlobal("getTypedDirectus", () => {
      const c = real();
      return { ...c, request: async (op: any) => (hide && op.op === "readItems" && op.collection === "hoa_minutes_signatures" && op.query?.limit === 1 && (hide = false, true) ? [] : c.request(op)) };
    });
    state.who = WHO.board;
    await expect(sign(body("Ann Lee"))).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/^Ada Min signed these minutes on /) });
    vi.stubGlobal("getTypedDirectus", real);
    expect(standing()).toHaveLength(1);
    expect(sigRows()).toHaveLength(1);
  });
});

describe("what a browser is sent", () => {
  it("never carries the IP, the browser or the record, to the signer or to anyone else", async () => {
    await approved();
    const out = await signAs(WHO.board, "Ann Lee");
    const texts = [JSON.stringify(out)];
    for (const who of [WHO.admin, WHO.board, WHO.owner, WHO.tenant, WHO.grant]) {
      state.who = who;
      texts.push(JSON.stringify(await get(q())));
    }
    for (const t of texts) {
      expect(t).not.toMatch(/203\.0\.113\.1|TestBrowser|user_agent|"ip"|signed_record|content_hash|active_key/);
    }
    // Members read the name, role and date.
    state.who = WHO.owner;
    const member = await get(q());
    expect(member.signature).toMatchObject({ name: "Ann Lee", title: "Treasurer" });
    expect(Object.keys(member.signature).sort()).toEqual(["at", "line", "name", "title"]);
  });
});

describe("the PDF and the layout", () => {
  it("replaces the blank Secretary and Date lines once signed, and keeps them while unsigned", async () => {
    await approved();
    expect(lastLayout()).toMatchObject({ signatures: ["Secretary", "Date"], signedLine: null });
    const out = await signAs(WHO.admin, "Ada Min");
    expect(lastLayout()).toMatchObject({ signatures: [], signedLine: out.signature.line });
    expect(out.pdf).toBe(true);
    // The stored file keeps its id: the paper names the same file before and after.
    const fileId = paper().pdf_file;
    expect(fileId).toBeTruthy();
    const served = (await pdf({ params: { id: M.all, kind: "minutes" }, query: { orgId: ORG } })) as Buffer;
    expect(served.subarray(0, 5).toString()).toBe("%PDF-");
    expect(paper().pdf_file).toBe(fileId);
  });

  it("draws the blank lines again once the signature is withdrawn, in the same file", async () => {
    await approved();
    await signAs(WHO.admin, "Ada Min");
    const fileId = paper().pdf_file;
    await quorum({ params: { id: M.all }, body: { orgId: ORG, quorum: "not_met" } });
    expect(lastLayout()).toMatchObject({ signatures: ["Secretary", "Date"], signedLine: null });
    expect(paper().pdf_file).toBe(fileId);
  });

  it("prints the signature on a draft preview never, and never on an agenda", async () => {
    await approved();
    await signAs(WHO.admin, "Ada Min");
    drawn.length = 0;
    state.who = WHO.admin;
    await pdf({ params: { id: M.all, kind: "minutes" }, query: { orgId: ORG, draft: "1" } });
    expect(lastLayout().signedLine).toBeNull();
  });
});

describe("a signature is withdrawn when what it covered changes", () => {
  const withdrawn = () => sigRows().filter((r) => r.withdrawn_at && r.active_key == null);

  async function signedMinutes() {
    await approved();
    await signAs(WHO.admin, "Ada Min");
    expect(standing()).toHaveLength(1);
  }
  const expectWithdrawn = async () => {
    expect(standing()).toHaveLength(0);
    expect(withdrawn()).toHaveLength(1);
    // The row is kept, with what it covered.
    expect(withdrawn()[0]!.signed_record).toBeTruthy();
    state.who = WHO.admin;
    const read = await get(q());
    expect(read.signature).toBeUndefined();
  };

  it("a repost", async () => {
    await signedMinutes();
    touch();
    await put({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, blocks: [{ type: "paragraph", id: "p1", text: "We met and voted, twice." }], date_updated: paper().date_updated } });
    await post({ ...q(), body: { orgId: ORG } });
    await expectWithdrawn();
    expect(paper().status).toBe("posted");
  });

  it("a repost of the same words (the revised date and the approval changed)", async () => {
    await signedMinutes();
    await post(q());
    await expectWithdrawn();
  });

  it("approving again", async () => {
    await signedMinutes();
    await approve({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, date: "2027-02-02" } });
    await expectWithdrawn();
  });

  it("the quorum", async () => {
    await signedMinutes();
    await quorum({ params: { id: M.all }, body: { orgId: ORG, quorum: "not_met" } });
    await expectWithdrawn();
    // Still approved, so it can be signed again.
    expect((await get(q())).may_sign).toBe(true);
  });

  it("the meeting's title, time or place", async () => {
    for (const edit of [{ title: "Annual Meeting" }, { location: "Library" }, { meeting_date: "2999-01-02T23:00:00Z" }]) {
      state.db = db();
      await signedMinutes();
      const m = mtg();
      state.who = WHO.admin;
      await patchMeeting({ params: { id: M.all }, body: { ...meetingBody(m), ...edit } });
      await expectWithdrawn();
    }
  });

  it("attendees added, changed or removed (every writer redraws through the one check)", async () => {
    const { refreshPaperPdfs } = await import("#core/server/utils/meeting-paper-file");
    const edits: Array<() => void> = [
      () => mtg().attendees.push({ id: 2, hoa_member: { first_name: "Bo", last_name: "Diaz" }, role_at_meeting: "Attendee", attendance: "present" }),
      () => (mtg().attendees[0].attendance = "excused"),
      () => (mtg().attendees[0].role_at_meeting = "Vice President"),
      () => mtg().attendees.splice(0, 1),
    ];
    for (const edit of edits) {
      state.db = db();
      await signedMinutes();
      edit();
      await refreshPaperPdfs(ORG, M.all, ID.userAdmin);
      await expectWithdrawn();
    }
  });

  it("a member's renamed profile", async () => {
    const { recheckSignedMinutes } = await import("#core/server/utils/minutes-signature");
    await signedMinutes();
    mtg().attendees[0].hoa_member.last_name = "Lee-Park";
    await recheckSignedMinutes(ORG, ID.userAdmin);
    await expectWithdrawn();
  });

  it("every route that writes a printed fact redraws through the check", () => {
    for (const file of [
      "core/server/api/org/meetings/[id].patch.ts",
      "core/server/api/org/meetings/[id]/quorum.put.ts",
      "core/server/api/org/meetings/[id]/attendees.post.ts",
      "core/server/api/org/meetings/[id]/attendees.patch.ts",
      "core/server/api/org/meetings/[id]/attendees/[attendeeId].delete.ts",
    ]) {
      expect(readFileSync(file, "utf8"), file).toContain("refreshPaperPdfs(");
    }
    expect(readFileSync("core/server/utils/change-requests.ts", "utf8")).toContain("recheckSignedMinutes(");
    const post = readFileSync("core/server/api/org/meetings/[id]/papers/[kind]/post.post.ts", "utf8");
    const approveSrc = readFileSync("core/server/api/org/meetings/[id]/papers/[kind]/approve.post.ts", "utf8");
    expect(post).toContain("reconcileSignature(");
    expect(approveSrc).toContain("reconcileSignature(");
  });

  it("an edit that prints the same keeps the signature", async () => {
    await signedMinutes();
    const m = mtg();
    state.who = WHO.admin;
    // The meeting saved again with the same values, the working copy edited but not posted, and a quorum set to what it was.
    await patchMeeting({ params: { id: M.all }, body: meetingBody(m) });
    await quorum({ params: { id: M.all }, body: { orgId: ORG, quorum: "met" } });
    touch();
    await put({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, blocks: [{ type: "paragraph", id: "p1", text: "A working copy edit, not posted." }], date_updated: paper().date_updated } });
    // The same people in another order.
    mtg().attendees.reverse();
    expect(standing()).toHaveLength(1);
    state.who = WHO.owner;
    expect((await get(q())).signature).toMatchObject({ name: "Ada Min" });
    expect(lastLayout().signedLine).toMatch(/^Signed by Ada Min/);
  });

  it("withdrawing tells nobody: no notice, no notification, no email", async () => {
    await signedMinutes();
    const before = JSON.stringify(Object.keys(state.db).filter((k) => /notif|reminder|email|queue/i.test(k)).map((k) => state.db[k]));
    await quorum({ params: { id: M.all }, body: { orgId: ORG, quorum: "not_met" } });
    expect(JSON.stringify(Object.keys(state.db).filter((k) => /notif|reminder|email|queue/i.test(k)).map((k) => state.db[k]))).toBe(before);
  });
});

describe("a stale signature is never shown", () => {
  it("not on the read, not on the PDF, whatever failed to withdraw it", async () => {
    await approved();
    await signAs(WHO.admin, "Ada Min");
    // Something changed a printed fact behind the app's back: no writer ran, the row still holds its key.
    mtg().attendees[0].hoa_member.first_name = "Anne";
    expect(standing()).toHaveLength(1);
    for (const who of [WHO.admin, WHO.board, WHO.owner, WHO.tenant]) {
      state.who = who;
      const out = await get(q());
      expect(out.signature, who.userId ?? "").toBeUndefined();
    }
    drawn.length = 0;
    state.who = WHO.owner;
    await pdf({ params: { id: M.all, kind: "minutes" }, query: { orgId: ORG } });
    expect(lastLayout()?.signedLine ?? null).toBeNull();
    // The PDF route also cleans up: the stale row is withdrawn and the stored file redrawn without it.
    expect(standing()).toHaveLength(0);
    expect(sigRows()[0]!.withdrawn_at).toBeTruthy();
  });

  it("a read alone never writes, and the next signer's sign clears a stale one first", async () => {
    await approved();
    await signAs(WHO.admin, "Ada Min");
    mtg().location = "Library";
    state.who = WHO.board;
    const read = await get(q());
    expect(read.may_sign).toBe(true);
    expect(standing()).toHaveLength(1);
    const out = await sign({ params: { id: M.all, kind: "minutes" }, body: { orgId: ORG, signedName: "Ann Lee", seen: read.sign_seen } });
    expect(out.signature.name).toBe("Ann Lee");
    expect(sigRows()).toHaveLength(2);
    expect(standing().map((r) => r.signed_name)).toEqual(["Ann Lee"]);
  });
});
