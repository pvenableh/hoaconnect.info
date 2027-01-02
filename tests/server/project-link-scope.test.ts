/**
 * The project, phase and task-order routes check the CALLER against the org
 * correctly, and then used to write relation ids straight out of the request
 * body. Every one of those ids is expanded on the way back out —
 * `GET /api/org/projects/:id` reads the parent project's and phase's titles,
 * the team, the vendors and each assignee's name and email — so an id that
 * belongs to another community was a read of that community's rows, and put
 * this community's row inside the other one's children / subtasks lists.
 *
 * task-links.ts already closed this for tasks. These pin that the same check
 * (`requireInOrg`, `requireOrgMembers`, a 404 either way) now runs on:
 *
 *   · POST  /api/org/projects                 team, parent_project, parent_event, assigned_to
 *   · PATCH /api/org/projects/:id             the same, plus vendors
 *   · POST  /api/org/projects/:id/events      depends_on, assigned_to
 *   · PATCH /api/org/project-events/:id       depends_on, assigned_to
 *   · POST  /api/org/requests/:id/promote     team
 *   · POST  /api/org/tasks/reorder            parent_task
 *
 * and that it runs BEFORE any write — a refused call records no create/update.
 * The Directus SDK is mocked down to description objects over a tiny two-org
 * table set, and the real task-links helpers are installed as the auto-imports
 * the routes call, so it is the real check being exercised.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, payload: any) => ({ op: "create", collection, payload }),
  createItems: (collection: string, payload: any) => ({ op: "createMany", collection, payload }),
  updateItem: (collection: string, id: string, payload: any) => ({ op: "update", collection, id, payload }),
}));

const live = vi.hoisted(() => ({ on: false }));
vi.mock("#core/server/utils/directus-graphql", async (orig) => ({ ...(await orig<object>()), liveFieldsOf: (_c: string, f: string[]) => (live.on ? [...f] : []) }));

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

type Op = { op: string; collection: string; id?: string; payload?: any; query?: any };
type Handler = (event: any) => Promise<any>;

const ORG = "org-a";
const OTHER = "org-b";

/** Two communities' worth of rows. Anything `-b` belongs to the other one. */
const DB: Record<string, any[]> = {
  hoa_teams: [
    { id: "team-a", organization: ORG },
    { id: "team-b", organization: OTHER },
  ],
  hoa_projects: [
    { id: "proj-a", organization: ORG, team: "team-a" },
    { id: "proj-a2", organization: ORG, team: null },
    { id: "proj-b", organization: OTHER, team: "team-b" },
    { id: "whole", organization: ORG, team: "team-a" },
    { id: "phase", organization: ORG, team: "team-a", parent_project: "whole" },
  ],
  hoa_project_events: [
    { id: "ev-a", organization: ORG, event_date: null, duration_days: null, project: { id: "proj-a", team: "team-a" } },
    { id: "ev-a2", organization: ORG, event_date: null, duration_days: null, project: { id: "proj-a", team: "team-a" } },
    { id: "ev-b", organization: OTHER, event_date: null, duration_days: null, project: { id: "proj-b", team: "team-b" } },
  ],
  hoa_vendors: [
    { id: "ven-a", organization: ORG },
    { id: "ven-b", organization: OTHER },
  ],
  hoa_tasks: [
    { id: "task-a", organization: ORG, project: { team: "team-a" } },
    { id: "task-a2", organization: ORG, project: { team: "team-a" } },
    { id: "task-b", organization: OTHER, project: { team: "team-b" } },
  ],
  hoa_members: [
    { user: "user-a", organization: ORG },
    { user: "user-b", organization: OTHER },
  ],
  hoa_requests: [
    { id: "req-a", organization: ORG, title: "Fix the gate", description: null, project: null, assigned_to: null },
  ],
};

/** Just enough of Directus's filter language for the reads these routes make. */
function matches(row: any, filter: Record<string, any> | undefined): boolean {
  return Object.entries(filter ?? {}).every(([field, cond]) => {
    const raw = row[field];
    const v = raw && typeof raw === "object" ? raw.id : raw;
    if ("_eq" in cond) return v === cond._eq;
    if ("_in" in cond) return cond._in.includes(v);
    return false;
  });
}

let ops: Op[];
const writes = () => ops.filter((o) => o.op !== "read");
const readsOf = (collection: string) => ops.filter((o) => o.op === "read" && o.collection === collection);

const ACCESS = { userId: "user-a", canWriteAll: true, elevated: true, leadTeamIds: [], teamIds: [] };

beforeEach(() => {
  ops = [];
  live.on = false;
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("getRouterParam", (e: any, key: string) => e.params?.[key]);
  vi.stubGlobal("getProjectAccess", async () => ACCESS);
  vi.stubGlobal("requireProjectsWrite", async () => ACCESS);
  vi.stubGlobal("requireAdminOrManagerGrant", async () => ({ userId: "user-a" }));
  vi.stubGlobal("getUserSession", async () => ({ user: { id: "user-a" } }));
  // promote asks requireAreaWork("projects") since docs/spec-delegation.md.
  vi.stubGlobal("requireAreaWork", async () => ({ via: "admin" }));
  vi.stubGlobal("getProjectMeta", async (id: string) => {
    const p = DB.hoa_projects!.find((r) => r.id === id);
    if (!p) throw Object.assign(new Error("Project not found"), { statusCode: 404 });
    return { id: p.id, organization: p.organization, team: p.team, member_visible: true };
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (d: Op) => {
      ops.push(d);
      if (d.op === "read") return (DB[d.collection] ?? []).filter((r) => matches(r, d.query?.filter));
      if (d.op === "create") return { id: `new-${d.collection}`, ...d.payload };
      return { id: d.id, ...d.payload };
    },
  }));
});

// The real checks, installed as the auto-imports the routes call.
const links = await import("#core/server/utils/task-links");
vi.stubGlobal("requireInOrg", links.requireInOrg);
vi.stubGlobal("requireOrgMembers", links.requireOrgMembers);

const load = async (path: string) => (await import(path)).default as Handler;
const createProject = await load("#core/server/api/org/projects/index.post");
const patchProject = await load("#core/server/api/org/projects/[id].patch");
const createEvent = await load("#core/server/api/org/projects/[id]/events.post");
const patchEvent = await load("#core/server/api/org/project-events/[id].patch");
const promote = await load("#core/server/api/org/requests/[id]/promote.post");
const reorder = await load("#core/server/api/org/tasks/reorder.post");
const reschedule = await load("#core/server/api/org/project-events/reschedule.post");

/** Refused with the task-links 404, and nothing written. */
async function expectRefused(run: Promise<unknown>) {
  await expect(run).rejects.toMatchObject({ statusCode: 404 });
  expect(writes()).toEqual([]);
}

describe("POST /api/org/projects", () => {
  const call = (extra: Record<string, unknown>) =>
    createProject({ body: { orgId: ORG, title: "Repave", ...extra } });

  it.each([
    ["team", { team: "team-b" }],
    ["parent_project", { parent_project: "proj-b" }],
    ["parent_event", { parent_event: "ev-b" }],
    ["assigned_to", { assigned_to: ["user-a", "user-b"] }],
  ])("refuses another community's %s before creating anything", async (_f, extra) => {
    await expectRefused(call(extra));
  });

  it("refuses an object in place of an id (Directus would read it as a nested write)", async () => {
    await expectRefused(call({ parent_project: { id: "proj-b", title: "renamed" } }));
  });

  it("creates with this community's own links", async () => {
    await call({ team: "team-a", parent_project: "proj-a", parent_event: "ev-a", assigned_to: ["user-a"] });
    const [w] = writes();
    expect(w).toMatchObject({ op: "create", collection: "hoa_projects" });
    expect(w!.payload).toMatchObject({
      organization: ORG,
      team: "team-a",
      parent_project: "proj-a",
      parent_event: "ev-a",
      assigned_to: [{ directus_users_id: "user-a" }],
    });
  });

  it("refuses a phase of a phase, and a lead's phase in a project their team does not run", async () => {
    await expect(call({ parent_project: "phase" })).rejects.toMatchObject({ statusCode: 409 });
    vi.stubGlobal("getProjectAccess", async () => ({ ...ACCESS, canWriteAll: false, leadTeamIds: ["team-a"] }));
    await expect(call({ team: "team-a", parent_project: "proj-a2" })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toEqual([]);
  });

  it("creates with no links and reads nothing to check them, authored as the caller", async () => {
    await call({});
    // The create, then the author: Directus stamps the token's user on create (create-as.ts).
    expect(writes()).toHaveLength(2);
    expect(writes()[1]).toMatchObject({ op: "update", collection: "hoa_projects", id: "new-hoa_projects", payload: { user_created: "user-a" } });
    expect(ops.filter((o) => o.op === "read")).toEqual([]);
  });
});

describe("PATCH /api/org/projects/:id", () => {
  const call = (extra: Record<string, unknown>) =>
    patchProject({ params: { id: "proj-a" }, body: { orgId: ORG, ...extra } });

  it.each([
    ["team", { team: "team-b" }],
    ["parent_project", { parent_project: "proj-b" }],
    ["parent_event", { parent_event: "ev-b" }],
    ["assigned_to", { assigned_to: ["user-b"] }],
    ["vendors", { vendors: [{ vendor: "ven-a" }, { vendor: "ven-b", role: "paving" }] }],
    ["vendors (hoa_vendors_id spelling)", { vendors: [{ hoa_vendors_id: "ven-b" }] }],
  ])("refuses another community's %s before updating anything", async (_f, extra) => {
    await expectRefused(call(extra));
  });

  it("updates with this community's own links", async () => {
    await call({
      team: "team-a",
      parent_project: "proj-a2",
      parent_event: "ev-a",
      assigned_to: ["user-a"],
      vendors: [{ vendor: "ven-a", role: "paving" }],
    });
    const [w] = writes();
    expect(w).toMatchObject({ op: "update", collection: "hoa_projects", id: "proj-a" });
    expect(w!.payload).toMatchObject({
      team: "team-a",
      parent_project: "proj-a2",
      parent_event: "ev-a",
      assigned_to: [{ directus_users_id: "user-a" }],
      vendors: [{ hoa_vendors_id: "ven-a", role: "paving" }],
    });
  });

  // Two levels, never a loop (docs/plan-nested-projects.md §3).
  it.each([
    ["itself", "proj-a", "proj-a", 400],
    ["a project that is a phase already", "proj-a", "phase", 409],
    ["another, while it has phases of its own", "whole", "proj-a", 409],
  ])("refuses to make a project a phase of %s", async (_f, id, parent, statusCode) => {
    await expect(patchProject({ params: { id }, body: { orgId: ORG, parent_project: parent } })).rejects.toMatchObject({ statusCode });
    expect(writes()).toEqual([]);
  });

  it("lets a team lead move a phase only into a project their team runs", async () => {
    const lead = { ...ACCESS, canWriteAll: false, leadTeamIds: ["team-a"] };
    vi.stubGlobal("requireProjectsWrite", async () => lead);
    await expect(call({ parent_project: "proj-a2" })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toEqual([]);
    await call({ parent_project: "whole" });
    expect(writes()[0]!.payload).toEqual({ parent_project: "whole" });
  });

  it("still clears every link with null / empty, without checking anything", async () => {
    await call({ team: null, parent_project: null, parent_event: null, assigned_to: [], vendors: [] });
    expect(writes()[0]!.payload).toEqual({
      team: null,
      parent_project: null,
      parent_event: null,
      assigned_to: [],
      vendors: [],
    });
    for (const c of ["hoa_teams", "hoa_projects", "hoa_project_events", "hoa_vendors", "hoa_members"]) {
      expect(readsOf(c)).toEqual([]);
    }
  });
});

describe("POST /api/org/projects/:id/events", () => {
  const call = (extra: Record<string, unknown>) =>
    createEvent({ params: { id: "proj-a" }, body: { orgId: ORG, title: "Pour", ...extra } });

  it.each([
    ["depends_on", { depends_on: "ev-b" }],
    ["assigned_to", { assigned_to: "user-b" }],
  ])("refuses another community's %s before creating anything", async (_f, extra) => {
    await expectRefused(call(extra));
  });

  it("creates with this community's own links", async () => {
    await call({ depends_on: "ev-a", assigned_to: "user-a" });
    const [w] = writes();
    expect(w).toMatchObject({ op: "create", collection: "hoa_project_events" });
    expect(w!.payload).toMatchObject({ project: "proj-a", organization: ORG, depends_on: "ev-a", assigned_to: "user-a" });
    expect(w!.payload).not.toHaveProperty("user_created");
    expect(writes()[1]).toMatchObject({ op: "update", collection: "hoa_project_events", payload: { user_created: "user-a" } });
  });
});

describe("PATCH /api/org/project-events/:id", () => {
  const call = (extra: Record<string, unknown>) =>
    patchEvent({ params: { id: "ev-a" }, body: { orgId: ORG, ...extra } });

  it.each([
    ["depends_on", { depends_on: "ev-b" }],
    ["assigned_to", { assigned_to: "user-b" }],
  ])("refuses another community's %s before updating anything", async (_f, extra) => {
    await expectRefused(call(extra));
  });

  it("updates with this community's own links", async () => {
    await call({ depends_on: "ev-a2", assigned_to: "user-a" });
    expect(writes()).toEqual([
      expect.objectContaining({ op: "update", collection: "hoa_project_events", id: "ev-a", payload: { depends_on: "ev-a2", assigned_to: "user-a" } }),
    ]);
  });

  it("still clears both links with null", async () => {
    await call({ depends_on: null, assigned_to: null });
    expect(writes()[0]!.payload).toEqual({ depends_on: null, assigned_to: null });
    expect(readsOf("hoa_members")).toEqual([]);
  });
});

describe("a step's reminder", () => {
  const create = (extra: object) => createEvent({ params: { id: "proj-a" }, body: { orgId: ORG, title: "Pour", ...extra } });
  const change = (extra: object) => patchEvent({ params: { id: "ev-a" }, body: { orgId: ORG, ...extra } });
  const dated = { event_date: "2027-03-01", duration_days: 1 };

  it("is saved with who is told, on a new step and on one that exists", async () => {
    live.on = true;
    await create({ ...dated, remind: true, remind_to: "user-a" });
    await change({ ...dated, remind: true, remind_to: null });
    expect(writes().map((w) => w.payload).filter((p) => "remind" in p)).toEqual([expect.objectContaining({ remind: true, remind_to: "user-a" }), expect.objectContaining({ remind: true, remind_to: null })]);
  });
  it("tells no one from another community", async () => {
    live.on = true;
    await expectRefused(create({ ...dated, remind: true, remind_to: "user-b" }));
    await expectRefused(change({ remind_to: "user-b" }));
  });
  it("is off on a step with no date, and goes off when the date is taken away", async () => {
    live.on = true;
    await create({ remind: true });
    await change({ remind: true });
    await change({ event_date: null, duration_days: null });
    await reschedule({ body: { orgId: ORG, projectId: "proj-a", changes: [{ id: "ev-a", event_date: null }] } });
    expect(writes().filter((w) => !("user_created" in w.payload)).map((w) => w.payload.remind)).toEqual([false, false, false, false]);
  });
  it("is left alone by a write that does not name it, and by a moved date", async () => {
    live.on = true;
    await change({ title: "Pour it" });
    await reschedule({ body: { orgId: ORG, projectId: "proj-a", changes: [{ id: "ev-a", ...dated }] } });
    for (const w of writes()) expect(w.payload).not.toHaveProperty("remind");
  });
  it("writes nothing of it until the fields are live", async () => {
    await create({ ...dated, remind: true, remind_to: "user-a" });
    await change({ ...dated, remind: true, remind_to: "user-b" });
    for (const w of writes()) expect(Object.keys(w.payload)).not.toEqual(expect.arrayContaining(["remind"]));
  });
});

describe("moving the day work starts", () => {
  const row = DB.hoa_project_events![0]!;
  const was = { ...row };
  const set = (kind: string | null, date: string | null, start: string | null) =>
    Object.assign(row, { kind_hint: kind, event_date: date, project: { ...was.project, start_date: start } });
  beforeEach(() => void (live.on = true));
  afterEach(() => void Object.assign(row, was, { kind_hint: undefined }));
  const ways: [string, (to: string | null) => Promise<any>][] = [
    ["a drag or the sheet", (to) => reschedule({ body: { orgId: ORG, projectId: "proj-a", changes: [{ id: "ev-a", event_date: to, duration_days: 1 }] } })],
    ["the step's own write", (to) => patchEvent({ params: { id: "ev-a" }, body: { orgId: ORG, event_date: to } })],
  ];
  const projectWrites = () => writes().filter((w) => w.collection === "hoa_projects").map((w) => [w.id, w.payload]);

  it.each(ways)("moves the project's start with it, by %s", async (_n, move) => {
    set("start", "2027-03-03", "2027-03-03");
    await move("2027-03-20");
    expect(projectWrites()).toEqual([["proj-a", { start_date: "2027-03-20" }]]);
  });
  it.each(ways)("leaves the project's start alone when it is not this step's, by %s", async (_n, move) => {
    for (const [kind, date, start, to] of [
      ["start", "2027-03-03", "2027-02-01", "2027-03-20"], // set apart, or a second contract's start
      ["start", "2027-03-03", null, "2027-03-20"],
      ["start", "2027-03-03", "2027-03-03", "2027-03-03"], // not moved
      ["start", "2027-03-03", "2027-03-03", null], // date taken away
      ["milestone", "2027-03-03", "2027-03-03", "2027-03-20"],
      [null, "2027-03-03", "2027-03-03", "2027-03-20"],
    ] as const) {
      set(kind, date, start);
      await move(to);
    }
    expect(projectWrites()).toEqual([]);
  });
});

describe("POST /api/org/requests/:id/promote", () => {
  const call = (extra: Record<string, unknown>) =>
    promote({ params: { id: "req-a" }, body: { orgId: ORG, ...extra } });

  it("refuses another community's team before creating the project or touching the request", async () => {
    await expectRefused(call({ team: "team-b" }));
  });

  it("puts the project's title in the thread as text, never markup", async () => {
    await call({ title: "<img src=x onerror=x()> Roof" });
    const note = writes().find((w) => w.collection === "hoa_comments")!;
    const { body } = [note.payload].flat()[0] as { body: string };
    expect(body).toContain("&lt;img src=x onerror=x()&gt; Roof</strong>");
    expect(body).not.toContain("<img");
  });

  it("promotes with this community's own team", async () => {
    const res = await call({ team: "team-a" });
    expect(res.ok).toBe(true);
    expect(writes()[0]).toMatchObject({ op: "create", collection: "hoa_projects", payload: { team: "team-a", organization: ORG } });
  });
});

describe("POST /api/org/tasks/reorder", () => {
  const call = (items: Record<string, unknown>[]) => reorder({ body: { orgId: ORG, items } });

  it("refuses another community's parent_task before moving any task", async () => {
    // The first item is harmless on its own — the refusal must still come
    // before it is written, so a bad id in a batch moves nothing.
    await expectRefused(
      call([
        { id: "task-a2", sort: 1 },
        { id: "task-a", sort: 2, parent_task: "task-b" },
      ])
    );
  });

  it("moves under a parent from this community, and still clears with null", async () => {
    const res = await call([
      { id: "task-a2", sort: 1, parent_task: "task-a" },
      { id: "task-a", sort: 2, parent_task: null },
    ]);
    expect(res).toEqual({ ok: true, updated: 2 });
    expect(writes().map((w) => [w.id, w.payload.parent_task])).toEqual([
      ["task-a2", "task-a"],
      ["task-a", null],
    ]);
  });
});
