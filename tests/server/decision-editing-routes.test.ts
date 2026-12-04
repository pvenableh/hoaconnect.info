/**
 * Drafting a decision (docs/spec-decisions.md, "Routes", step 4): create makes
 * a draft with option rows (UUIDv5 ids, keys) and the JSON mirror; PATCH edits
 * a draft fully and an open decision only in its write-up, summary and a later
 * deadline; PUT /:id/options replaces a draft's list (add, edit, remove,
 * reorder), deleting a removed option's files, and is locked once it opens.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState, type Who } from "./__fixtures__/decisions-db";
import { decisionOptionId } from "#core/server/utils/decision-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());
vi.mock("#core/server/utils/member-names", () => ({
  ledgerActorFor: async () => ({ userId: "uAd", name: "Al Admin", email: null }),
}));

const state: DecisionState = { who: WHO.admin, db: decisionsDb(), notified: [] };

type Handler = (e: any) => Promise<any>;
let create: Handler;
let patch: Handler;
let putOptions: Handler;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  vi.stubGlobal("requirePollManage", async () => {
    const w = state.who as Who;
    if (!(w.admin || w.board || w.feedback)) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  });
  create = (await import("#core/server/api/org/polls/create.post")).default as Handler;
  patch = (await import("#core/server/api/org/polls/[id].patch")).default as Handler;
  putOptions = (await import("#core/server/api/org/polls/[id]/options.put")).default as Handler;
});

beforeEach(() => {
  state.db = decisionsDb();
  state.who = WHO.admin;
  state.notified = [];
  state.audited = [];
  state.announced = [];
  state.storage = {};
});

const optionRows = (poll: string) => state.db.hoa_poll_options!.filter((o) => o.poll === poll).sort((a, b) => a.sort - b.sort);

describe("POST /api/org/polls/create", () => {
  const make = (body: Record<string, unknown>) => create(ev({ body: { orgId: ORG, title: "Lobby paint", options: [{ label: "Sage" }, { label: "Slate" }], ...body } }));

  it("makes a ballot draft with option rows keyed and id'd by UUIDv5, and the JSON mirror", async () => {
    const res = await make({
      kind: "ballot",
      body: "<p>Why <script>x()</script>now</p>",
      quorum_percent: 50,
      target_audience: "all",
      closes_at: "2099-01-01T00:00:00Z",
      options: [{ label: "Sage", summary: "Soft", tags: ["Low VOC"], cost: 1200, cost_note: "per floor" }, { label: "Slate" }],
    });
    expect(res).toMatchObject({ kind: "ballot", status: "draft" });
    const poll = state.db.hoa_polls!.find((p) => p.id === res.id)!;
    expect(poll).toMatchObject({
      kind: "ballot",
      status: "draft",
      organization: ORG,
      target_audience: "owners",
      results_visibility: "after_close",
      quorum_percent: 50,
      body: "<p>Why now</p>",
      options: [{ id: "o1", label: "Sage" }, { id: "o2", label: "Slate" }],
    });
    expect(optionRows(res.id)).toEqual([
      { id: decisionOptionId(res.id, "o1"), poll: res.id, organization: ORG, key: "o1", sort: 1, label: "Sage", summary: "Soft", tags: ["Low VOC"], cost: 1200, cost_note: "per floor" },
      { id: decisionOptionId(res.id, "o2"), poll: res.id, organization: ORG, key: "o2", sort: 2, label: "Slate", summary: null, tags: [], cost: null, cost_note: null },
    ]);
    // A draft says nothing; the open route announces it.
    expect(state.announced).toEqual([]);
  });

  it("is a draft even when asked to open, and the poll form's option ids become keys", async () => {
    const res = await make({ status: "open", options: [{ id: "c4e9ef5b", label: "Yes" }, { id: "99990f4a", label: "No" }] });
    expect(res).toMatchObject({ kind: "poll", status: "draft" });
    expect(optionRows(res.id).map((o) => o.key)).toEqual(["c4e9ef5b", "99990f4a"]);
  });

  it("refuses a ballot with multiple choice, too few options, an unknown kind, and someone who does not run decisions", async () => {
    await expect(make({ kind: "ballot", allow_multiple: true })).rejects.toMatchObject({ statusCode: 400, data: { reason: "multiple" } });
    await expect(make({ options: [{ label: "Only" }] })).rejects.toMatchObject({ statusCode: 400, data: { reason: "options" } });
    await expect(make({ kind: "election" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "kind" } });
    state.who = WHO.ownerA;
    await expect(make({})).rejects.toMatchObject({ statusCode: 403 });
    expect(state.db.hoa_polls!.filter((p) => p.title === "Lobby paint")).toEqual([]);
  });

  it("takes back the decision when its options cannot be written", async () => {
    const before = state.db.hoa_polls!.length;
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (cmd: any) => {
        if (cmd.cmd === "createMany") throw new Error("options down");
        if (cmd.cmd === "create") return (state.db.hoa_polls!.push({ ...cmd.data, id: "half" }), { id: "half" });
        if (cmd.cmd === "delete") return void (state.db.hoa_polls = state.db.hoa_polls!.filter((p) => !cmd.ids.includes(p.id)));
      },
    }));
    await expect(make({})).rejects.toThrow("options down");
    expect(state.db.hoa_polls!.length).toBe(before);
    await stubDecisionGlobals(state);
  });
});

describe("PATCH /api/org/polls/:id", () => {
  const call = (id: string, body: Record<string, unknown>) => patch(ev({ params: { id }, body: { orgId: ORG, ...body } }));

  it("edits everything on a draft but its kind", async () => {
    const res = await call("draft", { title: "Repaint the fence?", description: "Summer", is_anonymous: true, results_visibility: "after_close", target_audience: "owners" });
    expect(res.updated.sort()).toEqual(["description", "is_anonymous", "results_visibility", "target_audience", "title"]);
    expect(state.db.hoa_polls!.find((p) => p.id === "draft")).toMatchObject({ title: "Repaint the fence?", is_anonymous: true, results_visibility: "after_close", target_audience: "owners" });
    await expect(call("draft", { kind: "ballot" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "kind" } });
  });

  it("an open decision takes its write-up and summary, and refuses the rest by name", async () => {
    await expect(call("poll", { body: "<p>More</p>", description: "Short" })).resolves.toMatchObject({ updated: ["description", "body"] });
    expect(state.db.hoa_polls!.find((p) => p.id === "poll")).toMatchObject({ body: "<p>More</p>", description: "Short" });
    const refused = call("poll", { title: "Changed", target_audience: "owners" });
    await expect(refused).rejects.toMatchObject({ statusCode: 409, data: { reason: "locked" } });
    await expect(call("poll", { title: "x" })).rejects.toThrow(/not title/);
    expect(state.db.hoa_polls!.find((p) => p.id === "poll")!.title).toBe("Repaint the fence?");
  });

  it("is 404 for another community's decision and 403 for a member", async () => {
    await expect(call("foreign", { title: "x" })).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.tenant;
    await expect(call("draft", { title: "x" })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("PUT /api/org/polls/:id/options", () => {
  const call = (id: string, options: unknown, orgId = ORG) => putOptions(ev({ params: { id }, body: { orgId, options } }));

  it("adds, edits, removes and reorders a draft's options, keeping kept rows and their files", async () => {
    // The draft has a (row draft-oa) and b (draft-ob); b has an image and an attachment.
    state.db.directus_files = [
      { id: "f-img", filesize: 100 },
      { id: "f-pdf", filesize: 300 },
      { id: "f-keep", filesize: 50 },
    ];
    state.db.hoa_poll_options_images = [
      { id: "j1", hoa_poll_options_id: "draft-ob", directus_files_id: "f-img", sort: 1 },
      { id: "j3", hoa_poll_options_id: "draft-oa", directus_files_id: "f-keep", sort: 1 },
    ];
    state.db.hoa_poll_options_attachments = [{ id: "j2", hoa_poll_options_id: "draft-ob", directus_files_id: "f-pdf", sort: 1 }];

    const res = await call("draft", [{ label: "Brand new" }, { key: "a", label: "Option A, renamed", tags: ["Cheaper"] }, { label: "Another" }]);
    expect(res.removed).toEqual(["b"]);
    expect(res.options.map((o: any) => [o.key, o.label])).toEqual([
      ["o1", "Brand new"],
      ["a", "Option A, renamed"],
      ["o2", "Another"],
    ]);
    const rows = optionRows("draft");
    expect(rows.map((r) => [r.id, r.key, r.sort])).toEqual([
      [decisionOptionId("draft", "o1"), "o1", 1],
      ["draft-oa", "a", 2],
      [decisionOptionId("draft", "o2"), "o2", 3],
    ]);
    expect(rows[1]).toMatchObject({ label: "Option A, renamed", tags: ["Cheaper"] });
    // b's junction rows went with it, its files were deleted and their bytes given back; a's image stays.
    expect(state.db.hoa_poll_options_images).toEqual([{ id: "j3", hoa_poll_options_id: "draft-oa", directus_files_id: "f-keep", sort: 1 }]);
    expect(state.db.hoa_poll_options_attachments).toEqual([]);
    expect(state.db.directus_files!.map((f) => f.id)).toEqual(["f-keep"]);
    // The mirror follows.
    expect(state.db.hoa_polls!.find((p) => p.id === "draft")!.options).toEqual([
      { id: "o1", label: "Brand new" },
      { id: "a", label: "Option A, renamed" },
      { id: "o2", label: "Another" },
    ]);
  });

  it("an unchanged list writes no option row", async () => {
    const before = JSON.stringify(optionRows("draft"));
    await call("draft", [{ key: "a", label: "Option A" }, { key: "b", label: "Option B" }]);
    expect(JSON.stringify(optionRows("draft"))).toBe(before);
  });

  it("is locked once the decision is open or closed, and writes nothing", async () => {
    for (const id of ["poll", "ballot", "closed"]) {
      await expect(call(id, [{ label: "X" }, { label: "Y" }])).rejects.toMatchObject({ statusCode: 409, data: { reason: "locked" } });
    }
    expect(optionRows("poll").map((o) => o.label)).toEqual(["Option A", "Option B"]);
  });

  it("refuses a bad list, another community's decision and anyone who does not run decisions", async () => {
    await expect(call("draft", [{ label: "Only one" }])).rejects.toMatchObject({ statusCode: 400, data: { reason: "options" } });
    await expect(call("foreign", [{ label: "X" }, { label: "Y" }])).rejects.toMatchObject({ statusCode: 404 });
    // Naming another community: no seat there, so 403 before anything is read as a decision.
    await expect(call("draft", [{ label: "X" }, { label: "Y" }], OTHER)).rejects.toMatchObject({ statusCode: 403 });
    for (const who of [WHO.ownerA, WHO.tenant, WHO.outsider]) {
      state.who = who;
      await expect(call("draft", [{ label: "X" }, { label: "Y" }])).rejects.toMatchObject({ statusCode: 403 });
    }
  });
});
