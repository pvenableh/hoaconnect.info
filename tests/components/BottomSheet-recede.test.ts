/**
 * AppBottomSheet's page recede (plan-home-hybrid (b), owner decision vii).
 *
 * WHY THIS TEST EXISTS: the recede is app-wide — every compact bottom sheet
 * transforms the Nuxt root — so it must be exactly as narrow as specified:
 * not in the desktop dialog, not under reduced motion, not on a `lite`
 * device, not when a sheet opts out, and every inline style gone on close
 * (a leftover transform would capture the app's fixed bars).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("nextTick", nextTick);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useId", useId);
vi.stubGlobal("useHaptic", () => ({ tap: vi.fn(), detentSnap: vi.fn() }));
const compact = ref(true);
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact, pointer: ref("coarse"), refresh: vi.fn() }));
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => () => {} }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));

const wrappers: ReturnType<typeof mount>[] = [];
let root: HTMLElement;
let page: HTMLElement;

async function sheet(open: boolean, props: Record<string, unknown> = {}) {
  const Sheet = (await import("~/components/App/BottomSheet.vue")).default;
  const w = mount(Sheet, {
    props: { open, title: "New request", ...props },
    slots: { default: "<p>Body</p>" },
    // Teleport stubbed: the sheet renders in the wrapper, which is attached to
    // <body> — a sibling of #__nuxt, as the real Teleport to body makes it.
    global: { stubs: { Icon: true, Teleport: true } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function reduceMotion(on: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: on && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  root = document.createElement("div");
  root.id = "__nuxt";
  page = document.createElement("div");
  root.appendChild(page);
  document.body.appendChild(root);
  compact.value = true;
  reduceMotion(false);
});

afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
  root.remove();
  document.documentElement.classList.remove("lite");
});

const receded = () => root.style.transform.includes("scale(0.94)");

describe("AppBottomSheet — page recede", () => {
  it("recedes the Nuxt root when a compact bottom sheet opens", async () => {
    const w = await sheet(false);
    await w.setProps({ open: true });
    await flushPromises();
    expect(receded()).toBe(true);
    expect(root.style.transformOrigin).toMatch(/^50% 0(px)?$/);
    expect(root.style.borderRadius).toContain("12px");
    expect(root.style.willChange).toBe("transform");
    // Pinned, so fixed bars inside the root stay where they were.
    expect(root.style.position).toBe("fixed");
    expect(page.style.position).toBe("relative");
    // The scrim is a plain dim while the page recedes.
    expect(w.find(".sheet__backdrop").classes()).toContain("dialog-overlay-glass--dim");
    // The sheet is not inside what recedes.
    expect(root.contains(w.find(".sheet__panel").element)).toBe(false);
  });

  it("removes every inline style once the sheet has closed", async () => {
    const w = await sheet(true);
    expect(receded()).toBe(true);
    await w.setProps({ open: false });
    await flushPromises();
    // Coming forward: back at scale 1 before the styles go.
    expect(root.style.transform).toContain("scale(1)");
    await wait(300);
    expect(root.getAttribute("style") ?? "").toBe("");
    expect(page.getAttribute("style") ?? "").toBe("");
  });

  it("follows the drag: the page comes forward as the sheet goes down", async () => {
    const w = await sheet(true);
    const zone = w.find(".sheet__drag-zone");
    const panel = w.find(".sheet__panel").element as HTMLElement;
    Object.defineProperty(panel, "offsetHeight", { configurable: true, value: 600 });
    await zone.trigger("pointerdown", { pointerId: 1, clientY: 100, button: 0, pointerType: "touch" });
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(root.style.transform)?.[1]);
    await zone.trigger("pointermove", { pointerId: 1, clientY: 250, pointerType: "touch" });
    await flushPromises();
    const partway = scale();
    expect(partway).toBeGreaterThan(0.94);
    expect(partway).toBeLessThan(1);
    // 1:1 with the finger: no transition while dragging.
    expect(root.style.transition).toBe("none");
    await zone.trigger("pointermove", { pointerId: 1, clientY: 500, pointerType: "touch" });
    await flushPromises();
    expect(scale()).toBeGreaterThan(partway);
  });

  it("a nested sheet leaves the root to the sheet under it", async () => {
    const under = await sheet(true);
    const before = root.style.transform;
    const over = await sheet(true);
    expect(root.style.transform).toBe(before);
    await over.setProps({ open: false });
    await wait(300);
    expect(receded()).toBe(true);
    await under.setProps({ open: false });
    await wait(300);
    expect(root.getAttribute("style") ?? "").toBe("");
  });

  // docs/plan-ux-rollout.md W0.5: a slide-over and a dialog are teleported
  // beside the root; receding the root behind them would shrink a page no one
  // can see while the panel in front stays put.
  it.each([
    ["a slide-over", { role: "dialog", "aria-modal": "true" }],
    ["a dialog", { role: "alertdialog" }],
  ])("a sheet opened over %s leaves the page alone", async (_name, attrs) => {
    const panel = document.createElement("div");
    for (const [k, v] of Object.entries(attrs)) panel.setAttribute(k, v);
    document.body.appendChild(panel);
    try {
      await sheet(true);
      expect(root.getAttribute("style") ?? "").toBe("");
    } finally {
      panel.remove();
    }
  });

  it("a modal inside the page itself does not stop the recede", async () => {
    const inPage = document.createElement("div");
    inPage.setAttribute("role", "dialog");
    page.appendChild(inPage);
    await sheet(true);
    expect(receded()).toBe(true);
  });

  it("a nested sheet over a slide-over stays off as well", async () => {
    const panel = document.createElement("div");
    panel.setAttribute("role", "dialog");
    document.body.appendChild(panel);
    try {
      await sheet(true);
      await sheet(true);
      expect(root.getAttribute("style") ?? "").toBe("");
    } finally {
      panel.remove();
    }
  });

  it("recede=false opts out", async () => {
    await sheet(true, { recede: false });
    expect(root.getAttribute("style") ?? "").toBe("");
  });

  it("not under reduced motion", async () => {
    reduceMotion(true);
    await sheet(true);
    expect(root.getAttribute("style") ?? "").toBe("");
  });

  it("not on a lite device (dim only)", async () => {
    document.documentElement.classList.add("lite");
    const w = await sheet(true);
    expect(root.getAttribute("style") ?? "").toBe("");
    expect(w.find(".sheet__backdrop").exists()).toBe(true);
  });

  it("not in the desktop dialog presentation", async () => {
    compact.value = false;
    const w = await sheet(true);
    expect(w.find(".sheet").classes()).toContain("sheet--dialog");
    expect(root.getAttribute("style") ?? "").toBe("");
  });
});
