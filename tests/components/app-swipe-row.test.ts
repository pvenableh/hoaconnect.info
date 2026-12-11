/**
 * AppSwipeRow (docs/plan-ux-rollout.md 2.3, W0.3): at most two actions and
 * never money, every action in the ⋯ menu, phones only, the edges belong to
 * the system, one listener per list, and reduced motion settles at once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import { checkSwipeActions, swipeRowRelease } from "#core/app/composables/useSwipeRow";

// The shadcn menu as plain markup: the trigger and items render in place.
vi.mock("@/components/ui/dropdown-menu", () => {
  const pass = defineComponent({ setup: (_, { slots }) => () => slots.default?.() });
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuSeparator: defineComponent({ setup: () => () => h("hr") }),
    DropdownMenuItem: defineComponent({
      emits: ["select"],
      inheritAttrs: false,
      setup(_, { slots, attrs, emit }) {
        return () => h("div", { role: "menuitem", tabindex: 0, ...attrs, onClick: () => emit("select"), onKeydown: (e: KeyboardEvent) => e.key === "Enter" && emit("select") }, slots.default?.());
      },
    }),
  };
});

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });

let reducedMotion = false;
let compact = true;
beforeEach(() => {
  reducedMotion = false;
  compact = true;
  const mm = (q: string) => ({
    matches: q.includes("reduce") ? reducedMotion : q.includes("max-width") ? compact : false,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("matchMedia", mm);
  window.matchMedia = mm as any;
});

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
  vi.restoreAllMocks();
});

const action = (label: string, extra: Partial<SwipeAction> = {}): SwipeAction => ({ label, run: vi.fn(), ...extra });

async function row(props: Record<string, unknown>) {
  const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
  const w = mount(SwipeRow as any, {
    props: { label: "Gate repair", ...props },
    slots: { default: `<a href="#row" data-row-link>Gate repair</a>` },
    global: { components: { AppButton, AppDropdownMenuContent: pass, Icon } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

function swipe(el: Element, from: number, to: number, opts: { pointerType?: string; dy?: number } = {}) {
  const pointerType = opts.pointerType ?? "touch";
  const base = { pointerId: 1, pointerType, bubbles: true, button: 0 } as PointerEventInit;
  el.dispatchEvent(new PointerEvent("pointerdown", { ...base, clientX: from, clientY: 100 }));
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    window.dispatchEvent(new PointerEvent("pointermove", { ...base, clientX: from + ((to - from) * i) / steps, clientY: 100 + ((opts.dy ?? 0) * i) / steps }));
  }
  window.dispatchEvent(new PointerEvent("pointerup", { ...base, clientX: to, clientY: 100 + (opts.dy ?? 0) }));
}

const content = (w: ReturnType<typeof mount>) => w.get("[data-testid=swipe-row-content]").element.parentElement as HTMLElement;

describe("AppSwipeRow", () => {
  it("keeps at most two actions, and never a money one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await row({ leading: [action("A")], trailing: [action("B"), action("C")] });
    expect(w.findAll("[data-testid=swipe-row-menu-item]").map((m) => m.text())).toEqual(["A", "B"]);
    expect(w.findAll("[data-testid=swipe-row-action]")).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("at most 2"));

    // @ts-expect-error money is not a field a swipe action can have
    const money: SwipeAction = { label: "Remind", run: () => {}, money: true };
    expect(checkSwipeActions([money], [action("Done")]).leading).toEqual([]);
    expect(checkSwipeActions([money], []).problems[0]).toContain("money");
  });

  it("the ⋯ menu lists every action and runs it", async () => {
    const read = action("Read");
    const hide = action("Hide", { tone: "danger" });
    const w = await row({ leading: [read], trailing: [hide] });
    expect(w.get("[data-testid=swipe-row-more]").attributes("aria-label")).toBe("More actions for Gate repair");
    const items = w.findAll("[data-testid=swipe-row-menu-item]");
    expect(items.map((i) => i.text())).toEqual(["Read", "Hide"]);
    await items[1]!.trigger("click");
    await flushPromises();
    expect(hide.run).toHaveBeenCalledTimes(1);
    expect(w.emitted("action")![0]).toEqual(["Hide", "menu"]);
  });

  it("is reachable without a pointer: the ⋯ is a button, items take Enter, content stays focusable", async () => {
    const done = action("Done");
    const w = await row({ trailing: [done] });
    expect(w.get("[data-testid=swipe-row-more]").element.tagName).toBe("BUTTON");
    expect(w.get("[data-row-link]").element.tagName).toBe("A");
    // The revealed buttons are out of the tab order while the row is closed.
    expect(w.get("[data-testid=swipe-row-action]").attributes("tabindex")).toBe("-1");
    await w.get("[data-testid=swipe-row-menu-item]").trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(done.run).toHaveBeenCalledTimes(1);
  });

  it("a swipe past the threshold runs the side's first action", async () => {
    reducedMotion = true;
    const done = action("Done");
    const w = await row({ trailing: [done] });
    swipe(content(w), 320, 60);
    await flushPromises();
    expect(done.run).toHaveBeenCalledTimes(1);
    expect(w.emitted("action")![0]).toEqual(["Done", "swipe"]);
  });

  it("a shorter swipe reveals the buttons instead; Escape closes", async () => {
    reducedMotion = true;
    const done = action("Done");
    const w = await row({ trailing: [done] });
    swipe(content(w), 320, 260);
    await flushPromises();
    expect(done.run).not.toHaveBeenCalled();
    expect(w.attributes("data-open")).toBe("trailing");
    expect(w.get("[data-testid=swipe-row-action]").attributes("tabindex")).toBe("0");
    await w.trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(w.attributes("data-open")).toBeUndefined();
  });

  it("opensSheet springs the row closed and calls run", async () => {
    reducedMotion = true;
    const assign = action("Assign", { opensSheet: true });
    const w = await row({ trailing: [assign] });
    swipe(content(w), 320, 260);
    await flushPromises();
    await w.get("[data-testid=swipe-row-action]").trigger("click");
    await flushPromises();
    expect(assign.run).toHaveBeenCalledTimes(1);
    expect(w.attributes("data-open")).toBeUndefined();
    expect(content(w).style.transform).toBe("");
  });

  it("ignores a pointer that starts in an edge zone", async () => {
    const done = action("Done");
    const w = await row({ trailing: [done] });
    swipe(content(w), window.innerWidth - 10, 40);
    await flushPromises();
    expect(content(w).style.transform).toBe("");
    expect(done.run).not.toHaveBeenCalled();
  });

  it("never swipes at desktop width, or with a mouse", async () => {
    const done = action("Done");
    compact = false;
    const w = await row({ trailing: [done] });
    swipe(content(w), 320, 60);
    await flushPromises();
    compact = true;
    swipe(content(w), 320, 60, { pointerType: "mouse" });
    await flushPromises();
    expect(content(w).style.transform).toBe("");
    expect(done.run).not.toHaveBeenCalled();
  });

  it("vertical travel wins: the row lets go", async () => {
    const done = action("Done");
    const w = await row({ trailing: [done] });
    swipe(content(w), 320, 300, { dy: 200 });
    await flushPromises();
    expect(content(w).style.transform).toBe("");
    expect(done.run).not.toHaveBeenCalled();
  });

  it("reduced motion settles instantly", async () => {
    reducedMotion = true;
    const w = await row({ trailing: [action("Done")] });
    swipe(content(w), 320, 260);
    await flushPromises();
    expect(content(w).style.transition).toBe("none");
    expect(content(w).style.transform).toBe("translate3d(-80px, 0px, 0px)");
  });

  it("in a list: one listener for every row, one row open at a time", async () => {
    reducedMotion = true;
    const add = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const winAdd = vi.spyOn(window, "addEventListener");
    const SwipeList = (await import("~/components/App/SwipeList.vue")).default;
    const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
    const w = mount(
      defineComponent({
        components: { SwipeList, SwipeRow },
        setup: () => ({ a: [action("A")], b: [action("B")] }),
        template: `<SwipeList><SwipeRow as="li" :trailing="a" data-r="1">One</SwipeRow><SwipeRow as="li" :trailing="b" data-r="2">Two</SwipeRow></SwipeList>`,
      }),
      { global: { components: { AppButton, AppDropdownMenuContent: pass, Icon } }, attachTo: document.body },
    );
    wrappers.push(w);
    await flushPromises();
    // The rows add no pointer listener of their own (the list's root has the one)…
    const onRows = add.mock.calls.filter(([type], k) => type === "pointerdown" && (add.mock.contexts[k] as Element).matches?.("[data-swipe-row]"));
    expect(onRows).toHaveLength(0);
    expect(add.mock.calls.some(([type], k) => type === "pointerdown" && (add.mock.contexts[k] as Element).matches?.("[data-swipe-list]"))).toBe(true);
    // …and nothing listens on window until a finger is down.
    expect(winAdd.mock.calls.filter(([type]) => String(type).startsWith("pointer"))).toHaveLength(0);
    const [one, two] = w.findAll("[data-testid=swipe-row]");
    const c = (r: typeof one) => r!.get("[data-testid=swipe-row-content]").element.parentElement!;
    swipe(c(one), 320, 260);
    await flushPromises();
    expect(one!.attributes("data-open")).toBe("trailing");
    swipe(c(two), 320, 260);
    await flushPromises();
    expect(two!.attributes("data-open")).toBe("trailing");
    expect(one!.attributes("data-open")).toBeUndefined();
  });

  it("release: a flick reveals, a long pull runs, a nudge closes", () => {
    const widths = { leading: 80, trailing: 160, row: 375 };
    expect(swipeRowRelease({ offset: -20, velocity: -1, widths, wasOpen: false })).toEqual({ kind: "open", side: "trailing" });
    expect(swipeRowRelease({ offset: 250, velocity: 0, widths, wasOpen: false })).toEqual({ kind: "run", side: "leading" });
    expect(swipeRowRelease({ offset: -10, velocity: 0, widths, wasOpen: false })).toEqual({ kind: "close" });
  });
});
