/**
 * The paper wizard's one write (core/server/utils/project-from-paper.ts)
 * against the in-memory Directus. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (c: string, f: readonly string[]) => (state.notReady === c ? [] : [...f]) };
});
vi.mock("#core/server/utils/private-uploads", () => ({
  storeRecordUpload: async () => {
    (state.db.directus_files ??= []).push({ id: "file-new", description: "record-vendor", filesize: 4 });
    return { id: "file-new", filename: "q.pdf", type: "application/pdf" };
  },
}));

const P = { roof: uuid(8201), phase: uuid(8202), theirs: uuid(8203), social: uuid(8204) };
const V = { lift: uuid(8001), never: uuid(8002), theirs: uuid(8003) };
const TEAM = { grounds: uuid(31), social: uuid(32), theirs: uuid(33) };
const LEAD: Who = { userId: uuid(8), memberId: uuid(18) };
const HELPER: Who = { userId: uuid(9), memberId: uuid(19), helps: ["projects"] };

const db = (): Db => ({
  ...seed(),
  hoa_members: seed().hoa_members!.map((m) => (m.user === PERSONAS.admin.userId ? { ...m, role: "r-admin" } : m)),
  hoa_vendors: [
    { id: V.lift, organization: ORG, company: "Lift Co", status: "active" },
    { id: V.never, organization: ORG, company: "Bid Co", status: "reference" },
    { id: V.theirs, organization: OTHER, company: "Theirs", status: "active" },
  ],
  hoa_teams: [
    { id: TEAM.grounds, organization: ORG },
    { id: TEAM.social, organization: ORG },
    { id: TEAM.theirs, organization: OTHER },
  ],
  hoa_team_members: [{ id: "tm1", organization: ORG, team: TEAM.grounds, user: LEAD.userId, role: "lead" }],
  hoa_projects: [
    { id: P.roof, organization: ORG, title: "Roof", team: TEAM.grounds, parent_project: null, budget_amount: 500 },
    { id: P.phase, organization: ORG, title: "Phase", parent_project: P.roof },
    { id: P.social, organization: ORG, title: "Party", team: TEAM.social },
    { id: P.theirs, organization: OTHER, title: "Theirs" },
  ],
  hoa_projects_vendors: [], hoa_project_events: [], vendor_records: [], vendor_contacts: [], vendor_record_payments: [],
  payment_names: [], hoa_member_restrictions: [], hoa_area_grants: [],
});

const state: { who: Who; db: Db; fail?: { failCreate?: string }; notReady: string } = { who: PERSONAS.admin, db: db(), notReady: "" };
let api: typeof import("#core/server/utils/project-from-paper");
let vendors: typeof import("#core/server/utils/vendor-history");
const usage = vi.fn(async (..._a: any[]) => undefined);

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: "r-admin" } }));
  await stubMoney(state);
  const links = await import("#core/server/utils/task-links");
  vi.stubGlobal("requireInOrg", links.requireInOrg);
  vi.stubGlobal("requireOrgMembers", links.requireOrgMembers);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("requireMembership", async () => {
    if (!state.who.memberId) throw Object.assign(new Error("no"), { statusCode: 403 });
  });
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { userId: state.who.userId };
  });
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", usage);
  api = await import("#core/server/utils/project-from-paper");
  vendors = await import("#core/server/utils/vendor-history");
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  state.fail = undefined;
  state.notReady = "";
  usage.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

let presses = 0;
const plan = (over: Record<string, any> = {}) => ({
  wizardId: `wizard-test-${++presses}`,
  vendor: { name: "Crest Roofing", contact: "Dee", email: "dee@crest.test" },
  record: { kind: "contract", title: "New roof", amount: 12000, amountPer: "once", datedOn: "2027-01-02", startsOn: "2027-03-01", endsOn: "2027-04-01" },
  project: { mode: "new", title: "New roof", budget: 12000, memberVisible: true, startDate: "2027-03-01", dueDate: "2027-04-01" },
  steps: [
    { kind: "start", title: "Work starts", date: "2027-03-01", remind: true },
    { kind: "payment", title: "Deposit", date: null, amount: 3000, remind: true },
    { kind: "finish", title: "Work ends", date: "2027-04-01", remind: false, remindTo: PERSONAS.admin.userId },
  ],
  ...over,
});
const press = (over: Record<string, any> = {}, file?: any) => api.createProjectFromPaper(ev(), ORG, plan(over), file);
const PDF = { name: "file", filename: "q.pdf", data: Buffer.from("%PDF") };
const counts = () => ({
  vendors: state.db.hoa_vendors!.length,
  records: state.db.vendor_records!.length,
  projects: state.db.hoa_projects!.length,
  links: state.db.hoa_projects_vendors!.length,
  steps: state.db.hoa_project_events!.length,
  files: state.db.directus_files!.length,
});

describe("a new project", () => {
  it("makes the vendor, the paper, the project, the link and the dated steps, authored as the caller", async () => {
    const r = await press({}, PDF);
    expect(r).toMatchObject({ already: false, made: { vendors: 1, papers: 1, projects: 1, steps: 3 } });
    const vendor = state.db.hoa_vendors!.at(-1)!;
    const record = state.db.vendor_records![0]!;
    const project = state.db.hoa_projects!.find((p) => p.id === r.projectId)!;
    // A contract went ahead, so a new vendor is one the community works with.
    expect(vendor).toMatchObject({ company: "Crest Roofing", name: "Dee", status: "active", show_to_members: false, user_created: PERSONAS.admin.userId });
    expect(record).toMatchObject({ vendor: vendor.id, project: r.projectId, outcome: "accepted", file: "file-new", amount: 12000, user_created: PERSONAS.admin.userId });
    expect(record.import_key).toMatch(/^wizard:wizard-test-/);
    expect(project).toMatchObject({ organization: ORG, status: "active", budget_amount: 12000, member_visible: true, team: null, user_created: PERSONAS.admin.userId });
    expect(state.db.hoa_projects_vendors).toMatchObject([{ hoa_projects_id: r.projectId, hoa_vendors_id: vendor.id }]);
    expect(state.db.hoa_project_events).toMatchObject([
      { kind_hint: "start", type: "other", is_milestone: false, remind: true, remind_to: null, event_date: "2027-03-01", record: record.id, project: r.projectId, sort: 1 },
      { kind_hint: "payment", type: "payment", cost_amount: 3000, remind: false, event_date: null },
      { kind_hint: "finish", type: "milestone", is_milestone: true, remind: false, remind_to: PERSONAS.admin.userId },
    ]);
    expect(state.db.hoa_project_events!.every((e) => e.user_created === PERSONAS.admin.userId)).toBe(true);
  });

  it("makes a Planning project for a proposal, and leaves a new vendor never hired", async () => {
    const r = await press({ record: { kind: "proposal", title: "Cameras" } });
    expect(state.db.hoa_projects!.find((p) => p.id === r.projectId)!.status).toBe("planning");
    expect(state.db.vendor_records![0]).toMatchObject({ outcome: "open" });
    expect(state.db.hoa_vendors!.at(-1)!.status).toBe("reference");
  });

  it("leaves the news of it waiting, for the day residents are shown it", async () => {
    const r = await press({ record: { kind: "proposal", title: "Cameras" }, project: { mode: "new", title: "Cameras" } });
    expect(state.db.hoa_projects!.find((p) => p.id === r.projectId)!.update_asked).toEqual({ seen: [], dates: {} });
  });

  it("uses the vendor the name already is, and no second copy", async () => {
    const r = await press({ vendor: { name: "bid co." } });
    expect(r.made.vendors).toBe(0);
    expect(state.db.hoa_vendors).toHaveLength(3);
    expect(state.db.vendor_records![0]!.vendor).toBe(V.never);
    expect(state.db.hoa_vendors![1]!.status).toBe("active");
  });
});

describe("a project that exists", () => {
  it("takes a phase, on the project's link checks", async () => {
    const r = await press({ vendor: { id: V.lift }, project: { mode: "phase", parentId: P.roof, title: "Flashing" } });
    expect(state.db.hoa_projects!.find((p) => p.id === r.projectId)).toMatchObject({ parent_project: P.roof, title: "Flashing" });
    await expect(press({ project: { mode: "phase", parentId: P.phase, title: "Deeper" } })).rejects.toMatchObject({ statusCode: 409 });
  });

  it("takes the paper only, and keeps its budget without a tick", async () => {
    const r = await press({ vendor: { id: V.lift }, project: { mode: "paper", projectId: P.roof, budget: 9999 } });
    expect(r).toMatchObject({ projectId: P.roof, made: { vendors: 0, papers: 1, projects: 0, steps: 3 } });
    expect(state.db.hoa_projects).toHaveLength(4);
    expect(state.db.hoa_projects![0]!.budget_amount).toBe(500);
    expect(state.db.vendor_records![0]!.project).toBe(P.roof);
    // The link is not made twice.
    await press({ vendor: { id: V.lift }, project: { mode: "paper", projectId: P.roof, updateBudget: true, budget: 9999 } });
    expect(state.db.hoa_projects_vendors).toHaveLength(1);
    expect(state.db.hoa_projects![0]!.budget_amount).toBe(9999);
  });
});

describe("pressing twice", () => {
  it("changes nothing the second time", async () => {
    const sent = plan();
    const first = await api.createProjectFromPaper(ev(), ORG, sent, undefined);
    const after = counts();
    expect(await api.createProjectFromPaper(ev(), ORG, sent, undefined)).toEqual({ projectId: first.projectId, already: true, made: { vendors: 0, papers: 0, projects: 0, steps: 0 } });
    expect(counts()).toEqual(after);
  });

  it("makes one project when both presses are at once", async () => {
    const sent = plan();
    const [a, b] = await Promise.all([api.createProjectFromPaper(ev(), ORG, sent, undefined), api.createProjectFromPaper(ev(), ORG, sent, undefined)]);
    expect(a.projectId).toBe(b.projectId);
    expect(state.db.vendor_records).toHaveLength(1);
    expect(state.db.hoa_projects).toHaveLength(5);
  });

  it("says so when the first left the paper with no project", async () => {
    const sent = plan();
    state.db.vendor_records!.push({ id: "x", organization: ORG, import_key: `wizard:${sent.wizardId}`, project: null });
    await expect(api.createProjectFromPaper(ev(), ORG, sent, undefined)).rejects.toMatchObject({ statusCode: 409 });
    expect(state.db.hoa_projects).toHaveLength(4);
  });
});

describe("a failure halfway", () => {
  it.each(["vendor_records", "hoa_projects", "hoa_projects_vendors", "hoa_project_events"])("leaves nothing behind when %s fails", async (collection) => {
    const before = counts();
    state.fail = { failCreate: collection };
    await expect(press({}, PDF)).rejects.toMatchObject({ statusCode: 500, message: "Something went wrong and the project was not created. Nothing was saved." });
    expect(counts()).toEqual(before);
    expect(usage.mock.calls.reduce((sum, c) => sum + c[1], 0)).toBe(0);
  });

  it("puts a never-hired vendor and an old project back as they were", async () => {
    state.fail = { failCreate: "hoa_project_events" };
    await expect(press({ vendor: { id: V.never }, project: { mode: "paper", projectId: P.roof, updateBudget: true, budget: 1 } })).rejects.toMatchObject({ statusCode: 500 });
    expect(state.db.hoa_vendors![1]!.status).toBe("reference");
    expect(state.db.hoa_projects![0]!.budget_amount).toBe(500);
    expect(state.db.hoa_projects_vendors).toEqual([]);
  });

  it("keeps a refusal's own words", async () => {
    await expect(press({ record: { kind: "contract", title: "X", startsOn: "2027-05-01", endsOn: "2027-01-01" } })).rejects.toMatchObject({ statusCode: 400, message: "It ends before it starts. Nothing was saved." });
    expect(state.db.hoa_vendors).toHaveLength(3);
  });
});

describe("what is refused before anything is written", () => {
  it.each([
    ["another community's vendor", { vendor: { id: V.theirs } }],
    ["another community's project", { project: { mode: "paper", projectId: P.theirs } }],
    ["another community's parent", { project: { mode: "phase", parentId: P.theirs, title: "X" } }],
    ["another community's team", { project: { mode: "new", title: "X", team: TEAM.theirs } }],
    ["a stranger to remind", { steps: [{ kind: "start", title: "Go", date: "2027-03-01", remindTo: uuid(9) }] }],
    ["a stranger in charge", { project: { mode: "new", title: "X", assignedTo: [uuid(9)] } }],
  ])("refuses %s", async (_name, over) => {
    const before = counts();
    await expect(press(over)).rejects.toMatchObject({ statusCode: 404 });
    expect(counts()).toEqual(before);
  });

  it("tells only people who can open the date", async () => {
    const told = (kind: string, who: Who, project: object = plan().project) =>
      press({ project, steps: [{ kind, title: "Date", date: "2027-03-01", remind: true, remindTo: who.userId }] });
    const hidden = { ...plan().project, memberVisible: false };
    const before = counts();
    await expect(told("payment", PERSONAS.owner)).rejects.toMatchObject({ statusCode: 400, data: { reason: "cannot_open" } });
    await expect(told("start", PERSONAS.owner, hidden)).rejects.toMatchObject({ statusCode: 400 });
    // Roof is hidden, and the seat did not make it.
    await expect(told("start", PERSONAS.board, { mode: "paper", projectId: P.roof })).rejects.toMatchObject({ statusCode: 400 });
    expect(counts()).toEqual(before);
    await told("start", PERSONAS.owner);
    await told("payment", PERSONAS.board);
    state.who = PERSONAS.board;
    await told("payment", PERSONAS.board, hidden);
    expect(state.db.hoa_project_events!.map((e) => e.remind_to)).toEqual([PERSONAS.owner.userId, PERSONAS.board.userId, PERSONAS.board.userId]);
  });

  it("refuses a plan with no name, and waits for the new fields", async () => {
    await expect(press({ record: { kind: "contract", title: " " } })).rejects.toMatchObject({ statusCode: 400 });
    state.notReady = "hoa_project_events";
    await expect(press()).rejects.toMatchObject({ statusCode: 409 });
    expect(state.db.vendor_records).toEqual([]);
  });
});

describe("who may", () => {
  it.each([
    ["an admin", PERSONAS.admin],
    ["a board seat", PERSONAS.board],
    ["a manager with the grant", { userId: uuid(6), memberId: uuid(16), grants: { projects: true } } as Who],
    ["a helper holding projects", HELPER],
    ["a lead in their own team", LEAD],
  ])("lets %s", async (_name, who) => {
    state.who = who;
    const r = await press({ project: { mode: "paper", projectId: P.roof } });
    expect(r.made.papers).toBe(1);
    expect(state.db.vendor_records![0]!.user_created).toBe(who.userId);
  });

  it.each([
    ["a plain member", PERSONAS.owner],
    ["a helper of another area", { userId: uuid(9), memberId: uuid(19), helps: ["meetings"] } as Who],
    ["a manager without the grant", { userId: uuid(6), memberId: uuid(16), grants: { directory: true } } as Who],
  ])("refuses %s", async (_name, who) => {
    state.who = who;
    const before = counts();
    for (const project of [{ mode: "new", title: "X" }, { mode: "paper", projectId: P.roof }, { mode: "paper", projectId: P.theirs }]) {
      await expect(press({ project })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(counts()).toEqual(before);
  });

  it("keeps a lead to their own team", async () => {
    state.who = LEAD;
    await expect(press({ project: { mode: "paper", projectId: P.social } })).rejects.toMatchObject({ statusCode: 403 });
    await expect(press({ project: { mode: "phase", parentId: P.social, title: "X" } })).rejects.toMatchObject({ statusCode: 403 });
    await expect(press({ project: { mode: "new", title: "X", team: TEAM.social } })).rejects.toMatchObject({ statusCode: 403 });
    const mine = await press({ project: { mode: "new", title: "Mine" } });
    const phase = await press({ project: { mode: "phase", parentId: P.roof, title: "Part" } });
    for (const r of [mine, phase]) expect(state.db.hoa_projects!.find((p) => p.id === r.projectId)!.team).toBe(TEAM.grounds);
  });

  it("gives a helper who used the wizard nothing more on the vendor's page", async () => {
    state.who = HELPER;
    await press({ vendor: { id: V.lift } });
    await expect(vendors.vendorProfile(ev(), ORG, V.lift)).rejects.toMatchObject({ statusCode: 403 });
    await expect(vendors.saveRecord(ev(), ORG, V.lift, { kind: "contract", title: "X" }, undefined)).rejects.toMatchObject({ statusCode: 403 });
  });
});

it("reads the route's form", async () => {
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  const route = (await import("#core/server/api/org/projects/from-paper.post")).default as any;
  const part = (name: string, value: string) => ({ name, data: Buffer.from(value) });
  const call = (parts: unknown[]) => route({ ...ev(), __parts: parts });
  expect(await call([part("orgId", ORG), part("plan", JSON.stringify(plan())), PDF])).toMatchObject({ already: false, made: { projects: 1 } });
  expect(state.db.vendor_records![0]!.file).toBe("file-new");
  await expect(call([part("orgId", ORG), part("plan", "{")])).rejects.toMatchObject({ statusCode: 400 });
});
