/**
 * Deciding what the assistant proposed, and running a meeting
 * (docs/spec-saving-state.md). An edit closed before its answer, so a failed
 * one lost the text; a failed approve, reject or undo said nothing; every
 * decision turned the whole queue into a spinner; End could be pressed twice.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { onMounted, reactive, ref, toRef, useId } from "vue";
import { gate, openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const card = { id: "a1", action_type: "send_email", status: "pending", title: "Email", payload: { subject: "Old" }, preview: {} } as any;
const rows = ref<any[]>([]);
const loading = ref(false);
const actions = {
  actions: rows, loading, busyId: ref(null), isBusy: () => false, pendingCount: ref(1), pending: rows,
  refreshPendingCount: vi.fn(), fetchActions: vi.fn(async () => {}), approve: vi.fn(async (): Promise<any> => {}), reject: vi.fn(), edit: vi.fn(), undo: vi.fn(),
};
const decideMany = vi.fn(async (): Promise<any> => ({}));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("toRef", toRef);
vi.stubGlobal("useId", useId);
vi.stubGlobal("onBeforeUnmount", () => {});
const $fetch = vi.fn(async (_u: string, _o?: any): Promise<any> => ({ actions: [], nudge: null }));
vi.stubGlobal("$fetch", $fetch);

vi.stubGlobal("useRouter", () => ({ push: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useAppearance", () => ({ attentionOpen: () => ref(true), setAttentionOpen: vi.fn() }));
vi.stubGlobal("useDirectorLayer", () => ({
  enabled: ref(true), noticesOn: ref(true), proposalsOn: ref(true), resolved: ref({ entityType: null, entityId: null }),
  prompts: ref([]), loadPrompts: vi.fn(), runPrompt: vi.fn(), hasEntity: ref(false), scopeName: ref(""), subjectName: ref(""),
  notices: ref([]), dismissNotice: vi.fn(), refreshNotices: vi.fn(), hydrateDismissed: vi.fn(), actions, approvalsCount: ref(1),
  refreshEntityPending: vi.fn(), loadQueue: vi.fn(async () => {}), afterDecision: vi.fn(async () => {}), proposeFromNotice: vi.fn(), proposingId: ref(null), proposeError: ref(null),
  decideMany, bulkBusy: ref(false), planThis: vi.fn(), planning: ref(false), planError: ref(null),
}));
vi.stubGlobal("useAiAutonomy", () => ({ tier: ref(1), tiers: [{ tier: 1 }], refresh: vi.fn() }));
vi.stubGlobal("useAiPendingCount", () => ref(1));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true) }));
vi.stubGlobal("useAiAssistant", () => ({ openWith: vi.fn() }));

const { default: Layer } = await import("../../app/components/Director/Layer.vue");
const { default: ActionCard } = await import("../../app/components/ai/ActionCard.vue");
const { default: LetterCard } = await import("../../app/components/ai/LetterCard.vue");
const { default: Header } = await import("../../app/components/Boardroom/Header.vue");
const { default: LiveSessions } = await import("../../app/components/Boardroom/LiveSessions.vue");

const press = async (w: any, text: string) => {
  await w.findAll("button").find((b: any) => b.text() === text)!.trigger("click");
  await flushPromises();
};

beforeEach(() => {
  document.body.innerHTML = "";
  vi.mocked(toast.error).mockClear();
  (globalThis as any).useState("selectedOrgId").value = "org1";
  rows.value = [card];
  loading.value = false;
});

describe("a proposal's card", () => {
  it("keeps the editor and its text open until the edit is saved", async () => {
    const g = gate(true);
    const onEdit = vi.fn<(...a: any[]) => Promise<boolean>>(async () => false);
    const { w, state } = await openScreen(ActionCard, { action: card, onEdit });
    await press(w, "Edit");
    state.draft.subject = "New";
    await press(w, "Save changes");
    expect(onEdit).toHaveBeenCalledWith("a1", { subject: "New" });
    expect(state.editing).toBe(true);
    expect(state.draft.subject).toBe("New");
    onEdit.mockImplementationOnce(() => g.wait);
    await press(w, "Save changes");
    expect(w.text()).toContain("Saving…");
    g.go();
    await flushPromises();
    expect(state.editing).toBe(false);
  });

  // Outbound cards (email, announcement, board note) draw as a letter (C8) and have no
  // "Show content" button; every other kind still draws its body as sanitized HTML.
  const hostile = '<p onclick="x()">Pool <strong>closed</strong></p><img src="x" onerror="x()"><script>x()</script>';

  it("shows what it would write with nothing in it that runs", async () => {
    const task = { ...card, action_type: "create_task", preview: { description: hostile } };
    const { w } = await openScreen(ActionCard, { action: task });
    await press(w, "Show content");
    expect(w.html()).toContain("<p>Pool <strong>closed</strong></p>");
    expect(w.element.querySelector("script, [onclick], [onerror]")).toBeNull();
  });

  it("draws an outbound letter with nothing in it that runs either", async () => {
    const letter = { ...card, payload: { subject: "Pool", body_html: hostile, audience: "owners" }, preview: { content: hostile } };
    const { w } = await openScreen(ActionCard, { action: letter }, { AiLetterCard: LetterCard, Icon: { template: "<i />" } });
    expect(w.findAll("button").some((b: any) => b.text() === "Show content")).toBe(false);
    expect(w.find("[data-letter-body]").exists()).toBe(true);
    expect(w.text()).toContain("Pool closed");
    expect(w.element.querySelector("script, img, [onclick], [onerror]")).toBeNull();
    expect(w.html()).not.toMatch(/<script|onerror|onclick/i);
  });

  it("names the pressed button alone while it is busy", async () => {
    const props = reactive({ action: card, busy: false });
    const { w, inner } = await openScreen(ActionCard, props);
    await press(w, "Reject");
    expect(inner.emitted("reject")).toEqual([["a1"]]);
    props.busy = true;
    await flushPromises();
    expect(w.findAll("button").map((b: any) => b.text())).toEqual(["Approve", "Rejecting…", "Edit"]);
    expect(w.findAll("button")[0]!.attributes("disabled")).toBeDefined();
  });
});

describe("the Director's queue", () => {
  it("says so when a decision fails, one card or all of them", async () => {
    const { state } = await openScreen(Layer);
    actions.approve.mockRejectedValueOnce({ data: { message: "Already decided" } });
    await state.onDecide("a1", "approve");
    expect(toast.error).toHaveBeenLastCalledWith("Already decided");
    decideMany.mockResolvedValueOnce(null);
    await state.approveAll();
    expect(toast.error).toHaveBeenLastCalledWith("Couldn't approve them. Try again.");
  });

  it("keeps the cards on screen while the queue is read again", async () => {
    const { w, state } = await openScreen(Layer, {}, { AiActionCard: { template: "<b class=card />" } });
    await state.toggleApprovals();
    await flushPromises();
    expect(w.findAll(".card")).toHaveLength(1);
    loading.value = true;
    await flushPromises();
    expect(w.findAll(".card")).toHaveLength(1);
    expect(w.find(".spinner-ios").exists()).toBe(false);
    rows.value = [];
    await flushPromises();
    expect(w.find(".spinner-ios").exists()).toBe(true);
  });
});

describe("the meeting's buttons", () => {
  it("End is sent once, and says so", async () => {
    const g = gate(null);
    const onEnd = vi.fn(() => g.wait);
    const { w } = await openScreen(Header, { live: true, isHost: true, onEnd });
    const end = w.findAll("button").find((b: any) => b.text() === "End meeting")!;
    await Promise.all([end.trigger("click"), end.trigger("click")]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(end.text()).toBe("Ending…");
    g.go();
    await flushPromises();
    expect(end.text()).toBe("End meeting");
  });

  it("Join is sent once", async () => {
    const g = gate(null);
    const onJoin = vi.fn(() => g.wait);
    const { w } = await openScreen(LiveSessions, { sessions: [{ id: 5, attendees: [] }], onJoin });
    const join = w.get("button");
    await Promise.all([join.trigger("click"), join.trigger("click")]);
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(join.text()).toContain("Joining…");
    g.go();
    await flushPromises();
  });
});
