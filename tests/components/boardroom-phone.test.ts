/**
 * The live room (once the Board Room page, now `Meetings/Room.vue` inside a meeting, package 2.5) on a phone (docs/plan-ux-rollout.md W11.3): away from a desk a
 * board member joins the meeting that is live, follows its slides and decides
 * its steps, and reads the minutes. So below 768 px the page leads with the
 * live meetings, then the plan on the table, then the decision records as a
 * grouped list (each row the record's link), and the agenda (drafting) last.
 * The desk keeps its order and the minutes strip's cards. Same reads.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, resolveComponent } from "vue";

const phone = ref(true);
vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const { toast } = await import("vue-sonner");
const plan = ref<any>(null);
const minutesList = ref<any[]>([]);
const refresh = vi.fn();
const listLive = vi.fn(async () => {});
const approve = vi.fn();
const edit = vi.fn();
const planThis = vi.fn(async (): Promise<any> => ({ planId: "p1" }));

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useAiAccess", () => ({ can: () => true, ready: ref(true) }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true), isBoardMemberOfCurrentDomain: ref(false), canWorkArea: () => true }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
vi.stubGlobal("useDirectorLayer", () => ({
  plan, enabled: ref(true), planError: ref(null), planThis,
  actions: { busyId: ref(null), approve, reject: vi.fn(), undo: vi.fn(), edit },
}));
const session = ref<any>(null);
const join = vi.fn(async (id: string) => {
  session.value = { id, title: "March board meeting", entityType: "meeting", entityId: "m1", planId: null, status: "live", hostId: "u2", attendees: [] };
  return session.value;
});
const convene = vi.fn(async (p: any) => ({ id: "s1", ...p }));
vi.stubGlobal("useBoardroomSession", () => ({
  liveSessions: ref([{ id: "s9", title: "Budget night", attendees: [] }]), session, isLive: computed(() => session.value?.status === "live"),
  attendees: ref([]), lastActivity: ref(null), busy: ref(false), error: ref(null), remoteSteps: ref(null), listLive, join, convene,
  attachPlan: vi.fn(), present: vi.fn(), reportDecision: vi.fn(),
}));
const fetchMock = vi.fn(async (_url: string, _o?: any): Promise<any> => ({
  kind: "agenda",
  paper: { status: "draft", blocks: [{ id: "a", type: "item", text: "Call to order", children: [] }, { id: "b", type: "item", text: "Pool bids", children: [] }], posted_blocks: null },
  seed: [],
}));
vi.stubGlobal("$fetch", fetchMock);
// The meeting's board motions, read with its agenda: by default none.
const motionsFor = vi.fn(async (_id: string): Promise<any> => ({ motions: [], minutes: null }));
vi.stubGlobal("useBoardApprovals", () => ({ motionsFor }));
vi.stubGlobal("useBoardroomMinutes", () => ({ list: minutesList, loading: ref(false), saving: ref(false), error: ref(null), refresh, record: vi.fn() }));

const { default: MeetingsRoom } = await import("../../app/components/Meetings/Room.vue");
const { default: BoardroomMinutesList, minutesWhen } = await import("../../app/components/Boardroom/MinutesList.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const part = (name: string) => defineComponent({ inheritAttrs: false, setup: () => () => h("div", { "data-part": name }) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as", "empty", "emptyTitle"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, p.empty ? h("p", { class: "empty" }, p.emptyTitle) : slots.default?.()) });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });

function mountPage(props: Record<string, unknown> = {}) {
  return mount(MeetingsRoom, {
    props,
    attachTo: document.body,
    global: {
      components: {
        BoardroomHeader: part("header"), BoardroomAgenda: part("agenda"),
        BoardroomSlides: defineComponent({ inheritAttrs: false, props: ["points", "heading"], setup: (p) => () => h("div", { "data-part": "slides", "data-points": (p.points || []).join("|"), "data-heading": p.heading ?? "" }) }), BoardroomBriefing: part("briefing"), BoardroomSteps: part("steps"),
        MeetingsRoomMotion: defineComponent({ inheritAttrs: false, props: ["approvalId"], setup: (p) => () => h("div", { "data-part": "motion", "data-approval": p.approvalId }) }),
        BoardroomMinutesStrip: part("minutes-strip"), BoardroomMinutesList, AppGroupedList, AppGroupedRow, NuxtLink, Icon: pass("i"),
      },
    },
  });
}
const order = (w: any) => w.findAll("[data-part], [data-testid=boardroom-minutes-list]").map((e: any) => e.attributes("data-part") ?? "minutes-list");

beforeEach(() => {
  phone.value = true;
  session.value = null;
  plan.value = { planId: "p1", points: ["One"], intro: "Hi", money: null, cached: true, savedAt: null, steps: [{ id: "x" }] };
  minutesList.value = [
    { id: 7, title: null, topic: null, subject: "money", scopeType: "org", summary: null, authorName: "Pat", status: "shared", stats: { total: 3, done: 2 }, dateCreated: null },
  ];
});

describe("the Board Room on a phone", () => {
  it("leads with the live meetings and the plan, then the minutes, the agenda last", async () => {
    const w = mountPage();
    await flushPromises();
    expect(order(w)).toEqual(["header", "slides", "briefing", "steps", "minutes-list", "agenda"]);
    w.unmount();
  });

  it("the minutes are a grouped list: each row the record's link, a dot when shared", async () => {
    const w = mountPage();
    await flushPromises();
    const row = w.get("[data-testid=boardroom-minutes-list] a");
    expect(row.attributes("href")).toBe("/demo/admin/meetings/minutes/7");
    expect(row.text()).toContain("Money");
    expect(row.text()).toContain("Association-wide · 2 approved of 3 · Pat");
    expect(row.get(".status-dot").attributes("aria-label")).toBe("Shared with owners");
    expect(w.find("[data-part=minutes-strip]").exists()).toBe(false);
    w.unmount();
  });

  it("with nothing on the table, the minutes come before the agenda and the desk's empty card goes", async () => {
    plan.value = null;
    minutesList.value = [];
    const w = mountPage();
    await flushPromises();
    expect(order(w)).toEqual(["header", "minutes-list", "agenda"]);
    expect(w.text()).toContain("Nothing recorded yet");
    expect(w.text()).not.toContain("Nothing on the table yet");
    w.unmount();
  });

  it("minutesWhen reads as the strip does", () => {
    const now = Date.parse("2026-12-12T12:00:00Z");
    expect(minutesWhen("2026-12-12T11:55:00Z", now)).toBe("5m ago");
    expect(minutesWhen("2026-12-12T09:00:00Z", now)).toBe("3h ago");
    expect(minutesWhen(null, now)).toBe("");
  });
});

describe("the Board Room at the desk: unchanged", () => {
  beforeEach(() => {
    phone.value = false;
  });

  it("keeps its order and the minutes strip", async () => {
    const w = mountPage();
    await flushPromises();
    expect(order(w)).toEqual(["header", "agenda", "slides", "briefing", "steps", "minutes-strip"]);
    w.unmount();
  });

  it("with nothing on the table, shows the empty card between the agenda and the strip", async () => {
    plan.value = null;
    const w = mountPage();
    await flushPromises();
    expect(order(w)).toEqual(["header", "agenda", "minutes-strip"]);
    expect(w.text()).toContain("Nothing on the table yet");
    w.unmount();
  });
});

/** A step and the plan while something is on its way (docs/spec-saving-state.md). */
describe("the Board Room while it works", () => {
  const state = (w: any) => (w.vm as any).$.setupState;
  it("says why a decision was refused, and tells the room nothing", async () => {
    approve.mockRejectedValueOnce({ data: { message: "Someone already decided this." } });
    const w = mountPage();
    planThis.mockClear();
    await state(w).decide("x", "approve");
    expect(toast.error).toHaveBeenCalledWith("Someone already decided this.");
    expect(planThis).not.toHaveBeenCalled();
    w.unmount();
  });
  it("holds a step until the plan is reread, so one press is one approval", async () => {
    const w = mountPage();
    await flushPromises();
    approve.mockClear();
    let go!: () => void;
    planThis.mockImplementationOnce(() => new Promise((r) => (go = () => r({ planId: "p1" }))));
    const done = state(w).decide("x", "approve");
    await flushPromises();
    const steps = w.getComponent("[data-part=steps]") as any;
    expect(steps.vm.$attrs["is-busy"]("x")).toBe(true);
    void state(w).decide("x", "approve");
    go();
    await done;
    expect(approve).toHaveBeenCalledTimes(1);
    expect(steps.vm.$attrs["is-busy"]("x")).toBe(false);
    w.unmount();
  });
  it("answers false to a refused edit, so the card keeps its editor", async () => {
    edit.mockRejectedValueOnce(new Error("no"));
    const w = mountPage();
    expect(await state(w).editStep("x", {})).toBe(false);
    w.unmount();
  });
  it("keeps the plan on the table while another is drafted", async () => {
    const w = mountPage();
    let go!: () => void;
    planThis.mockImplementationOnce(() => new Promise((r) => (go = () => r({ planId: "p2" }))));
    const done = state(w).draft(true);
    await flushPromises();
    expect(order(w)).toContain("steps");
    go();
    await done;
    w.unmount();
  });
});

/** A room opened from a meeting (package 2.5): the meeting's agenda is the slides until a plan is on the table. */
describe("a meeting's room", () => {
  beforeEach(() => {
    (globalThis as any).useState("selectedOrgId", () => null).value = "org1";
    phone.value = false;
    plan.value = null;
    planThis.mockClear();
    join.mockClear();
    fetchMock.mockClear();
  });

  it("joins the room in the URL and shows the meeting's agenda as its slides, without drafting", async () => {
    const w = mountPage({ sessionId: "s1" });
    await flushPromises();
    expect(join).toHaveBeenCalledWith("s1");
    expect(fetchMock).toHaveBeenCalledWith("/api/org/meetings/m1/papers/agenda", { query: { orgId: "org1" } });
    const slides = w.get("[data-part=slides]");
    expect(slides.attributes("data-points")).toBe("Call to order|Pool bids");
    expect(slides.attributes("data-heading")).toBe("On the agenda");
    // Joining a room with no plan on the table never asks the assistant (it would bill).
    expect(planThis).not.toHaveBeenCalled();
    w.unmount();
  });

  it("presenting a motion's slide puts the motion on screen; one added after the agenda was posted follows it", async () => {
    fetchMock.mockResolvedValueOnce({
      kind: "agenda",
      paper: { status: "posted", posted_blocks: [{ id: "a", type: "item", text: "Call to order", children: [] }, { id: "m", type: "item", text: "Approve the lobby", approval: "ap1", children: [] }], blocks: [] },
      seed: [],
    });
    motionsFor.mockResolvedValueOnce({
      motions: [{ approval: { id: "ap1", motion: "Approve the lobby", method: "meeting_vote" } }, { approval: { id: "ap2", motion: "Approve the pool", method: "meeting_vote" } }],
      minutes: null,
    });
    const w = mountPage({ sessionId: "s1" });
    await flushPromises();
    expect(motionsFor).toHaveBeenCalledWith("m1");
    expect(w.get("[data-part=slides]").attributes("data-points")).toBe("Call to order|Approve the lobby|Approve the pool");
    expect(w.find("[data-part=motion]").exists()).toBe(false);
    session.value = { ...session.value, currentSlide: 1 };
    await flushPromises();
    expect(w.get("[data-part=motion]").attributes("data-approval")).toBe("ap1");
    session.value = { ...session.value, currentSlide: 2 };
    await flushPromises();
    expect(w.get("[data-part=motion]").attributes("data-approval")).toBe("ap2");
    session.value = { ...session.value, currentSlide: 0 };
    await flushPromises();
    expect(w.find("[data-part=motion]").exists()).toBe(false);
    w.unmount();
  });

  it("drafts with the assistant for THIS meeting, not a subject", async () => {
    const w = mountPage({ sessionId: "s1" });
    await flushPromises();
    await (w.vm as any).$.setupState.draft(false);
    expect(planThis).toHaveBeenCalledWith({ entityType: "meeting", entityId: "m1", topic: null, refresh: false });
    w.unmount();
  });

  it("offers the meeting's papers to whoever works meetings, so the minutes are written from the room", async () => {
    const w = mountPage({ sessionId: "s1" });
    await flushPromises();
    expect(w.get("[data-testid=meeting-room-write-minutes]").attributes("href")).toBe("/demo/admin/meetings/m1/minutes");
    w.unmount();
  });
});
