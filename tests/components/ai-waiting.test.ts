/**
 * "Waiting for you" and the Summon mark (docs/plan-ai-companion.md §3.5).
 *
 * The list: this page's cards first; a checkbox only on the cards that stay in
 * the community; Approve Selected sends only those, and the answer is told card
 * by card. The mark: the plan's two labels, nothing for someone who could not
 * use it, no request at all when nothing waits, and a quiet fall back on a 403.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const pendingRows = ref<any[]>([]);
const approveMany = vi.fn(async (_ids: string[]): Promise<any> => null);
const actions = {
  pending: computed(() => pendingRows.value.filter((r: any) => r.status === "pending")),
  actions: pendingRows,
  bulkBusy: ref(false),
  isBusy: () => false,
  approveMany,
  approve: vi.fn(),
  reject: vi.fn(),
  undo: vi.fn(),
  edit: vi.fn(),
  fetchActions: vi.fn(async () => {}),
};

const Checkbox = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () =>
    h("input", { type: "checkbox", checked: !!p.modelValue, "aria-label": attrs["aria-label"], onChange: () => emit("update:modelValue", !p.modelValue) }),
});
const AiActionCard = defineComponent({
  props: ["action"],
  emits: ["approve", "reject", "undo", "edit"],
  setup: (p, { emit }) => () =>
    h("article", { "data-card": p.action.id }, [p.action.title, h("button", { "data-approve": p.action.id, onClick: () => emit("approve", p.action.id) }, "Approve")]),
});
const AiFollowLine = defineComponent({
  props: ["follow", "dismissible"],
  emits: ["dismiss", "follow"],
  setup: (p, { emit }) => () => h("div", { "data-line": "" }, [p.follow.text, h("button", { "data-dismiss": "", onClick: () => emit("dismiss") }, "Dismiss")]),
});

const { default: WaitingList } = await import("../../app/components/ai/WaitingList.vue");

const row = (id: string, over: Record<string, any> = {}) => ({
  id,
  action_type: "create_task",
  status: "pending",
  title: `Task ${id}`,
  outbound: false,
  entity_type: null,
  entity_id: null,
  ...over,
});
const mail = (id: string) => row(id, { action_type: "send_email", outbound: true, title: `Email ${id}` });

const mount = (scope?: any) => openScreen(WaitingList, { actions, scope }, { Checkbox, AiActionCard, AiFollowLine });
const boxes = (w: any) => w.findAll("input[type=checkbox]");

beforeEach(() => {
  document.body.innerHTML = "";
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  approveMany.mockReset();
  actions.fetchActions.mockClear();
});

describe("Waiting for you", () => {
  it("puts this page's cards first, under their own line", async () => {
    pendingRows.value = [row("a"), row("b", { entity_type: "request", entity_id: "r1" }), row("c")];
    const { w } = await mount({ kind: "entity", entityType: "request", entityId: "r1" });
    expect(w.findAll("[data-waiting-card]").map((c: any) => c.attributes("data-waiting-card"))).toEqual(["b", "a", "c"]);
    expect(w.text()).toContain("On this page");
    expect(w.text()).toContain("Elsewhere in the community");
  });

  it("shows only this page's cards when the page's mark opened it", async () => {
    pendingRows.value = [row("a"), row("b", { entity_type: "request", entity_id: "r1" })];
    const { w } = await openScreen(
      WaitingList,
      { actions, scope: { kind: "entity", entityType: "request", entityId: "r1" }, hereOnly: true },
      { Checkbox, AiActionCard, AiFollowLine },
    );
    expect(w.findAll("[data-waiting-card]").map((c: any) => c.attributes("data-waiting-card"))).toEqual(["b"]);
    expect(w.text()).not.toContain("Elsewhere in the community");
  });

  it("gives an outbound card no checkbox and says it is approved on its own", async () => {
    pendingRows.value = [row("a"), row("b"), mail("m")];
    const { w } = await mount();
    // Two internal cards, a "select all" and no box on the email.
    expect(boxes(w)).toHaveLength(3);
    expect(w.find("[data-waiting-card=m] input").exists()).toBe(false);
    expect(w.find("[data-waiting-outbound-note]").text()).toContain("one by one");
  });

  it("approves only the picked cards that stay inside the community", async () => {
    pendingRows.value = [row("a"), row("b"), mail("m")];
    approveMany.mockResolvedValueOnce({ approved: 2, rejected: 0, failed: 0, held: 0, results: [{ id: "a", status: "executed" }, { id: "b", status: "executed" }] });
    const { w } = await mount();
    await boxes(w)[0].setValue(true); // select all
    await w.find("[data-approve-selected]").trigger("click");
    await flushPromises();
    expect(approveMany).toHaveBeenCalledWith(["a", "b"]);
    expect(toast.success).toHaveBeenCalledWith("Approved 2 cards");
  });

  it("says one short line for the whole batch, tells the panel which cards ran, and runs nothing more", async () => {
    pendingRows.value = [row("a"), row("b"), row("c")];
    approveMany.mockImplementationOnce(async () => {
      // The queue is reread after the batch: the cards now carry what they did.
      pendingRows.value = pendingRows.value.map((r) => ({
        ...r,
        status: "executed",
        action_type: r.id === "c" ? "create_request" : "create_task",
        result: r.id === "c" ? { requestId: "r9" } : {},
      }));
      return { approved: 3, rejected: 0, failed: 0, held: 0, results: ["a", "b", "c"].map((id) => ({ id, status: "executed" })) };
    });
    const { w, inner } = await mount();
    await boxes(w)[0].setValue(true);
    pendingRows.value = [row("a"), row("b"), row("c")];
    await boxes(w)[0].setValue(true);
    await w.find("[data-approve-selected]").trigger("click");
    await flushPromises();
    expect(toast.success).toHaveBeenCalledTimes(1);
    const [head, extra] = vi.mocked(toast.success).mock.calls[0] as any[];
    expect(head).toBe("Approved 3 cards");
    expect(extra.description).toBe("Next: open the request (Task c).");
    expect(inner.emitted("batch-approved")?.[0]).toEqual([["a", "b", "c"]]);
    expect(actions.approve).not.toHaveBeenCalled();
  });

  it("shows a single decision's line where it was pressed, even when it was the last card, and not twice", async () => {
    pendingRows.value = [row("a", { action_type: "create_task" })];
    actions.approve.mockImplementationOnce(async () => {
      pendingRows.value = [row("a", { action_type: "create_task", status: "executed", result: {} })];
    });
    const { w, inner } = await mount();
    await w.find("[data-approve=a]").trigger("click");
    await flushPromises();
    expect(w.find("[data-waiting-list]").exists()).toBe(false);
    expect(w.find("[data-waiting-decided]").text()).toContain("Done. The task was added.");
    expect(w.find("[data-nothing-waiting]").exists()).toBe(true);
    expect(inner.emitted("line-shown")?.at(-1)).toEqual(["a"]);
    await w.find("[data-dismiss]").trigger("click");
    expect(w.find("[data-waiting-decided]").exists()).toBe(false);
    expect(inner.emitted("line-shown")?.at(-1)).toEqual([null]);
  });

  it("shows one line at a time: the next decision replaces it", async () => {
    pendingRows.value = [row("a"), row("b")];
    actions.approve.mockImplementation(async (id: string) => {
      pendingRows.value = pendingRows.value.map((r) => (r.id === id ? { ...r, status: "executed", result: {} } : r));
    });
    const { w } = await mount();
    await w.find("[data-approve=a]").trigger("click");
    await flushPromises();
    await w.find("[data-approve=b]").trigger("click");
    await flushPromises();
    expect(w.findAll("[data-waiting-decided]")).toHaveLength(1);
    actions.approve.mockReset();
  });

  it("tells a partial result card by card and keeps the reasons on screen", async () => {
    pendingRows.value = [row("a"), row("b"), row("c")];
    approveMany.mockResolvedValueOnce({
      approved: 1,
      rejected: 0,
      failed: 1,
      held: 1,
      results: [
        { id: "a", status: "executed" },
        { id: "b", status: "failed", error: "That request is gone" },
        { id: "c", status: "held", error: "This one reaches people, so it is approved on its own card." },
      ],
    });
    const { w } = await mount();
    await boxes(w)[0].setValue(true);
    await w.find("[data-approve-selected]").trigger("click");
    await flushPromises();
    const out = w.find("[data-waiting-outcome]");
    expect(out.text()).toContain("Approved 1 of 3.");
    expect(out.find("[data-outcome-failed]").text()).toBe("Task b: That request is gone");
    expect(out.find("[data-outcome-held]").text()).toContain("Task c");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("falls back quietly when the batch is refused", async () => {
    pendingRows.value = [row("a"), row("b")];
    approveMany.mockRejectedValueOnce({ status: 403 });
    const { w } = await mount();
    await boxes(w)[0].setValue(true);
    await w.find("[data-approve-selected]").trigger("click");
    await flushPromises();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says so when the whole batch fails for another reason", async () => {
    pendingRows.value = [row("a"), row("b")];
    approveMany.mockRejectedValueOnce({ status: 500 });
    const { w } = await mount();
    await boxes(w)[0].setValue(true);
    await w.find("[data-approve-selected]").trigger("click");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("Couldn't approve them. Try again.");
  });
});

// ── The mark ─────────────────────────────────────────────────────────────────

const $fetch = vi.fn(async (_u: string, _o?: any): Promise<any> => ({ count: 0 }));
vi.stubGlobal("$fetch", $fetch);
const askOn = ref(true);
const reviewOn = ref(true);
const open = vi.fn();
const openReview = vi.fn();
const total = ref(0);
const staff = ref(true);
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
vi.stubGlobal("useViewAs", () => ({ isPreviewingMember: ref(false) }));
vi.stubGlobal("useCurrentDomainAccess", () => ({
  isAdminOfCurrentDomain: staff,
  isBoardMemberOfCurrentDomain: ref(false),
  isPropertyManagerOfCurrentDomain: ref(false),
}));
vi.stubGlobal("useAiAssistant", () => ({ askOn, reviewOn, open, openReview }));
vi.stubGlobal("useAiPendingCount", () => total);
vi.stubGlobal("useWaitingScope", () => ({ query: ref({ entityType: "request", entityId: "r1" }) }));
vi.stubGlobal("useRoute", () => ({ params: { slug: "oak" }, path: "/oak/admin/requests/r1" }));

const { default: SummonMark } = await import("../../app/components/ai/SummonMark.vue");
const mark = (page = "Leaking roof") => openScreen(SummonMark, { page }, { Icon: true });
const markButton = (w: any) => w.find("[data-summon-mark]");

describe("the Summon mark", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    (globalThis as any).useState("selectedOrgId").value = "org1";
    $fetch.mockReset();
    $fetch.mockResolvedValue({ count: 0 });
    open.mockClear();
    openReview.mockClear();
    askOn.value = true;
    reviewOn.value = true;
    staff.value = true;
    total.value = 0;
  });

  it("is quiet and asks about the page when nothing waits, with no request at all", async () => {
    const { w } = await mark();
    expect(markButton(w).attributes("aria-label")).toBe("Ask about Leaking roof");
    expect(markButton(w).attributes("data-waiting")).toBeUndefined();
    expect($fetch).not.toHaveBeenCalled();
    await markButton(w).trigger("click");
    expect(open).toHaveBeenCalledTimes(1);
    expect(openReview).not.toHaveBeenCalled();
  });

  it("shows the count for this record and opens on the cards", async () => {
    total.value = 4;
    $fetch.mockResolvedValue({ count: 2 });
    const { w } = await mark();
    expect($fetch).toHaveBeenCalledWith("/api/ai/actions/pending-count", {
      query: { orgId: "org1", entityType: "request", entityId: "r1" },
    });
    expect(markButton(w).attributes("aria-label")).toBe("2 waiting. Review");
    expect(w.find("[data-summon-count]").text()).toBe("2");
    await markButton(w).trigger("click");
    expect(openReview).toHaveBeenCalledTimes(1);
    expect(openReview).toHaveBeenCalledWith({ here: true });
    expect(open).not.toHaveBeenCalled();
  });

  it("stays quiet on a page nothing waits for, though cards wait elsewhere", async () => {
    total.value = 4;
    $fetch.mockResolvedValue({ count: 0 });
    const { w } = await mark();
    expect(markButton(w).attributes("aria-label")).toBe("Ask about Leaking roof");
  });

  it("leads nowhere for someone with only the review queue until something waits", async () => {
    askOn.value = false;
    const quiet = await mark();
    expect(markButton(quiet.w).exists()).toBe(false);
    total.value = 3;
    $fetch.mockResolvedValue({ count: 1 });
    const busy = await mark();
    expect(markButton(busy.w).attributes("aria-label")).toBe("1 waiting. Review");
  });

  it("never asks the server, or shows a count, for someone without the review queue", async () => {
    reviewOn.value = false;
    total.value = 5;
    const { w } = await mark();
    expect($fetch).not.toHaveBeenCalled();
    expect(markButton(w).attributes("aria-label")).toBe("Ask about Leaking roof");
  });

  it("is not for anyone but staff, and is not shown with neither surface", async () => {
    staff.value = false;
    expect(markButton((await mark()).w).exists()).toBe(false);
    staff.value = true;
    askOn.value = false;
    reviewOn.value = false;
    expect(markButton((await mark()).w).exists()).toBe(false);
  });

  it("falls back to quiet on a 403 or 402, with no toast", async () => {
    total.value = 4;
    $fetch.mockRejectedValue({ status: 403 });
    const { w } = await mark();
    expect(markButton(w).attributes("aria-label")).toBe("Ask about Leaking roof");
    expect(toast.error).not.toHaveBeenCalled();
  });
});
