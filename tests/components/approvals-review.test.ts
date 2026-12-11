/**
 * FinanceApprovalsReview (docs/plan-ux-rollout.md W3.1): `Review one by one`
 * on the board's money approvals. Money is never on a swipe: every way of
 * doing a card (the card's verb, Enter, a swipe right) only asks the page to
 * open its decide sheet, writes nothing, and the card stays until the sheet
 * has decided. Later sends a card to the bottom, with Undo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, onUnmounted, useId } from "vue";
import CardStack from "~/components/App/CardStack.vue";
import ReviewMode from "~/components/App/ReviewMode.vue";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("onUnmounted", onUnmounted);
vi.stubGlobal("useId", useId);
vi.stubGlobal("useHaptic", () => ({ tap() {}, selection() {}, detentSnap() {} }));
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => () => {} }));
const fetchSpy = vi.fn();
vi.stubGlobal("$fetch", fetchSpy);

const toast = vi.fn();
vi.mock("vue-sonner", () => ({ toast: (...a: unknown[]) => toast(...a) }));
vi.mock("gsap", () => ({ gsap: { registerPlugin: () => {}, killTweensOf: () => {} } }));
vi.mock("gsap/Flip", () => ({ Flip: { getState: () => ({}), from: (_s: unknown, o: any) => o.onComplete?.() } }));

beforeEach(() => {
  fetchSpy.mockClear();
  toast.mockClear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
  window.matchMedia = (globalThis as any).matchMedia;
});

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});
const AppEmptyState = defineComponent({
  props: { title: String, icon: String, description: String },
  setup(props, { slots, attrs }) {
    return () => h("div", { ...attrs }, [h("p", props.title), slots.actions?.()]);
  },
});
const Icon = defineComponent({ setup: () => () => h("i") });
const HomeNeedCard = defineComponent({
  props: { item: Object, row: Boolean },
  emits: ["do", "later"],
  setup(props, { emit }) {
    return () =>
      h("div", { "data-card": (props.item as any).key }, [
        h("p", (props.item as any).title),
        h("button", { "data-do": "", onClick: () => emit("do") }, (props.item as any).verb.label),
        h("button", { "data-later": "", onClick: () => emit("later") }, "Later"),
      ]);
  },
});

const approval = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "spend",
  state: "pending",
  canDecide: true,
  progress: "0 of 2 approvals",
  waiting_on: [{ userId: "u-me", name: "Bea" }],
  subject: { type: "expense", id: `e-${id}`, title: `Expense ${id}`, vendor: null, amount: 120, status: "submitted", paid_without_approval: false },
  date_created: new Date().toISOString(),
  ...over,
});
const APPROVALS = [approval("a"), approval("b"), approval("c"), approval("d", { canDecide: false }), approval("e", { state: "approved" })];

const wrappers: ReturnType<typeof mount>[] = [];
async function mountReview(approvals = APPROVALS) {
  const Review = (await import("~/components/Finance/ApprovalsReview.vue")).default;
  const w = mount(Review as any, {
    props: { approvals, viewerId: "u-me" },
    global: { components: { AppButton, AppEmptyState, AppCardStack: CardStack, AppReviewMode: ReviewMode, Icon, HomeNeedCard } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}
const $ = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const topKey = () => $("[data-testid=card-stack-top] [data-card]")?.dataset.card;
async function openIt(w: ReturnType<typeof mount>) {
  await w.get("[data-testid=review-mode-open]").trigger("click");
  await flushPromises();
}

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
});

describe("FinanceApprovalsReview", () => {
  it("stacks only the approvals waiting on the viewer, and needs two to offer the mode", async () => {
    const w = await mountReview();
    await openIt(w);
    expect($("[data-testid=review-mode-progress]")!.textContent).toBe("3 left");
    expect(topKey()).toBe("approval:a");
    const one = await mountReview([approval("a"), approval("d", { canDecide: false })]);
    expect(one.find("[data-testid=review-mode-open]").exists()).toBe(false);
  });

  it("money is never on a swipe: the verb, Enter and a swipe only ask for the sheet, and write nothing", async () => {
    const w = await mountReview();
    await openIt(w);
    $("[data-testid=card-stack-top] [data-do]")!.click();
    await flushPromises();
    $("[data-testid=card-stack-top]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await flushPromises();
    // A swipe right reaches the page as the stack's `do` with via "swipe".
    w.findComponent(CardStack).vm.$emit("do", "approval:a", "swipe");
    await flushPromises();

    const asked = w.emitted("decide")!;
    expect(asked.length).toBe(3);
    for (const [a] of asked) expect((a as any).id).toBe("a");
    expect(fetchSpy).not.toHaveBeenCalled();
    // The card springs back: still on top until the sheet decides.
    expect(topKey()).toBe("approval:a");
    expect($("[data-testid=review-mode-progress]")!.textContent).toBe("3 left");
  });

  it("the card leaves once the sheet has decided, and says so", async () => {
    const w = await mountReview();
    await openIt(w);
    (w.vm as any).decided("a", "approve");
    await w.setProps({ approvals: APPROVALS.map((a) => (a.id === "a" ? { ...a, canDecide: false } : a)) });
    await flushPromises();
    expect(topKey()).toBe("approval:b");
    expect($("[data-testid=review-mode-progress]")!.textContent).toBe("2 left");
    expect(document.body.textContent).toContain("Approved: ");
  });

  it("Later sends a card to the bottom with Undo, and writes nothing", async () => {
    const w = await mountReview();
    await openIt(w);
    $("[data-testid=card-stack-top] [data-later]")!.click();
    await flushPromises();
    expect(topKey()).toBe("approval:b");
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("Later:"), expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
    const undo = toast.mock.calls[0]![1].action.onClick as () => void;
    undo();
    await flushPromises();
    expect(topKey()).toBe("approval:a");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
