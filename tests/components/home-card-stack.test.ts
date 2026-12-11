/**
 * HomeCardStack (docs/plan-home-hybrid.md step 9): every gesture has a key and
 * a button, the peeks are inert, the edges belong to the system, and reduced
 * motion never loads GSAP.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, onUnmounted } from "vue";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("onUnmounted", onUnmounted);

const gsapLoaded = vi.fn();
vi.mock("gsap", () => {
  gsapLoaded();
  return { gsap: { registerPlugin: () => {}, killTweensOf: () => {} } };
});
vi.mock("gsap/Flip", () => ({ Flip: { getState: () => ({}), from: (_s: unknown, o: any) => o.onComplete?.() } }));

let reducedMotion = false;
beforeEach(() => {
  reducedMotion = false;
  gsapLoaded.mockClear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") ? reducedMotion : false, addEventListener() {}, removeEventListener() {} }));
  window.matchMedia = (globalThis as any).matchMedia;
});

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});

const items = [{ key: "a", title: "First" }, { key: "b", title: "Second" }, { key: "c", title: "Third" }, { key: "d", title: "Fourth" }];
const wrappers: ReturnType<typeof mount>[] = [];

async function stack(props: Record<string, unknown> = {}) {
  const CardStack = (await import("~/components/Home/CardStack.vue")).default;
  const w = mount(CardStack as any, {
    props: { items, label: "Needs you", ...props },
    slots: {
      card: `<template #card="{ item, doIt, later }"><p>{{ item.title }}</p><button data-do @click="doIt">Do</button><button data-later @click="later">Later</button></template>`,
      peek: `<template #peek="{ item }"><p>{{ item.title }}</p></template>`,
      row: `<template #row="{ item, doIt, later }"><span>{{ item.title }}</span><button data-row-do @click="doIt">Do</button><button data-row-later @click="later">Later</button></template>`,
      empty: `<p data-empty>All caught up</p>`,
    },
    global: { components: { AppButton } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
});

const key = async (el: Element, k: string, extra: KeyboardEventInit = {}) => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra }));
  await flushPromises();
};

describe("HomeCardStack", () => {
  it("names the region and the position", async () => {
    const w = await stack();
    expect(w.get("[data-testid=card-stack]").attributes("aria-label")).toBe("Needs you, 4 items");
    expect(w.text()).toContain("Needs you · 1 of 4");
    expect(w.get("[data-testid=card-stack-top]").attributes("aria-label")).toBe("1 of 4");
  });

  it("peeks are aria-hidden and inert, two at most", async () => {
    const w = await stack();
    const peeks = w.findAll("[data-testid=card-stack-peek]");
    expect(peeks).toHaveLength(2);
    for (const p of peeks) {
      expect(p.attributes("aria-hidden")).toBe("true");
      expect(p.attributes("inert")).toBeDefined();
    }
  });

  it("every gesture has a button: the card's verb and Later, See all", async () => {
    reducedMotion = true; // the fly-out is not under test
    const w = await stack({ leaves: () => true });
    expect(w.find("[data-do]").exists()).toBe(true);
    expect(w.find("[data-later]").exists()).toBe(true);
    expect(w.get("[data-testid=card-stack-fan]").text()).toBe("See all 4");
    await w.get("[data-later]").trigger("click");
    await flushPromises();
    expect(w.emitted("later")![0]).toEqual(["a", "button"]);
  });

  it("→ and Enter do it, ← and L are Later, ⌘Z asks for Undo", async () => {
    reducedMotion = true;
    const w = await stack();
    const top = w.get("[data-testid=card-stack-top]").element;
    await key(top, "ArrowRight");
    await key(top, "Enter");
    await key(top, "ArrowLeft");
    await key(top, "l");
    await key(top, "z", { metaKey: true });
    expect(w.emitted("do")).toEqual([["a", "key"], ["a", "key"]]);
    expect(w.emitted("later")).toEqual([["a", "key"], ["a", "key"]]);
    expect(w.emitted("undo")).toHaveLength(1);
  });

  it("See all fans the list open; Esc folds it", async () => {
    reducedMotion = true;
    const w = await stack();
    await w.get("[data-testid=card-stack-fan]").trigger("click");
    await flushPromises();
    expect(w.findAll("[role=listitem]")).toHaveLength(4);
    expect(w.get("[data-testid=card-stack-fan]").text()).toBe("Fold");
    await key(w.get("[data-testid=card-stack-list]").element, "Escape");
    expect(w.find("[data-testid=card-stack-list]").exists()).toBe(false);
  });

  it("never loads GSAP under reduced motion", async () => {
    reducedMotion = true;
    const w = await stack();
    await w.get("[data-testid=card-stack-fan]").trigger("click");
    await w.get("[data-testid=card-stack-fan]").trigger("click");
    await flushPromises();
    expect(gsapLoaded).not.toHaveBeenCalled();
  });

  it("ignores a pointer that starts in an edge zone", async () => {
    const w = await stack();
    const top = w.get("[data-testid=card-stack-top]").element as HTMLElement;
    const down = (x: number) => top.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: 100, pointerId: 1, bubbles: true, button: 0 }));
    down(10);
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 200, clientY: 100, pointerId: 1 }));
    await nextTick();
    expect(top.style.transform).not.toContain("translate3d(190");
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 200, clientY: 100, pointerId: 1 }));
    await flushPromises();
    expect(w.emitted("do")).toBeUndefined();
  });

  it("shows the skeleton while loading and the empty slot when nothing is left", async () => {
    const loading = await stack({ loading: true });
    expect(loading.find("[data-testid=card-stack-top]").exists()).toBe(false);
    expect(loading.attributes("aria-busy")).toBe("true");
    const empty = await stack({ items: [] });
    expect(empty.find("[data-empty]").exists()).toBe(true);
  });
});
