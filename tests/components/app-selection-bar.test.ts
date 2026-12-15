/**
 * Phone selection (docs/plan-ux-rollout.md W5.1): a long press enters it,
 * `AppSelectionBar` carries at most three verbs and a ⋯, an outward verb asks
 * first with the count, Done and Escape leave, and the count is announced.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted } from "vue";
import { selectionConfirm, splitSelectionActions, type SelectionAction } from "~/components/App/selection";
import { useLongPress } from "#core/app/composables/useLongPress";

const confirmMock = vi.fn(async () => true);
vi.mock("#core/app/composables/useConfirm", () => ({ useConfirm: () => ({ confirm: confirmMock }) }));

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});
const AppHeaderMore = defineComponent({
  props: { items: Array },
  setup: (props) => () =>
    h(
      "div",
      { "data-testid": "more" },
      (props.items as { label: string; onSelect: () => void }[]).map((i) =>
        h("button", { "data-testid": "more-item", onClick: i.onSelect }, i.label),
      ),
    ),
});
const Icon = defineComponent({ setup: () => () => h("i") });

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
  confirmMock.mockClear();
  vi.useRealTimers();
});

const noun = { one: "household", other: "households" };
const verb = (label: string, extra: Partial<SelectionAction> = {}): SelectionAction => ({ label, run: vi.fn(), ...extra });

async function bar(props: Record<string, unknown>) {
  const SelectionBar = (await import("~/components/App/SelectionBar.vue")).default;
  const w = mount(SelectionBar as any, {
    props: { noun, ...props },
    global: { components: { AppButton, AppHeaderMore, Icon } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

describe("selection actions", () => {
  it("keeps three verbs on the bar and the rest behind ⋯", () => {
    const { bar: shown, more } = splitSelectionActions(["A", "B", "C", "D"].map((l) => verb(l)));
    expect(shown.map((a) => a.label)).toEqual(["A", "B", "C"]);
    expect(more.map((a) => a.label)).toEqual(["D"]);
  });

  it("an outward verb always confirms and names the count; a plain verb does not", () => {
    expect(selectionConfirm(verb("Close"), 3, noun)).toBeNull();
    const ask = selectionConfirm(verb("Send Reminder", { outward: true }), 3, noun)!;
    expect(ask.title).toContain("3 households");
    expect(ask.confirmLabel).toBe("Send Reminder");
    expect(selectionConfirm(verb("Remind", { outward: true }), 1, noun)!.title).toContain("1 household");
    const custom = selectionConfirm(verb("Pay", { confirm: (n) => ({ title: `Pay ${n}?` }) }), 4, noun)!;
    expect(custom.title).toBe("Pay 4?");
  });
});

describe("AppSelectionBar", () => {
  it("announces the count in a live region", async () => {
    const w = await bar({ count: 2, actions: [verb("Close")] });
    const live = w.get("[data-testid=selection-bar-count]");
    expect(live.attributes("aria-live")).toBe("polite");
    expect(live.text()).toBe("2 households selected");
    await w.setProps({ count: 0 });
    expect(live.text()).toBe("None selected");
    expect(w.get("[data-testid=selection-bar-action]").attributes("disabled")).toBeDefined();
  });

  it("acts: a plain verb runs at once, an outward verb only after the confirm says yes", async () => {
    const close = verb("Close");
    const remind = verb("Remind", { outward: true, testid: "remind" });
    const w = await bar({ count: 3, actions: [close, remind] });
    await w.get("[data-testid=selection-bar-action]").trigger("click");
    await flushPromises();
    expect(close.run).toHaveBeenCalledTimes(1);
    expect(confirmMock).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(false);
    await w.get("[data-testid=remind]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("3 households") }));
    expect(remind.run).not.toHaveBeenCalled();

    await w.get("[data-testid=remind]").trigger("click");
    await flushPromises();
    expect(remind.run).toHaveBeenCalledTimes(1);
    expect(w.emitted("action")!.map((e) => e[0])).toEqual(["Close", "Remind"]);
  });

  it("a verb with no confirm runs once, however often it is pressed", async () => {
    let done!: () => void;
    const close = verb("Close", { run: vi.fn(() => new Promise<void>((r) => (done = r))) } as any);
    const w = await bar({ count: 2, actions: [close] });
    const btn = w.get("[data-testid=selection-bar-action]");
    await Promise.all([btn.trigger("click"), btn.trigger("click")]);
    await btn.trigger("click");
    expect(close.run).toHaveBeenCalledTimes(1);
    done();
    await flushPromises();
    await btn.trigger("click");
    expect(close.run).toHaveBeenCalledTimes(2);
  });

  it("a fourth verb and the page's rows go in the ⋯", async () => {
    const fourth = verb("Archive");
    const selectAll = vi.fn();
    const w = await bar({
      count: 1,
      actions: [verb("A"), verb("B"), verb("C"), fourth],
      more: [{ label: "Select All", onSelect: selectAll }],
    });
    expect(w.findAll("[data-testid=selection-bar-action]")).toHaveLength(3);
    const items = w.findAll("[data-testid=more-item]");
    expect(items.map((i) => i.text())).toEqual(["Archive", "Select All"]);
    await items[0]!.trigger("click");
    await items[1]!.trigger("click");
    await flushPromises();
    expect(fourth.run).toHaveBeenCalled();
    expect(selectAll).toHaveBeenCalled();
  });

  it("Done and Escape leave; Escape answered by a layer above does not", async () => {
    const w = await bar({ count: 1, actions: [] });
    await w.get("[data-testid=selection-bar-done]").trigger("click");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(w.emitted("done")).toHaveLength(2);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    dialog.remove();
    expect(w.emitted("done")).toHaveLength(2);
  });
});

describe("useLongPress (entering selection)", () => {
  function setup() {
    const list = document.createElement("div");
    list.innerHTML = `<div class="row" data-flip-id="r1"><span>Row</span></div>`;
    document.body.append(list);
    const onPress = vi.fn();
    const press = useLongPress(onPress, { match: (t) => t.closest(".row") });
    const span = list.querySelector("span")!;
    const down = (pointerType = "touch") =>
      press.onPointerdown({ target: span, pointerType, button: 0, clientX: 10, clientY: 10, pointerId: 1 } as unknown as PointerEvent);
    return { list, onPress, press, down };
  }

  it("a held touch presses the row and swallows the click that follows", () => {
    vi.useFakeTimers();
    const { onPress, press, down, list } = setup();
    down();
    vi.advanceTimersByTime(499);
    expect(onPress).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPress).toHaveBeenCalledWith(list.querySelector(".row"));
    const click = new Event("click", { cancelable: true });
    press.onClickCapture(click);
    expect(click.defaultPrevented).toBe(true);
    list.remove();
  });

  it("a mouse never long-presses, and moving (a scroll) cancels", () => {
    vi.useFakeTimers();
    const { onPress, press, down, list } = setup();
    down("mouse");
    vi.advanceTimersByTime(600);
    down();
    press.onPointermove({ pointerId: 1, clientX: 10, clientY: 40 } as PointerEvent);
    vi.advanceTimersByTime(600);
    expect(onPress).not.toHaveBeenCalled();
    list.remove();
  });
});
