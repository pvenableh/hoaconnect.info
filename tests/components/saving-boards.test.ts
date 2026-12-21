/**
 * Projects, ideas, polls, spaces, teams and the unit's money while they save
 * (docs/spec-saving-state.md). A refused save here lost what was typed: a task's
 * title, a note in a dialog, unsaved edits beside a status change. Adding a
 * milestone twice made two, a list turned into a spinner after every save, an
 * order or a tick that was never written stayed on screen, and a failed team or
 * poll change said nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick, onMounted, reactive, ref } from "vue";
import { gate, openScreen, pass } from "../helpers/saving-page";

const { toast, events, tasksApi } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
  events: {} as Record<string, any>,
  tasksApi: {} as Record<string, any>,
}));
vi.mock("vue-sonner", () => ({ toast }));
vi.mock("#core/app/composables/useProjectEvents", async (real) => ({ ...(await real<object>()), useProjectEvents: () => events }));
vi.mock("#core/app/composables/useTasks", () => ({ useTasks: () => tasksApi }));
vi.mock("#core/app/composables/useProjects", () => ({ useProjects: () => ({ list: vi.fn(async () => []) }) }));

const fetchMock = vi.fn(async (..._a: any[]): Promise<any> => ({}));
vi.stubGlobal("useMemberNames", () => ({ nameOf: () => "" }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useNuxtApp", () => ({ $gsap: null }));
vi.stubGlobal("useRoute", () => ({ query: {}, params: {} }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg: vi.fn() }));
vi.stubGlobal("useDecisionsBase", () => ({ editor: () => "", page: () => "" }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "" }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn(), isOpen: ref(false) }));
vi.stubGlobal("useAppSlideOverStack", () => ({ stack: ref([]) }));
vi.stubGlobal("useTaskQuickDone", () => ({ view: (r: any) => r, statusOf: (r: any) => r.status, toggle: vi.fn(), held: ref(new Map()) }));
vi.stubGlobal("flipPayloadFrom", () => null);
const messageOf = (e: any, fallback: string) => ({ message: e?.data?.message ?? fallback, labels: [], reason: e?.data?.reason ?? null, status: e?.statusCode ?? null });
vi.stubGlobal("spaceErrorOf", messageOf);
vi.stubGlobal("connectionErrorOf", messageOf);

let typed = "";
let refused = "";
const prompt = vi.fn(async (o: any) => {
  try {
    await o.save?.(typed);
    return typed;
  } catch (e: any) {
    refused = e.message;
    return null;
  }
});
const confirm = vi.fn(async (_o: any) => true);
vi.stubGlobal("useConfirm", () => ({ confirm, prompt }));

const ideas = { setStatus: vi.fn(), hide: vi.fn(), supporters: vi.fn(async () => ({ supporters: [] })), reports: vi.fn(), dismissReport: vi.fn(), reorderCategories: vi.fn() };
vi.stubGlobal("useIdeas", () => ideas);
const polls = { createPoll: vi.fn(), closePoll: vi.fn(), reopenPoll: vi.fn(), vote: vi.fn(), withdraw: vi.fn() };
vi.stubGlobal("usePolls", () => polls);
const spaces = { get: vi.fn(), update: vi.fn(), updateType: vi.fn(), reorderTypes: vi.fn() };
vi.stubGlobal("useSpaces", () => spaces);
const connections = { create: vi.fn(), update: vi.fn() };
vi.stubGlobal("useConnections", () => connections);
const teams = {
  listAllTeams: vi.fn(async (): Promise<any> => [{ id: "t1", name: "Garden", domain: "none" }]),
  listAllMembers: vi.fn(async () => []),
  addTeam: vi.fn(),
  setTeamDomain: vi.fn(),
  deleteTeam: vi.fn(),
  addTeamMember: vi.fn(),
  removeTeamMember: vi.fn(),
  teamId: () => "",
  memberUserId: () => "",
};
vi.stubGlobal("useTeams", () => teams);

const load = async (p: string) => (await import(/* @vite-ignore */ `../../app/components/${p}.vue`)).default;
const refusal = (message: string, more: object = {}) => ({ data: { message, statusMessage: message }, message, ...more });
/** Runs a handler whose composable toasts and rethrows. */
const quietly = (p: unknown) => Promise.resolve(p).catch(() => {});

beforeEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  typed = refused = "";
  fetchMock.mockImplementation(async () => ({ open: [] }));
});

describe("the project timeline", () => {
  const phase = { id: "e1", title: "Roof", type: "phase", status: "active", event_date: "2026-12-10", end_date: "2026-12-15", duration_days: 5 };
  beforeEach(() => {
    Object.assign(events, {
      list: vi.fn(async () => [phase]),
      create: vi.fn(async () => ({})),
      update: vi.fn(),
      remove: vi.fn(),
      previewEndDate: () => null,
      previewShifts: () => [{ id: "e1", oldStart: "2026-12-10", newStart: "2026-12-12", oldEnd: "2026-12-15", newEnd: "2026-12-17" }],
      applyReschedule: vi.fn(),
      requestApproval: vi.fn(async () => ({ link: "https://x/approve" })),
      decideApproval: vi.fn(),
      spawnProject: vi.fn(),
    });
  });
  const open = async () => openScreen(await load("projects/ProjectTimeline"), { projectId: "p1", canWrite: true });
  const later = { id: "e2", title: "Paint", oldStart: "2026-12-16", newStart: "2026-12-18", oldEnd: "2026-12-16", newEnd: "2026-12-18" };

  it("leaves a moved step where it was dropped while it saves, and puts it back if refused", async () => {
    const { state } = await open();
    const g = gate(undefined);
    events.applyReschedule.mockImplementation(() => g.wait);
    const saving = state.commitPlan("e1", { start: "2026-12-12", duration: 5 });
    await flushPromises();
    expect(state.events[0].event_date).toBe("2026-12-12");
    g.fail(new Error("no"));
    await saving;
    expect(state.events[0].event_date).toBe("2026-12-10");
  });

  it("asks before it moves the steps after this one, and moves nothing when told no", async () => {
    const [own] = events.previewShifts();
    events.previewShifts = () => [own, later];
    const { state } = await open();
    confirm.mockResolvedValueOnce(false);
    await state.commitPlan("e1", { start: "2026-12-12", duration: 5 });
    expect(confirm.mock.calls[0]![0].body).toContain("Paint to Dec 18");
    expect(events.applyReschedule).not.toHaveBeenCalled();
    await state.commitPlan("e1", { start: "2026-12-12", duration: 5 });
    expect(events.applyReschedule).toHaveBeenCalledTimes(1);
  });

  it("works from what the sheet just saved when its date change follows", async () => {
    const seen = vi.fn(() => []);
    events.previewShifts = seen;
    const { state } = await open();
    events.list.mockImplementationOnce(async () => [{ ...phase, title: "New roof", depends_on: "e0" }]);
    state.onSheetChanged();
    await state.onSheetReschedule("e1", { start: "2026-12-12", duration: 5 });
    expect((seen.mock.calls as any)[0][0][0]).toMatchObject({ title: "New roof", depends_on: "e0" });
  });

  it("keeps the steps on screen when a reread fails", async () => {
    const { state } = await open();
    events.list.mockRejectedValueOnce(new Error("offline"));
    await state.load();
    expect(state.events).toHaveLength(1);
    expect(state.failed).toBe(false);
  });
});

describe("a project's tasks", () => {
  const task = { id: "k1", title: "Order paint", status: "new" };
  beforeEach(() => {
    Object.assign(tasksApi, { list: vi.fn(async () => [{ ...task }]), create: vi.fn(), update: vi.fn(), buildTree: (r: any[]) => r.map((t) => ({ ...t, children: [] })) });
  });
  const open = async () => openScreen(await load("projects/TaskList"), { project: "p1" });

  it("keeps the title when the add is refused", async () => {
    const { state } = await open();
    tasksApi.create.mockRejectedValue(new Error("no"));
    state.newTitle = "Book crane";
    await quietly(state.addTask());
    expect(state.newTitle).toBe("Book crane");
    state.beginSubtask("k1");
    state.subTitle = "Call them";
    await quietly(state.addSubtask("k1"));
    expect([state.addingFor, state.subTitle]).toEqual(["k1", "Call them"]);
  });

  it("takes the tick back when it is refused, and keeps the list through a reread", async () => {
    const { w, state } = await open();
    tasksApi.update.mockRejectedValueOnce(new Error("no"));
    await quietly(state.onToggle(state.tree[0]));
    expect(state.tree[0].status).toBe("new");

    const g = gate([task]);
    tasksApi.list.mockImplementationOnce(() => g.wait);
    void state.load();
    await nextTick();
    expect(w.find(".spinner-ios").exists()).toBe(false);
    g.go();
  });
});

describe("ideas", () => {
  const detail = { idea: { id: "i1", title: "Bikes", status: "submitted", supportCount: 0, isHidden: false }, can: { nextStatuses: ["declined"], hide: true } };

  it("keeps the note of a status change, and the reason of a hide, when refused", async () => {
    const { state } = await openScreen(await load("ideas/IdeaBoard"), { detail });
    typed = "No room";
    ideas.setStatus.mockRejectedValue(refusal("Someone moved it"));
    await state.move("declined");
    expect(refused).toBe("Someone moved it");
    ideas.hide.mockRejectedValue(refusal("Already hidden"));
    await state.hide();
    expect(refused).toBe("Already hidden");
  });

  it("keeps the reports on screen through the reread after one is dismissed", async () => {
    const report = { id: "r1", status: "open", canDismiss: true, reasonLabel: "Spam", createdAt: "2026-12-01T00:00:00Z", reporter: null, idea: { id: "i1", title: "Bikes", isHidden: false } };
    ideas.reports.mockResolvedValueOnce({ reports: [report] });
    const { w, state } = await openScreen(await load("ideas/IdeaReportsSection"));
    const g = gate({ reports: [] });
    ideas.reports.mockImplementationOnce(() => g.wait);
    ideas.dismissReport.mockResolvedValue({});
    void state.onDismiss(report);
    await flushPromises();
    expect(ideas.reports).toHaveBeenCalledTimes(2);
    expect(w.find(".spinner-ios").exists()).toBe(false);
    g.go();
  });

  it("goes back to the saved order when a new one is refused", async () => {
    const categories = [
      { id: "a", label: "Garden", sort: 1, archived: false },
      { id: "b", label: "Pool", sort: 2, archived: false },
    ];
    const { state } = await openScreen(await load("ideas/IdeaCategoriesSheet"), { open: true, categories });
    ideas.reorderCategories.mockRejectedValue(refusal("no"));
    await state.reorder([...categories].reverse());
    expect(state.list.map((c: any) => c.id)).toEqual(["a", "b"]);
  });
});

describe("polls", () => {
  it("says so when a poll can't be published or closed", async () => {
    const form = await openScreen(await load("polls/PollForm"), { organizationId: "o1" });
    polls.createPoll.mockRejectedValue(refusal("Two options at least"));
    form.state.title = "Paint?";
    form.state.options.forEach((o: any, i: number) => (o.label = `Option ${i}`));
    await nextTick();
    await form.state.submit();
    expect(toast.error).toHaveBeenCalledWith("Two options at least");

    const poll = { id: "p1", question: "Paint?", status: "open", kind: "poll", options: [], results: null, myOptionIds: [] };
    const card = await openScreen(await load("polls/PollCard"), { poll, canManage: true });
    polls.closePoll.mockRejectedValue(refusal("Not yours to close"));
    const s = card.state;
    await quietly((s.onCloseOrReopen ?? s.onClose)());
    expect(card.state.error).toBe("Not yours to close");
  });
});

describe("spaces", () => {
  const space = { kind: "full", id: "s1", label: "P-1", status: "available", type: { id: "t1", label: "Parking" }, map: null, unit: null, notes: "", member_note: "", placement: { kind: "none" } };

  it("keeps unsaved edits when the status changes", async () => {
    spaces.get.mockImplementation(async () => ({ space: { ...space }, history: [], vehicles: [] }));
    const { state } = await openScreen(await load("spaces/SpaceSheet"), { open: true, spaceId: "s1", types: [], maps: [] });
    state.form.notes = "EV charger";
    spaces.update.mockResolvedValue({});
    await state.setStatus("out_of_service");
    expect(spaces.get).toHaveBeenCalledTimes(2);
    expect(state.form.notes).toBe("EV charger");
  });

  it("goes back to the saved order of types when refused, and shows a picked icon while it saves", async () => {
    const types = {
      types: [
        { id: "a", label: "Parking", icon: "car", sort: 1, archived: false },
        { id: "b", label: "Locker", icon: "box", sort: 2, archived: false },
      ],
      icons: ["car", "box"],
      canEdit: true,
    };
    const { state } = await openScreen(await load("spaces/SpaceTypesEditor"), { types });
    spaces.reorderTypes.mockRejectedValue(refusal("no"));
    await state.reorder([...types.types].reverse());
    expect(state.list.map((t: any) => t.id)).toEqual(["a", "b"]);

    spaces.updateType.mockResolvedValue({});
    await state.setIcon(state.list[0], "box");
    expect(state.list[0].icon).toBe("box");
  });
});

describe("teams", () => {
  it("says so when a team can't be made, relabelled or deleted", async () => {
    const { state } = await openScreen(await load("teams/TeamManager"));
    teams.addTeam.mockRejectedValue(refusal("Name taken"));
    state.newName = "Garden";
    await quietly(state.createTeam());
    teams.setTeamDomain.mockRejectedValue(refusal("No such label"));
    await quietly(state.onSetDomain(state.teams[0], "none"));
    teams.deleteTeam.mockRejectedValue(refusal("Still in use"));
    await quietly(state.onDeleteTeam(state.teams[0]));
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(["Name taken", "No such label", "Still in use"]);
    expect(state.newName).toBe("Garden");
  });

  it("keeps the teams on screen through a reread", async () => {
    const { w, state } = await openScreen(await load("teams/TeamManager"));
    const g = gate([]);
    teams.listAllTeams.mockImplementationOnce(() => g.wait);
    void state.load();
    await nextTick();
    expect(w.find(".spinner-ios").exists()).toBe(false);
    expect(w.text()).toContain("Garden");
    g.go();
  });
});

describe("money on a home", () => {
  it("keeps the reason when the ask is refused, and the list through the reread", async () => {
    const owner = { memberId: "m1", name: "Ann", current: true, ownerUntil: null, owedCents: 100, charges: [] };
    const status = ref("success");
    vi.stubGlobal("useAsyncData", () => ({ data: ref({ open: [owner], totalCents: 100, heldCreditCents: 0, unit: { label: "3B" } }), status, error: ref(null), refresh: vi.fn() }));
    const { w, state } = await openScreen(await load("units/HomeMoney"), { orgId: "o1", unitId: "u1", canEnter: true }, { AppGroupedList: pass("ul") });
    fetchMock.mockRejectedValue(refusal("Already asked"));
    typed = "Sold in May";
    await state.askMove("c1", "Dues", owner);
    expect(refused).toBe("Already asked");
    status.value = "pending";
    await nextTick();
    expect(w.find("[data-testid=unit-money-row]").exists()).toBe(true);
  });
});

describe("lists sent in bulk", () => {
  it.each([
    ["Members/ImportSheet", { organizationId: "o1", units: [], members: [], pendingEmails: [] }, (s: any) => ((s.text = "Ann Lee,ann@example.com"), s.send)],
    ["units/BulkAddSheet", { organizationId: "o1", existing: [] }, (s: any) => s.create],
  ] as const)("%s is sent once, though it is closed and opened again while it goes", async (path, props, fill) => {
    const Sheet = await load(path);
    const shown = reactive<Record<string, unknown>>({ open: true, ...props });
    const { state } = await openScreen(Sheet, shown);
    const go = fill(state);
    await nextTick();
    const g = gate({ created: 1, results: [] });
    fetchMock.mockImplementation(() => g.wait);
    void go();
    await nextTick();
    shown.open = false;
    await nextTick();
    shown.open = true;
    await nextTick();
    void go();
    await nextTick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    g.go();
  });
});

describe("a connection's credentials", () => {
  const providers = [{ provider: "acme", label: "Acme", categories: ["access"], credentialFields: [{ key: "token", label: "Token" }] }];
  it("are kept when the request never reached the server, and cleared once it answered", async () => {
    const { state } = await openScreen(await load("connections/ConnectionSheet"), { open: true, category: "access", providers, replacing: { id: "x1", provider: "acme", label: "Gate" } });
    state.values.token = "test-token";
    connections.update.mockRejectedValueOnce(new Error("offline"));
    await state.save();
    expect(state.values.token).toBe("test-token");
    connections.update.mockRejectedValueOnce(refusal("Wrong token", { statusCode: 400 }));
    await state.save();
    expect(state.values.token ?? "").toBe("");
  });
});
