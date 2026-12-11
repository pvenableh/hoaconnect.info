/**
 * AppReviewMode (docs/plan-ux-rollout.md W0.4): the opt-in `Review one by one`
 * button, the full-screen stack it opens, and the way back to the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, onUnmounted, useId } from "vue";
import CardStack from "~/components/App/CardStack.vue";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("onUnmounted", onUnmounted);
vi.stubGlobal("useId", useId);
const tap = vi.fn();
vi.stubGlobal("useHaptic", () => ({ tap, selection() {}, detentSnap() {} }));
const released = vi.fn();
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => released }));

vi.mock("gsap", () => ({ gsap: { registerPlugin: () => {}, killTweensOf: () => {} } }));
vi.mock("gsap/Flip", () => ({ Flip: { getState: () => ({}), from: (_s: unknown, o: any) => o.onComplete?.() } }));

beforeEach(() => {
  tap.mockClear();
  released.mockClear();
  // Reduced motion: the layer swaps at once, so nothing waits on a leave.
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
  props: { title: String, icon: String },
  setup(props, { slots }) {
    return () => h("div", { "data-default-empty": "" }, [h("p", props.title), slots.actions?.()]);
  },
});
const Icon = defineComponent({ setup: () => () => h("i") });

type Item = { key: string; title: string };
const four: Item[] = [{ key: "a", title: "First" }, { key: "b", title: "Second" }, { key: "c", title: "Third" }, { key: "d", title: "Fourth" }];
const wrappers: ReturnType<typeof mount>[] = [];

async function review(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const ReviewMode = (await import("~/components/App/ReviewMode.vue")).default;
  const w = mount(ReviewMode as any, {
    props: { items: four, label: "Approvals", ...props },
    slots: {
      card: `<template #card="{ item, doIt, later }"><p>{{ item.title }}</p><button data-do @click="doIt">Do</button><button data-later @click="later">Later</button></template>`,
      peek: `<template #peek="{ item }"><p>{{ item.title }}</p></template>`,
      row: `<template #row="{ item }"><span>{{ item.title }}</span></template>`,
      ...slots,
    },
    global: { components: { AppButton, AppEmptyState, AppCardStack: CardStack, Icon } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

const $ = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const dialog = () => $("[role=dialog]");

async function openIt(w: ReturnType<typeof mount>) {
  const btn = w.get("[data-testid=review-mode-open]");
  (btn.element as HTMLElement).focus();
  await btn.trigger("click");
  await flushPromises();
}

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
  window.scrollTo(0, 0);
});

describe("AppReviewMode", () => {
  it("hides the button below two items", async () => {
    const one = await review({ items: four.slice(0, 1) });
    expect(one.find("[data-testid=review-mode-open]").exists()).toBe(false);
    const two = await review({ items: four.slice(0, 2) });
    expect(two.get("[data-testid=review-mode-open]").text()).toContain("Review one by one");
  });

  it("opens the stack in a labelled modal dialog with focus inside", async () => {
    const w = await review();
    expect(dialog()).toBeNull();
    await openIt(w);
    const d = dialog()!;
    expect(d).not.toBeNull();
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(d.getAttribute("aria-labelledby")!)?.textContent).toBe("Approvals");
    expect(d.querySelector("[data-testid=card-stack]")).not.toBeNull();
    expect(d.contains(document.activeElement)).toBe(true);
    expect($("[data-testid=review-mode-progress]")!.textContent).toBe("4 left");
    expect(w.emitted("update:open")![0]).toEqual([true]);
  });

  it("Done closes, restores focus to the button and the scroll", async () => {
    const w = await review();
    window.scrollTo(0, 340);
    await openIt(w);
    window.scrollTo(0, 0);
    $("[data-testid=review-mode-done]")!.click();
    await flushPromises();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(w.get("[data-testid=review-mode-open]").element);
    expect(window.scrollY).toBe(340);
    expect(released).toHaveBeenCalled();
  });

  it("Escape closes and restores focus; a layer above keeps its own Escape", async () => {
    const w = await review();
    await openIt(w);
    // An Escape aimed at something outside the layer (a sheet over it) is not ours.
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(dialog()).not.toBeNull();
    outside.remove();

    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(w.get("[data-testid=review-mode-open]").element);
  });

  it("passes do, later and undo up with the key", async () => {
    const w = await review();
    await openIt(w);
    $("[data-do]")!.click();
    await flushPromises();
    $("[data-later]")!.click();
    await flushPromises();
    $("[data-testid=card-stack-top]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
    await flushPromises();
    expect(w.emitted("do")![0]).toEqual(["a", "button"]);
    expect(w.emitted("later")![0]).toEqual(["a", "button"]);
    expect(w.emitted("undo")).toHaveLength(1);
  });

  it("shows All done when the items run out, and stays open", async () => {
    const w = await review();
    await openIt(w);
    await w.setProps({ items: [] });
    await flushPromises();
    expect(dialog()).not.toBeNull();
    expect($("[data-default-empty]")!.textContent).toContain("All done");
    expect($("[data-testid=review-mode-progress]")!.textContent).toBe("All done");
    ($("[data-default-empty] button") as HTMLElement).click();
    await flushPromises();
    expect(dialog()).toBeNull();
  });

  it("uses the page's empty slot when it gives one", async () => {
    const w = await review({}, { empty: `<template #empty="{ close }"><p data-page-empty>Nothing to approve</p><button data-close @click="close">Back</button></template>` });
    await openIt(w);
    await w.setProps({ items: [] });
    await flushPromises();
    expect($("[data-page-empty]")).not.toBeNull();
    $("[data-close]")!.click();
    await flushPromises();
    expect(dialog()).toBeNull();
  });

  it("with motion, hands focus back while it leaves, then unmounts", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false,addEventListener() {}, removeEventListener() {} }));
    window.matchMedia = (globalThis as any).matchMedia;
    vi.useFakeTimers();
    try {
      const w = await review();
      await openIt(w);
      $("[data-testid=review-mode-done]")!.click();
      await nextTick();
      await nextTick();
      expect($("[data-testid=review-mode]")!.classList.contains("review-mode--leaving")).toBe(true);
      expect(document.activeElement).toBe(w.get("[data-testid=review-mode-open]").element);
      vi.advanceTimersByTime(300);
      await nextTick();
      expect(dialog()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens and closes from v-model", async () => {
    const w = await review({ open: true });
    await nextTick();
    expect(dialog()).not.toBeNull();
    await w.setProps({ open: false });
    await flushPromises();
    expect(dialog()).toBeNull();
  });
});
