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
let read: Handler, send: Handler, decide: Handler, draft: Handler, start: Handler, move: Handler, ideaProject: Handler;

beforeAll(async () => {
  stubIdeaGlobals(state);
  vi.stubGlobal("requireInOrg", async () => {});
  vi.stubGlobal("requireOrgMembers", async () => {});
  vi.stubGlobal("getProjectAccess", async () => {
    const w = state.who as any;
    const write = !!(w.admin || w.projects);
    return { userId: w.userId, elevated: write, canWriteAll: write, leadTeamIds: [], teamIds: [] };
  });
  read = (await import("#core/server/api/org/board-approvals/index.get")).default as Handler;
  send = (await import("#core/server/api/org/board-approvals/index.post")).default as Handler;
  decide = (await import("#core/server/api/org/board-approvals/[id]/decide.post")).default as Handler;
  draft = (await import("#core/server/api/org/board-approvals/[id]/project.get")).default as Handler;
  start = (await import("#core/server/api/org/board-approvals/[id]/project.post")).default as Handler;
  move = (await import("#core/server/api/org/ideas/[id]/status.post")).default as Handler;
  ideaProject = (await import("#core/server/api/org/ideas/[id]/project.post")).default as Handler;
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
    expect(res.decision.options[1].motion).toBe("Approve Option 2, Dark, at $18,400, as chosen by the members");
    state.who = WHO.tenant;
    await expect(read(ev({ query: { orgId: ORG, decision: "dec-closed" } }))).rejects.toMatchObject({ statusCode: 403 });
    state.who = WHO.board;
    await expect(read(ev({ query: { orgId: ORG, decision: "nope" } }))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("a projects helper", () => {
  it("reads the passed approval and may start the project, but not send or decide", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.projects;
    const res = await read(ev({ query: { orgId: ORG, decision: "dec-closed" } }));
    expect(res).toMatchObject({ approval: { status: "passed" }, can: { decide: false, startProject: true, projectWrite: true } });
    await expect(sent()).rejects.toMatchObject({ statusCode: 403 });
    await expect(sign(approval!.id, "failed", "No")).rejects.toMatchObject({ statusCode: 403 });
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

describe("another community's ids", () => {
  it("are a 404 for deciding, the draft and starting", async () => {
    const { approval } = await sent();
    table("hoa_board_approvals")[0].organization = "org-other";
    state.who = WHO.admin;
    await expect(sign(approval!.id, "passed")).rejects.toMatchObject({ statusCode: 404 });
    await expect(draft(ev({ params: { id: approval!.id }, query: { orgId: ORG } }))).rejects.toMatchObject({ statusCode: 404 });
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("two at once", () => {
  it("two board members answering together leave one answer and one ledger row", async () => {
    const { approval } = await sent();
    const results = await Promise.allSettled([sign(approval!.id, "passed"), sign(approval!.id, "failed", "No funds")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
    expect(state.ledger!.filter((e) => e.event_type.startsWith("board_approval_"))).toHaveLength(1);
  });

  it("an answer read before another server's landed is refused, not written over it", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "tabled", "Waiting on quotes");
    // Another server answers just after this request read the tabled row.
    const real = (globalThis as any).getRoleContextWith;
    vi.stubGlobal("getRoleContextWith", async (...args: any[]) => {
      const out = await real(...args);
      Object.assign(table("hoa_board_approvals")[0], { status: "failed", note: "No funds", decided_at: "2099-01-01T00:00:00.000Z" });
      return out;
    });
    try {
      await expect(sign(approval!.id, "passed")).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_decided" } });
    } finally {
      vi.stubGlobal("getRoleContextWith", real);
    }
    expect(table("hoa_board_approvals")[0]).toMatchObject({ status: "failed", note: "No funds" });
    expect(idea().status).toBe("submitted");
  });

  it("starting the project twice makes one project", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.admin;
    const results = await Promise.allSettled([begin(approval!.id), begin(approval!.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(table("hoa_projects").filter((p) => p.board_approval === approval!.id)).toHaveLength(1);
    // And once more after the first is done: the reread inside the lock refuses it.
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked" } });
  });

  it("a project started from the idea page at the same moment is taken back", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.admin;
    // The decision page read the approval with no project; the idea page's project lands before it claims.
    const real = (globalThis as any).getRoleContextWith;
    vi.stubGlobal("getRoleContextWith", async (...args: any[]) => {
      const out = await real(...args);
      table("hoa_projects").push({ id: "p-idea", organization: ORG, title: "From the idea" });
      Object.assign(table("hoa_board_approvals")[0], { project: "p-idea" });
      return out;
    });
    const before = table("hoa_projects").length;
    try {
      await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked" } });
    } finally {
      vi.stubGlobal("getRoleContextWith", real);
    }
    expect(table("hoa_projects")).toHaveLength(before + 1);
    expect(table("hoa_board_approvals")[0].project).toBe("p-idea");
  });
});

describe("the idea page's project", () => {
  it("started there, it is the approval's too, and the decision page offers no second", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.admin;
    const res = await ideaProject(ev({ params: { id: "i-named" }, body: { orgId: ORG } }));
    expect(table("hoa_board_approvals")[0].project).toBe(res.projectId);
    await expect(begin(approval!.id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "already_linked" } });
  });

  it("started there after the board approved an option, it takes the option the way the decision page does", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.admin;
    const res = await ideaProject(ev({ params: { id: "i-named" }, body: { orgId: ORG } }));
    expect(res).toMatchObject({ ideaId: "i-named", created: true, files: { copied: 0, failed: [] } });
    const project = table("hoa_projects").find((p) => p.id === res.projectId)!;
    expect(project).toMatchObject({ title: "Lobby", budget_amount: 18400, status: "planning", member_visible: true, decision: "dec-closed", board_approval: approval!.id });
    expect(table("hoa_board_approvals")[0].project).toBe(res.projectId);
    expect(idea().project).toBe(res.projectId);
  });

  it("with no passed board approval it starts the idea's own draft, as before", async () => {
    state.who = WHO.admin;
    const approved = table("hoa_ideas").find((i) => i.id === "i-approved")!;
    approved.project = null;
    const res = await ideaProject(ev({ params: { id: "i-approved" }, body: { orgId: ORG } }));
    const project = table("hoa_projects").find((p) => p.id === res.projectId)!;
    expect(project).toMatchObject({ status: "planning", member_visible: true });
    expect(project.board_approval ?? null).toBeNull();
    expect(table("hoa_board_approvals")).toHaveLength(0);
  });

  it("finds the approval through the decision when it never got the idea", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    table("hoa_board_approvals")[0].idea = null;
    state.who = WHO.admin;
    const res = await ideaProject(ev({ params: { id: "i-named" }, body: { orgId: ORG } }));
    expect(table("hoa_projects").find((p) => p.id === res.projectId)).toMatchObject({ budget_amount: 18400, board_approval: approval!.id });
    expect(table("hoa_board_approvals")[0]).toMatchObject({ idea: "i-named", project: res.projectId });
  });

  it("linked there, it is the approval's too", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "passed");
    state.who = WHO.admin;
    table("hoa_projects").push({ id: "p-old", organization: ORG, title: "Lobby works", status: "active" });
    await ideaProject(ev({ params: { id: "i-named" }, body: { orgId: ORG, projectId: "p-old" } }));
    expect(table("hoa_board_approvals")[0].project).toBe("p-old");
  });
});

describe("what is reported", () => {
  it("a failed ledger write of the idea's row is not hidden", async () => {
    const { approval } = await sent();
    // The approval's own row writes; the idea's idea_approved row fails.
    const real = (globalThis as any).writeAuditEntry;
    let n = 0;
    vi.stubGlobal("writeAuditEntry", async (entry: any) => {
      if (++n === 2) throw new Error("ledger down");
      return real(entry);
    });
    try {
      const res = await sign(approval!.id, "passed");
      expect(res).toMatchObject({ recorded: false, ideaMoved: "approved" });
    } finally {
      vi.stubGlobal("writeAuditEntry", real);
    }
  });

  it("an idea that cannot follow is named", async () => {
    const { approval } = await sent();
    idea().status = "done";
    const res = await sign(approval!.id, "failed", "No funds");
    expect(res.ideaMoved).toBeNull();
    expect(res.ideaError).toMatch(/idea page/);
    expect(idea().status).toBe("done");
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

  it("writes the same ledger row the board panel does, and says so when it cannot", async () => {
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-anon" }, body: { orgId: ORG, status: "approved" } }));
    const rows = (state.ledger ?? []).filter((e) => e.event_type === "board_approval_passed");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_user: "uAd", payload: { status: "passed", method: "sign_off", motion: "Approve the idea: Quiet hours", idea_id: "i-anon" } });

    const real = (globalThis as any).writeAuditEntry;
    let n = 0;
    vi.stubGlobal("writeAuditEntry", async (entry: any) => {
      if (++n === 2) throw new Error("ledger down");
      return real(entry);
    });
    try {
      table("hoa_ideas").find((i) => i.id === "i-approved")!.status = "under_review";
      const res = await move(ev({ params: { id: "i-approved" }, body: { orgId: ORG, status: "approved" } }));
      expect(res).toMatchObject({ recorded: false, recordError: "ledger down" });
      expect(table("hoa_board_approvals").find((a) => a.idea === "i-approved")).toMatchObject({ status: "passed" });
    } finally {
      vi.stubGlobal("writeAuditEntry", real);
    }
  });

  it("on an idea whose vote chose an option, approves that option, and the project takes it", async () => {
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "approved" } }));
    const approval = table("hoa_board_approvals").find((a) => a.idea === "i-named")!;
    expect(approval).toMatchObject({ decision: "dec-closed", status: "passed", option_id: "b", option_label: "Dark" });
    expect(approval.motion).toMatch(/^Approve Option 2, Dark, at \$18,400/);
    const res = await ideaProject(ev({ params: { id: "i-named" }, body: { orgId: ORG } }));
    expect(table("hoa_projects").find((p) => p.id === res.projectId)).toMatchObject({ budget_amount: 18400, board_approval: approval.id });
  });

  it("completing the approval waiting for the board writes its ledger row once", async () => {
    const { approval } = await sent();
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "approved" } }));
    expect(table("hoa_board_approvals").find((a) => a.id === approval!.id)).toMatchObject({ status: "passed", decided_by: "uAd" });
    expect((state.ledger ?? []).filter((e) => e.event_type === "board_approval_passed")).toHaveLength(1);
  });

  it("finds an approval made before the idea was linked, and sets its idea", async () => {
    const { approval } = await sent();
    table("hoa_board_approvals")[0].idea = null;
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "approved" } }));
    const rows = table("hoa_board_approvals");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: approval!.id, idea: "i-named", status: "passed" });
  });

  it("by a feedback helper approves the idea and leaves no board record", async () => {
    const { approval } = await sent();
    state.who = WHO.manager;
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "approved" } }));
    expect(idea().status).toBe("approved");
    expect(table("hoa_board_approvals").find((a) => a.id === approval!.id)).toMatchObject({ status: "pending" });
    expect(table("hoa_board_approvals")[0].decided_by ?? null).toBeNull();
  });

  it("does not turn the board's Not approved into a pass", async () => {
    const { approval } = await sent();
    await sign(approval!.id, "failed", "No funds");
    state.who = WHO.admin;
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "under_review" } }));
    await move(ev({ params: { id: "i-named" }, body: { orgId: ORG, status: "approved" } }));
    expect(idea().status).toBe("approved");
    expect(table("hoa_board_approvals").find((a) => a.id === approval!.id)).toMatchObject({ status: "failed", note: "No funds" });
  });
});
