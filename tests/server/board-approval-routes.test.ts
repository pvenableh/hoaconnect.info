/**
 * The hand-off routes (docs/spec-decision-track.md, slice 1): send a closed
 * decision to the board, sign off, start the project; the idea follows.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, RELATIONS, WHO, ev, ideasDb, stubIdeaGlobals, type IdeaState } from "./__fixtures__/ideas-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/ideas-db")).sdkMock());

Object.assign(RELATIONS, {
  hoa_board_approvals: { organization: "hoa_organizations", decision: "hoa_polls", idea: "hoa_ideas", meeting: "hoa_meetings", project: "hoa_projects", decided_by: "directus_users" },
  hoa_poll_options_images: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
  hoa_poll_options_attachments: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
  hoa_poll_options: { poll: "hoa_polls" },
});

type Handler = (e: any) => Promise<any>;
const state: IdeaState = { who: WHO.board, db: ideasDb(), storage: {}, requests: [] };
let read: Handler, send: Handler, decide: Handler, draft: Handler, start: Handler, move: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("requireInOrg", async () => {});
  vi.stubGlobal("requireOrgMembers", async () => {});
  read = (await import("#core/server/api/org/board-approvals/index.get")).default as Handler;
  send = (await import("#core/server/api/org/board-approvals/index.post")).default as Handler;
  decide = (await import("#core/server/api/org/board-approvals/[id]/decide.post")).default as Handler;
  draft = (await import("#core/server/api/org/board-approvals/[id]/project.get")).default as Handler;
  start = (await import("#core/server/api/org/board-approvals/[id]/project.post")).default as Handler;
  move = (await import("#core/server/api/org/ideas/[id]/status.post")).default as Handler;
});

const table = (name: string) => (state.db[name] ??= []);

beforeEach(() => {
  state.db = ideasDb();
  state.who = WHO.board;
  state.ledger = [];
  state.notices = [];
  state.failLedger = false;
  table("hoa_polls").push({ id: "dec-closed", organization: ORG, kind: "poll", status: "closed", title: "Lobby", description: "Refresh it.", allow_multiple: false });
  table("hoa_poll_options").push(
    { id: "o-a", poll: "dec-closed", organization: ORG, key: "a", sort: 1, label: "Light", cost: "100.00" },
    { id: "o-b", poll: "dec-closed", organization: ORG, key: "b", sort: 2, label: "Dark", summary: "Dark wood.", cost: "18400.00" }
  );
  table("hoa_poll_votes").push({ id: "v1", poll: "dec-closed", organization: ORG, option_id: "b", user: "uB" });
  table("hoa_ideas").find((i) => i.id === "i-named")!.decision = "dec-closed";
});

const sent = () => send(ev({ body: { orgId: ORG, decisionId: "dec-closed" } }));
const sign = (id: string, status: string, note?: string) => decide(ev({ params: { id }, body: { orgId: ORG, status, note } }));
const begin = (id: string, body: Record<string, unknown> = {}) => start(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const idea = () => table("hoa_ideas").find((i) => i.id === "i-named")!;

describe("the panel", () => {
  it("states the outcome and the motion; members and other communities see nothing", async () => {
    const res = await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }));
    expect(res).toMatchObject({ approval: null, decision: { closed: true, outcome: "chosen", chosenKey: "b" }, can: { decide: true, startProject: false } });
    expect(res.decision.options[1].motion).toBe("Approve Option 2, Dark, at $18,400, as chosen in the vote");
    state.who = WHO.tenant;
    await expect(read(ev({ query: { orgId: ORG, decision: "dec-closed" } }))).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.board;
    await expect(read(ev({ query: { orgId: ORG, decision: "nope" } }))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("sending and signing off", () => {
  it("makes one approval per decision, carrying the option and the idea", async () => {
    const first = await sent();
    expect(first).toMatchObject({ created: true, approval: { status: "pending", optionLabel: "Dark", optionCost: 18400, idea: { id: "i-named" } } });
    expect((await sent()).created).toBe(false);
    expect(table("hoa_board_approvals")).toHaveLength(1);
  });

  it("is for a board seat or an admin", async () => {
    for (const who of [WHO.manager, WHO.projects, WHO.tenant]) {
      state.who = who;
      await expect(sent()).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("passing writes the ledger row and approves the idea; it cannot be decided twice", async () => {
    const { approval } = await sent();
    const res = await sign(approval!.id, "passed");
    expect(res).toMatchObject({ recorded: true, ideaMoved: "approved", approval: { status: "passed" } });
    expect(idea().status).toBe("approved");
    expect(state.ledger!.map((e) => e.event_type)).toEqual(["board_approval_passed", "idea_approved"]);
    expect(state.ledger![0].visibility).toBe("owners");
    await expect(sign(approval!.id, "failed", "no")).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_decided" } });
  });

  it("not approved needs a note and declines the idea with it", async () => {
    const { approval } = await sent();
    await expect(sign(approval!.id, "failed")).rejects.toMatchObject({ statusCode: 400, data: { reason: "note_required" } });
    await sign(approval!.id, "failed", "No funds");
    expect(idea()).toMatchObject({ status: "declined", status_note: "No funds" });
  });

  it("tabling leaves the idea, and the approval can still be decided", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "tabled", "Waiting on quotes");
    expect(idea().status).toBe("submitted");
    expect((await sign(approval!.id, "passed")).approval!.status).toBe("passed");
  });
});

describe("starting the project", () => {
  it("needs a passed approval and project access, then links everything once", async () => {
    const { approval } = await sent();
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 403, data: { reason: "project_write" } });
    state.who = WHO.admin;
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_approved" } });
    await sign(approval!.id, "passed");

    const shown = await draft(ev({ params: { id: approval!.id }, query: { orgId: ORG } }));
    expect(shown.draft).toMatchObject({ title: "Lobby", budget_amount: 18400 });

    const res = await begin(approval!.id, { budget_amount: 20000 });
    const project = table("hoa_projects").find((p) => p.id === res.projectId)!;
    expect(project).toMatchObject({ title: "Lobby", budget_amount: 20000, status: "planning", member_visible: true, decision: "dec-closed", board_approval: approval!.id });
    expect(table("hoa_board_approvals")[0].project).toBe(res.projectId);
    expect(idea().project).toBe(res.projectId);
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked" } });
  });
});

describe("the idea page's Approve", () => {
  it("leaves a passed sign-off", async () => {
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-anon" }, body: { orgId: ORG, status: "approved" } }));
    expect(table("hoa_board_approvals")).toMatchObject([{ idea: "i-anon", status: "passed", method: "sign_off", decided_by: "uAd", motion: "Approve the idea: Quiet hours" }]);
  });
});
