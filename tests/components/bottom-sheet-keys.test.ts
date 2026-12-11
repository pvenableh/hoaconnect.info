/**
 * AppBottomSheet's keys (plan session 6, E§6d).
 *
 * WHY THIS TEST EXISTS: a sheet opens over a slide-over panel, and sometimes
 * over another sheet. The stack closes its top panel on Escape from a `window`
 * listener; every sheet listens on `document`. Without the rules below, one
 * Escape closed two layers, and the sheet UNDER a nested one answered first.
 * The discard confirm goes through useConfirm(), so it is stubbed here.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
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
// Compact width with a mouse: the bottom-sheet shape, first field focused.
const refreshWidth = vi.fn();
vi.stubGlobal("useWidthClass", () => ({ isCompact: ref(true), pointer: ref("fine"), refresh: refreshWidth }));
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => () => {} }));
const confirmAnswer = { value: false };
const confirmSpy = vi.fn(async () => confirmAnswer.value);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmSpy }));

const press = (key: string, target: Element = document.body) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

let stackHeard: ReturnType<typeof vi.fn>;
const wrappers: ReturnType<typeof mount>[] = [];

async function sheet(open: boolean, slot = "<input data-field />", props: Record<string, unknown> = {}) {
  // What `AppSlideOverStack` does: Escape on `window` pops the top panel.
  if (!stackHeard) {
    stackHeard = vi.fn();
    window.addEventListener("keydown", stackHeard);
  }
  const Sheet = (await import("~/components/App/BottomSheet.vue")).default;
  const w = mount(Sheet, {
    props: { open, title: "New request", ...props },
    slots: { default: slot },
    global: { stubs: { Icon: true, Teleport: true } },
    attachTo: document.body,
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

afterEach(() => {
  window.removeEventListener("keydown", stackHeard);
  stackHeard = undefined as never;
  while (wrappers.length) wrappers.pop()!.unmount();
  confirmSpy.mockClear();
  confirmAnswer.value = false;
});

describe("AppBottomSheet — first focus", () => {
  it("skips a switch's hidden input for the first field a person can reach", async () => {
    await sheet(true, `<input type="checkbox" tabindex="-1" aria-hidden="true" data-hidden /><input data-field />`);
    expect(document.activeElement?.hasAttribute("data-field")).toBe(true);
  });

  it("with no reachable field, focuses the sheet itself, so Escape still answers", async () => {
    const w = await sheet(true, `<input type="checkbox" tabindex="-1" aria-hidden="true" />`);
    expect(document.querySelector("[role=dialog]")?.contains(document.activeElement)).toBe(true);
    press("Escape", document.activeElement!);
    expect(w.emitted("update:open")?.at(-1)).toEqual([false]);
  });
});

describe("AppBottomSheet — Escape", () => {
  it("closes the sheet, and the slide-over stack never hears the key", async () => {
    const w = await sheet(true);
    const event = press("Escape");
    await flushPromises();
    expect(w.emitted("update:open")).toEqual([[false]]);
    expect(stackHeard).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it("a closed sheet does not swallow Escape", async () => {
    const w = await sheet(false);
    press("Escape");
    await flushPromises();
    expect(w.emitted("update:open")).toBeUndefined();
    expect(stackHeard).toHaveBeenCalledTimes(1);
  });

  it("only the topmost of two open sheets answers", async () => {
    const under = await sheet(true);
    const over = await sheet(true);
    press("Escape");
    await flushPromises();
    expect(over.emitted("update:open")).toEqual([[false]]);
    expect(under.emitted("update:open")).toBeUndefined();
  });

  it("leaves Escape to a menu teleported outside the sheet", async () => {
    const w = await sheet(true);
    const menu = document.createElement("div");
    menu.setAttribute("role", "listbox");
    menu.tabIndex = -1;
    document.body.appendChild(menu);
    const event = press("Escape", menu);
    menu.remove();
    await flushPromises();
    expect(w.emitted("update:open")).toBeUndefined();
    expect(event.defaultPrevented).toBe(false);
  });

  it("a persistent sheet ignores it", async () => {
    const w = await sheet(true, undefined, { persistent: true });
    press("Escape");
    await flushPromises();
    expect(w.emitted("update:open")).toBeUndefined();
  });
});

describe("AppBottomSheet — unsaved edits", () => {
  it("asks before Escape throws edits away, and Keep editing keeps it open", async () => {
    const w = await sheet(true);
    const field = w.find("[data-field]");
    field.element.dispatchEvent(new Event("input", { bubbles: true }));
    press("Escape", field.element);
    await flushPromises();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]![0]).toMatchObject({ title: "Discard changes?", cancelLabel: "Keep editing" });
    expect(w.emitted("update:open")).toBeUndefined();
  });

  it("Discard closes it", async () => {
    confirmAnswer.value = true;
    const w = await sheet(true);
    w.find("[data-field]").element.dispatchEvent(new Event("input", { bubbles: true }));
    press("Escape");
    await flushPromises();
    expect(w.emitted("update:open")).toEqual([[false]]);
  });

  it("does not count a search box, or anything under data-sheet-no-dirty", async () => {
    const w = await sheet(true, '<input type="search" data-s /><div data-sheet-no-dirty><input data-n /></div>');
    w.find("[data-s]").element.dispatchEvent(new Event("input", { bubbles: true }));
    w.find("[data-n]").element.dispatchEvent(new Event("change", { bubbles: true }));
    press("Escape");
    await flushPromises();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(w.emitted("update:open")).toEqual([[false]]);
  });

  it(":dirty overrides tracking, and :confirm-discard=false never asks", async () => {
    const forced = await sheet(true, undefined, { dirty: true });
    press("Escape");
    await flushPromises();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(forced.emitted("update:open")).toBeUndefined();
    forced.unmount();
    wrappers.splice(wrappers.indexOf(forced), 1);

    const menu = await sheet(true, undefined, { dirty: true, confirmDiscard: false });
    press("Escape");
    await flushPromises();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(menu.emitted("update:open")).toEqual([[false]]);
  });
});

describe("AppBottomSheet — shape", () => {
  it("re-reads the width class each time it opens, not only on a change event", async () => {
    refreshWidth.mockClear();
    const w = await sheet(false);
    expect(refreshWidth).not.toHaveBeenCalled();
    await w.setProps({ open: true });
    expect(refreshWidth).toHaveBeenCalledTimes(1);
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    expect(refreshWidth).toHaveBeenCalledTimes(2);
  });
});

describe("AppBottomSheet — ⌘↩", () => {
  const twoForms = `
    <form id="small" data-small><input data-small-field /><button type="submit">Add</button></form>
    <form id="big" data-big><input data-big-field /></form>
    <button type="submit" form="big" data-send>Send</button>`;

  const cmdEnter = (target: Element) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));

  it("submits the form the focused field belongs to, not the first one", async () => {
    const w = await sheet(true, twoForms);
    const small = vi.fn((e: Event) => e.preventDefault());
    const big = vi.fn((e: Event) => e.preventDefault());
    w.find("[data-small]").element.addEventListener("submit", small);
    w.find("[data-big]").element.addEventListener("submit", big);
    const field = w.find("[data-big-field]").element as HTMLInputElement;
    field.focus();
    cmdEnter(field);
    expect(big).toHaveBeenCalledTimes(1);
    expect(small).not.toHaveBeenCalled();
  });

  it("does nothing while every submit button of that form is disabled", async () => {
    const w = await sheet(true, twoForms);
    const big = vi.fn((e: Event) => e.preventDefault());
    w.find("[data-big]").element.addEventListener("submit", big);
    (w.find("[data-send]").element as HTMLButtonElement).disabled = true;
    const field = w.find("[data-big-field]").element as HTMLInputElement;
    field.focus();
    cmdEnter(field);
    expect(big).not.toHaveBeenCalled();
  });
});
