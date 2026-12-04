/**
 * Moderation (docs/spec-ideas.md, "Moderation", "Notifications"; Decided 2):
 * reporting once per member while open (a new round after a dismissal), the
 * reported-ideas list and dismissing; hiding with a reason, which resolves
 * every open report as actioned and tells the author; unhiding; the history
 * rows both write, kept from other members; and whoever runs ideas hearing of
 * a new idea and of a report, with no anonymous author's name and no
 * reporter's name in the notice. Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";
import { ideaReportId } from "#core/server/utils/idea-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());
vi.mock("#core/server/utils/member-restrictions", () => ({ requireCanPost: async () => ({ status: "active", restricted: false }) }));

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.admin, db: ideasDb(), storage: {}, requests: [] };
let fixture: ReturnType<typeof stubIdeaGlobals>;
let report: Handler, reports: Handler, dismiss: Handler, hide: Handler, unhide: Handler, getOne: Handler, create: Handler;

beforeAll(async () => {
  fixture = stubIdeaGlobals(state);
  report = (await import("#core/server/api/org/ideas/[id]/report.post")).default as Handler;
  reports = (await import("#core/server/api/org/ideas/reports/index.get")).default as Handler;
  dismiss = (await import("#core/server/api/org/ideas/reports/[reportId]/dismiss.post")).default as Handler;
  hide = (await import("#core/server/api/org/ideas/[id]/hide.post")).default as Handler;
  unhide = (await import("#core/server/api/org/ideas/[id]/unhide.post")).default as Handler;
  getOne = (await import("#core/server/api/org/ideas/[id].get")).default as Handler;
  create = (await import("#core/server/api/org/ideas/index.post")).default as Handler;
});

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.admin;
  state.requests = [];
  state.notices = [];
  state.ledger = [];
  fixture.resetRateLimit();
});

const as = (who: (typeof WHO)[keyof typeof WHO]) => (state.who = who);
const RUNNER_IDS = ["uAd", "uBd", "uM"];
const report$ = (id: string, body: Record<string, unknown> = { reason: "spam" }) => report(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const hide$ = (id: string, reason?: unknown) => hide(ev({ params: { id }, body: { orgId: ORG, reason } }));
const unhide$ = (id: string) => unhide(ev({ params: { id }, body: { orgId: ORG } }));
const list$ = (query: Record<string, unknown> = {}) => reports(ev({ query: { orgId: ORG, ...query } }));
const dismiss$ = (reportId: string, body: Record<string, unknown> = {}) => dismiss(ev({ params: { reportId }, body: { orgId: ORG, ...body } }));
const idea = (id: string) => state.db.hoa_ideas!.find((i) => i.id === id)!;
const reportRows = () => state.db.hoa_idea_reports!;
const reads = () => state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read"));
const runnerNotices = () => state.notices!.filter((n) => n.collection === "hoa_idea_reports" || String(n.item ?? "").startsWith("new:"));

describe("POST /:id/report", () => {
  it("any active member who sees the idea and is not its author; one open report, with a deterministic id", async () => {
    as(WHO.tenant);
    const res = await report$("i-named", { reason: "personal", details: "  Has my phone number  " });
    expect(res).toMatchObject({ reported: true, created: true, reportId: ideaReportId("i-named", "uT", 0) });
    expect(reportRows()).toEqual([
      expect.objectContaining({ id: ideaReportId("i-named", "uT", 0), idea: "i-named", organization: ORG, reporter: "uT", reason: "personal", details: "Has my phone number", status: "open" }),
    ]);
    expect(reads()).toEqual(["batch+context"]);
  });

  it("a second click on an open report is the same report, and nothing more is written or sent", async () => {
    as(WHO.tenant);
    await report$("i-named");
    const again = await report$("i-named", { reason: "offensive" });
    expect(again).toMatchObject({ reported: true, created: false, reportId: ideaReportId("i-named", "uT", 0) });
    expect(reportRows()).toHaveLength(1);
    expect(reportRows()[0]!.reason).toBe("spam");
    expect(runnerNotices()).toHaveLength(1);
  });

  it("two tabs at once write one report", async () => {
    as(WHO.tenant);
    const both = await Promise.all([report$("i-named"), report$("i-named")]);
    expect(both.every((r) => r.reported)).toBe(true);
    expect(reportRows()).toHaveLength(1);
  });

  it("after a dismissal the same member can report again: a new round, a new report", async () => {
    as(WHO.tenant);
    await report$("i-named");
    as(WHO.board);
    await dismiss$(ideaReportId("i-named", "uT", 0));
    as(WHO.tenant);
    const res = await report$("i-named", { reason: "offensive" });
    expect(res).toMatchObject({ created: true, reportId: ideaReportId("i-named", "uT", 1) });
    expect(reportRows().map((r) => r.status)).toEqual(["dismissed", "open"]);
  });

  it("refused: the author (403), a pending member (403), a hidden idea (404), another community's idea (404), a bad reason or long details (400)", async () => {
    as(WHO.author);
    await expect(report$("i-named")).rejects.toMatchObject({ statusCode: 403, data: { reason: "own_idea" } });
    as(WHO.pending);
    await expect(report$("i-named")).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.tenant);
    await expect(report$("i-hidden")).rejects.toMatchObject({ statusCode: 404 });
    await expect(report$("i-foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(report$("i-named", { reason: "boring" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "reason" } });
    await expect(report$("i-named", { reason: "other", details: "x".repeat(1001) })).rejects.toMatchObject({ statusCode: 400, data: { reason: "details_too_long" } });
    expect(reportRows()).toEqual([]);
  });

  it("tells whoever runs ideas, folded into one bell row, never naming the reporter or an anonymous author", async () => {
    as(WHO.tenant);
    await report$("i-anon", { reason: "duplicate" });
    const [n] = runnerNotices();
    expect([...n.recipientUserIds].sort()).toEqual([...RUNNER_IDS].sort());
    expect(n).toMatchObject({
      category: "request",
      collection: "hoa_idea_reports",
      item: `reported:${ORG}`,
      path: "/ideas",
      subject: "Idea reported: “Quiet hours”",
      message: "A member reported “Quiet hours” as a duplicate.",
    });
    expect(n.bellCollapse.subjectFor(4)).toBe("4 new in Reported ideas");
    for (const mark of ["Ty", "Tran", "Jane", "Ames"]) expect(JSON.stringify({ s: n.subject, m: n.message }), mark).not.toContain(mark);
  });

  it("a runner who reports is not told of their own report", async () => {
    as(WHO.board);
    await report$("i-named");
    expect(runnerNotices()[0]!.recipientUserIds.sort()).toEqual(["uAd", "uM"]);
  });

  it("the detail says the caller has an open report", async () => {
    as(WHO.tenant);
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can).toMatchObject({ canReport: true, reported: false });
    await report$("i-named");
    expect((await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).can).toMatchObject({ reported: true });
  });
});

describe("GET /reports and POST /reports/:reportId/dismiss", () => {
  const seed = () => {
    reportRows().push(
      { id: "r-old-open", idea: "i-anon", organization: ORG, reporter: "uT", reason: "offensive", details: "Rude", status: "open", date_created: "2026-11-10T10:00:00.000Z" },
      { id: "r-new-dismissed", idea: "i-named", organization: ORG, reporter: "uB", reason: "spam", details: null, status: "dismissed", resolution_note: "Fine", resolved_by: "uBd", resolved_at: "2026-11-12T10:00:00.000Z", date_created: "2026-11-11T10:00:00.000Z" },
      { id: "r-new-open", idea: "i-named", organization: ORG, reporter: "uB", reason: "duplicate", details: "Same as bike room", status: "open", date_created: "2026-11-12T10:00:00.000Z" },
      { id: "r-foreign", idea: "i-foreign", organization: OTHER, reporter: "uX", reason: "spam", status: "open", date_created: "2026-11-13T10:00:00.000Z" }
    );
  };

  it("open reports first, then newest; with the idea's title, the reporter's name, the reason and details", async () => {
    seed();
    as(WHO.manager);
    const res = await list$();
    expect(res.reports.map((r: any) => r.id)).toEqual(["r-new-open", "r-old-open", "r-new-dismissed"]);
    expect(res.open).toBe(2);
    expect(res.reports[1]).toMatchObject({
      status: "open",
      reason: "offensive",
      reasonLabel: "Offensive",
      details: "Rude",
      idea: { id: "i-anon", title: "Quiet hours", isHidden: false },
      reporter: { id: "uT", name: "Ty Tran" },
      resolution: null,
    });
    expect(res.reports[2].resolution).toEqual({ note: "Fine", at: "2026-11-12T10:00:00.000Z", by: { id: "uBd", name: "Bea Board" } });
    expect((await list$({ status: "open" })).reports.map((r: any) => r.id)).toEqual(["r-new-open", "r-old-open"]);
    expect(reads()).toEqual(["batch+context", "batch+context"]);
  });

  it("never carries an idea's author", async () => {
    seed();
    const text = JSON.stringify(await list$());
    for (const mark of [`"uA"`, "Jane", "Ames"]) expect(text, mark).not.toContain(mark);
  });

  it("for whoever runs ideas only", async () => {
    for (const who of [WHO.tenant, WHO.author, WHO.projects]) {
      as(who);
      await expect(list$()).rejects.toMatchObject({ statusCode: 403 });
      await expect(dismiss$("r-new-open")).rejects.toMatchObject({ statusCode: 403 });
    }
    as(WHO.pending);
    await expect(list$()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("dismiss: the idea stays; the report is resolved with who, when and the note", async () => {
    seed();
    as(WHO.board);
    const res = await dismiss$("r-new-open", { note: "  Different idea  " });
    expect(res.report).toMatchObject({ id: "r-new-open", status: "dismissed", resolution: { note: "Different idea", by: { id: "uBd" } } });
    const row = reportRows().find((r) => r.id === "r-new-open")!;
    expect(row).toMatchObject({ status: "dismissed", resolution_note: "Different idea", resolved_by: "uBd" });
    expect(Date.parse(row.resolved_at)).not.toBeNaN();
    expect(idea("i-named").is_hidden).toBe(false);
  });

  it("on a runner's own idea: the reporter is withheld, and only an admin may dismiss", async () => {
    seed();
    idea("i-named").user_created = "uM";
    as(WHO.manager);
    const mine = (await list$()).reports.find((r: any) => r.id === "r-new-open");
    expect(mine).toMatchObject({ ownIdea: true, reporter: null, canDismiss: false });
    expect(JSON.stringify(mine)).not.toContain("uB");
    const other = (await list$()).reports.find((r: any) => r.id === "r-old-open");
    expect(other).toMatchObject({ ownIdea: false, reporter: { id: "uT" }, canDismiss: true });
    await expect(dismiss$("r-new-open")).rejects.toMatchObject({ statusCode: 403, data: { reason: "own_idea" } });
    expect(reportRows().find((r) => r.id === "r-new-open")!.status).toBe("open");
    as(WHO.board);
    expect((await list$()).reports.find((r: any) => r.id === "r-new-open")).toMatchObject({ ownIdea: false, reporter: { id: "uB" }, canDismiss: true });

    idea("i-named").user_created = "uAd";
    as(WHO.admin);
    expect((await list$()).reports.find((r: any) => r.id === "r-new-open")).toMatchObject({ ownIdea: true, reporter: null, canDismiss: true });
    expect((await dismiss$("r-new-open")).report).toMatchObject({ status: "dismissed", reporter: null, canDismiss: false });
  });

  it("dismiss refused: another community's report (404), a resolved one (409), a long note (400)", async () => {
    seed();
    await expect(dismiss$("r-foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(dismiss$("r-new-dismissed")).rejects.toMatchObject({ statusCode: 409 });
    await expect(dismiss$("r-new-open", { note: "x".repeat(1001) })).rejects.toMatchObject({ statusCode: 400 });
    expect(reportRows().find((r) => r.id === "r-new-open")!.status).toBe("open");
  });
});

describe("POST /:id/hide and /:id/unhide", () => {
  it("hides with a reason, resolves every open report on it as actioned, and leaves the rest alone", async () => {
    reportRows().push(
      { id: "r1", idea: "i-named", organization: ORG, reporter: "uT", reason: "spam", status: "open" },
      { id: "r2", idea: "i-named", organization: ORG, reporter: "uB", reason: "offensive", status: "open" },
      { id: "r3", idea: "i-named", organization: ORG, reporter: "uP", reason: "spam", status: "dismissed", resolved_by: "uBd" },
      { id: "r4", idea: "i-anon", organization: ORG, reporter: "uT", reason: "spam", status: "open" }
    );
    as(WHO.manager);
    const res = await hide$("i-named", "  Shares a neighbour's phone number  ");
    expect(res).toMatchObject({ hidden: true, changed: true, reportsActioned: 2 });
    expect(res.idea).toMatchObject({ isHidden: true, hiddenReason: "Shares a neighbour's phone number" });
    expect(idea("i-named")).toMatchObject({ is_hidden: true, hidden_reason: "Shares a neighbour's phone number" });
    const byId = Object.fromEntries(reportRows().map((r) => [r.id, r]));
    for (const id of ["r1", "r2"]) {
      expect(byId[id]).toMatchObject({ status: "actioned", resolved_by: "uM", resolution_note: "Shares a neighbour's phone number" });
      expect(Date.parse(byId[id].resolved_at)).not.toBeNaN();
    }
    expect(byId.r3).toMatchObject({ status: "dismissed", resolved_by: "uBd" });
    expect(byId.r4.status).toBe("open");
    expect(reads()).toEqual(["batch+context"]);
  });

  it("writes a history row that keeps the status, and tells the author with the reason", async () => {
    as(WHO.board);
    await hide$("i-named", "Personal details");
    const last = state.db.hoa_idea_events!.filter((e) => e.idea === "i-named").at(-1);
    expect(last).toMatchObject({ from_status: "submitted", to_status: "submitted", note: "Hidden: Personal details", actor: "uBd" });
    expect(state.notices).toEqual([
      expect.objectContaining({
        recipientUserIds: ["uA"],
        category: "request",
        collection: "hoa_ideas",
        item: "i-named",
        subject: "Your idea “Bike racks” was hidden",
        message: "The board hid it from other members: Personal details",
      }),
    ]);
    expect(state.ledger).toEqual([]);
  });

  it("does not tell the author when they hid it themselves", async () => {
    idea("i-named").user_created = "uAd";
    await hide$("i-named", "Posted twice");
    expect(state.notices).toEqual([]);
  });

  it("a reason is required (at most 300 characters); hiding twice changes nothing more", async () => {
    await expect(hide$("i-named")).rejects.toMatchObject({ statusCode: 400, data: { reason: "reason_required" } });
    await expect(hide$("i-named", "x".repeat(301))).rejects.toMatchObject({ statusCode: 400, data: { reason: "reason_too_long" } });
    expect(idea("i-named").is_hidden).toBe(false);
    await hide$("i-named", "Spam");
    const again = await hide$("i-named", "Spam");
    expect(again).toMatchObject({ hidden: true, changed: false });
    expect(state.db.hoa_idea_events!.filter((e) => e.idea === "i-named" && e.from_status === e.to_status)).toHaveLength(1);
    expect(state.notices).toHaveLength(1);
  });

  it("unhide clears the flag and reason and writes a history row; no notice", async () => {
    as(WHO.admin);
    const res = await unhide$("i-hidden");
    expect(res).toMatchObject({ hidden: false, changed: true });
    expect(idea("i-hidden")).toMatchObject({ is_hidden: false, hidden_reason: null });
    expect(state.db.hoa_idea_events!.filter((e) => e.idea === "i-hidden").at(-1)).toMatchObject({ from_status: "submitted", to_status: "submitted", note: "Shown again", actor: "uAd" });
    expect(state.notices).toEqual([]);
    expect(await unhide$("i-hidden")).toMatchObject({ changed: false });
  });

  it("for whoever runs ideas only; another community's idea is a 404", async () => {
    for (const who of [WHO.author, WHO.tenant, WHO.projects]) {
      as(who);
      await expect(hide$("i-named", "Spam")).rejects.toMatchObject({ statusCode: 403 });
    }
    as(WHO.ownerB); // the hidden idea's author
    await expect(unhide$("i-hidden")).rejects.toMatchObject({ statusCode: 403 });
    as(WHO.admin);
    await expect(hide$("i-foreign", "Spam")).rejects.toMatchObject({ statusCode: 404 });
    expect(idea("i-named").is_hidden).toBe(false);
  });

  it("the hide and unhide rows reach the author and runners, never other members", async () => {
    await hide$("i-named", "Personal details");
    await unhide$("i-named");
    const notes = async () => (await getOne(ev({ params: { id: "i-named" }, query: { orgId: ORG } }))).history.map((h: any) => h.note);
    expect(await notes()).toEqual([null, "Hidden: Personal details", "Shown again"]);
    as(WHO.author);
    expect(await notes()).toEqual([null, "Hidden: Personal details", "Shown again"]);
    as(WHO.tenant);
    expect(await notes()).toEqual([null]);
  });
});

describe("a new idea tells whoever runs ideas", () => {
  const share = (body: Record<string, unknown>) => create(ev({ body: { orgId: ORG, title: "Bike room", body: "By the garage.", ...body } }));

  it("folded into one bell row, with the author's name on a named idea", async () => {
    as(WHO.author);
    const res = await share({});
    const [n] = state.notices!;
    expect([...n.recipientUserIds].sort()).toEqual([...RUNNER_IDS].sort());
    expect(n).toMatchObject({
      category: "request",
      collection: "hoa_ideas",
      item: `new:${ORG}`,
      path: `/ideas/${res.idea.id}`,
      subject: "New idea: “Bike room”",
      message: "Jane Ames shared an idea: “Bike room”.",
    });
    expect(n.bellCollapse.subjectFor(3)).toBe("3 new in Ideas");
    expect(state.requests.filter((r) => r.startsWith("batch") || r.startsWith("read:"))).toEqual(["batch+context"]);
  });

  it("an anonymous idea's notice says “A neighbour”, never the name", async () => {
    as(WHO.author);
    await share({ isAnonymous: true });
    const [n] = state.notices!;
    expect(n.message).toBe("A neighbour shared an idea: “Bike room”.");
    for (const mark of ["Jane", "Ames"]) expect(JSON.stringify({ s: n.subject, m: n.message }), mark).not.toContain(mark);
  });

  it("a runner sharing an idea is not told of it", async () => {
    as(WHO.board);
    await share({});
    expect([...state.notices![0]!.recipientUserIds].sort()).toEqual(["uAd", "uM"]);
  });
});
