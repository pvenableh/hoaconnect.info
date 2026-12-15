/**
 * useSaving with the real AppButton and AppBottomSheet (docs/spec-saving-state.md):
 * values stay, fields freeze, only the pressed button says "Saving…", a second
 * press does nothing, the sheet holds, and focus comes back.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import AppButton from "~/components/App/Button.vue";
import ActionButton from "~/components/ActionButton.vue";
import { useSaving } from "#core/app/composables/useSaving";
import { useUnsavedWork } from "#core/app/composables/useUnsavedWork";

for (const [k, v] of Object.entries({ ref, computed, watch, nextTick, onBeforeUnmount, onMounted, useId })) vi.stubGlobal(k, v);
vi.stubGlobal("useHaptic", () => ({ tap: vi.fn(), detentSnap: vi.fn() }));
vi.stubGlobal("useWidthClass", () => ({ isCompact: ref(false), pointer: ref("fine"), refresh: vi.fn() }));
vi.stubGlobal("useSlideOverFocusTrapSuspend", () => ({ suspend: () => () => {} }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));

/** A server answer the test gives when it likes. */
function answer<T = void>() {
  let ok!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((ok = a), (fail = b)));
  return { promise, ok, fail };
}

const open: VueWrapper<any>[] = [];
afterEach(() => {
  while (open.length) open.pop()!.unmount();
  document.body.innerHTML = "";
});
const show = (c: any, opts: any = {}) => {
  const w = mount(c, { attachTo: document.body, ...opts });
  open.push(w);
  return w;
};

/** A form with two ways to send it and a Cancel. */
function form(work: () => Promise<unknown>) {
  let saving!: ReturnType<typeof useSaving>;
  const Form = defineComponent({
    components: { AppButton },
    setup() {
      saving = useSaving();
      const name = ref("Reserve");
      const error = ref("");
      const go = (key: string) =>
        saving.run(key, async () => {
          error.value = "";
          try {
            await work();
          } catch (e: any) {
            error.value = e.message;
          }
        });
      return { saving, name, error, go };
    },
    template: `<form :ref="saving.root" @submit.prevent="go('approve')">
      <label for="n">Name</label>
      <input id="n" v-model="name" />
      <a href="#x">More</a>
      <p v-if="error" role="alert">{{ error }}</p>
      <AppButton type="button" id="cancel">Cancel</AppButton>
      <AppButton type="button" id="decline" :saving="saving.is('decline')" @click="go('decline')">Decline</AppButton>
      <AppButton type="submit" id="approve" :saving="saving.is('approve')" :disabled="!name">Approve</AppButton>
    </form>`,
  });
  const w = show(Form);
  return { w, saving: () => saving };
}

describe("useSaving", () => {
  it("only the pressed button says Saving…; the rest freeze with their values", async () => {
    const a = answer();
    const { w } = form(() => a.promise);
    await w.get("#n").setValue("Roof");
    await w.get("#decline").trigger("click");
    await flushPromises();

    expect(w.get("#decline").text()).toBe("Saving…");
    expect(w.get("#approve").text()).toBe("Approve");
    expect((w.get("#n").element as HTMLInputElement).value).toBe("Roof");
    for (const id of ["#n", "#cancel", "#approve", "label"]) expect(w.get(id).attributes("inert"), id).toBe("");
    // The pressed button keeps focus and its name; a link is never frozen.
    expect(w.get("#decline").attributes()).toMatchObject({ "aria-disabled": "true", "aria-busy": "true" });
    expect(w.get("#decline").attributes("inert")).toBeUndefined();
    expect(w.get("#decline").attributes("disabled")).toBeUndefined();
    expect(w.get("a").attributes("inert")).toBeUndefined();

    a.ok();
    await flushPromises();
    expect(w.get("#decline").text()).toBe("Decline");
    expect(w.findAll("[inert]")).toHaveLength(0);
  });

  it("runs once however often it is sent", async () => {
    const a = answer();
    const work = vi.fn(() => a.promise);
    const { w } = form(work);
    // Two in one tick, before any redraw; then a press and an Enter while it runs.
    w.get("form").trigger("submit");
    w.get("form").trigger("submit");
    await flushPromises();
    await w.get("#approve").trigger("click");
    await w.get("#decline").trigger("click");
    await w.get("form").trigger("submit");
    expect(work).toHaveBeenCalledTimes(1);
    a.ok();
    await flushPromises();
    await w.get("form").trigger("submit");
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("a failure keeps the values, shows the error and thaws", async () => {
    const a = answer();
    const { w, saving } = form(() => a.promise);
    await w.get("#n").setValue("Roof");
    await w.get("form").trigger("submit");
    await flushPromises();
    a.fail(new Error("Stripe said no"));
    await flushPromises();
    expect(w.get('[role="alert"]').text()).toBe("Stripe said no");
    expect((w.get("#n").element as HTMLInputElement).value).toBe("Roof");
    expect(w.findAll("[inert]")).toHaveLength(0);
    expect(saving().active.value).toBe(false);
  });

  it("thaws and passes the error on when the work does not catch it", async () => {
    const saving = useSaving();
    await expect(saving.run(async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(saving.active.value).toBe(false);
  });

  it("gives back what the work returned, and undefined for a blocked press", async () => {
    const saving = useSaving();
    const a = answer<number>();
    const first = saving.run(() => a.promise);
    expect(await saving.run(async () => 2)).toBeUndefined();
    a.ok(1);
    expect(await first).toBe(1);
  });

  it("focus waits on the pressed button, then returns to the field", async () => {
    const a = answer();
    const { w } = form(() => a.promise);
    const field = w.get("#n").element as HTMLInputElement;
    field.focus();
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(document.activeElement).toBe(w.get("#approve").element);
    a.ok();
    await flushPromises();
    expect(document.activeElement).toBe(field);
  });

  it("says Saving… to a screen reader, and nothing once it is done", async () => {
    const a = answer();
    const { w } = form(() => a.promise);
    await w.get("form").trigger("submit");
    await flushPromises();
    const live = document.getElementById("saving-live")!;
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toBe("Saving…");
    a.ok();
    await flushPromises();
    expect(live.textContent).toBe("");
  });

  it("freezes a field drawn while it saves, and leaves another's inert alone", async () => {
    const a = answer();
    const extra = ref(false);
    const Form = defineComponent({
      setup() {
        const saving = useSaving();
        return () =>
          h("form", { ref: saving.root as any, onSubmit: () => saving.run(() => a.promise) }, [
            h("input", { id: "theirs", inert: true }),
            extra.value ? h("input", { id: "late" }) : null,
          ]);
      },
    });
    const w = show(Form);
    await w.get("form").trigger("submit");
    await flushPromises();
    extra.value = true;
    await flushPromises();
    await new Promise((r) => setTimeout(r, 0));
    expect(w.get("#late").attributes("inert")).toBe("");
    a.ok();
    await flushPromises();
    expect(w.get("#late").attributes("inert")).toBeUndefined();
    expect(w.get("#theirs").attributes("inert")).toBeDefined();
  });

  it("rows save side by side, each once, and a picker keeps its choice", async () => {
    const saving = useSaving({ rows: true });
    const one = answer();
    const two = answer();
    const again = vi.fn();
    const a = saving.run("f1", () => one.promise, { choice: "bank-2" });
    const b = saving.run("f2", () => two.promise, { choice: null });
    await saving.run("f1", again);
    expect(again).not.toHaveBeenCalled();
    expect(saving.choice("f1", "bank-1")).toBe("bank-2");
    expect(saving.choice<string | null>("f2", "bank-1")).toBeNull();
    expect(saving.choice("f3", "bank-1")).toBe("bank-1");
    one.ok();
    await a;
    expect(saving.is("f1")).toBe(false);
    expect(saving.is("f2")).toBe(true);
    expect(saving.choice("f1", "bank-1")).toBe("bank-1");
    two.ok();
    await b;
  });

  it("a row with several buttons knows which was pressed", async () => {
    const saving = useSaving({ rows: true });
    const a = answer();
    const done = saving.run("bank", () => a.promise, { button: "remove" });
    expect([saving.is("bank"), saving.is("bank", "remove"), saving.is("bank", "default")]).toEqual([true, true, false]);
    a.ok();
    await done;
    expect(saving.is("bank", "remove")).toBe(false);
  });

  it("holds a silent app update while it runs", async () => {
    const a = answer();
    const { w } = form(() => a.promise);
    const { hasUnsavedWork } = useUnsavedWork();
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(hasUnsavedWork()).toBe(true);
    a.ok();
    await flushPromises();
    expect(hasUnsavedWork()).toBe(false);
  });
});

describe("a sheet that is saving", () => {
  it("freezes its footer and ✕, ignores Escape and the backdrop, then closes as before", async () => {
    const Sheet = (await import("~/components/App/BottomSheet.vue")).default;
    const a = answer();
    const Host = defineComponent({
      components: { Sheet, AppButton },
      setup() {
        const saving = useSaving();
        const isOpen = ref(true);
        return { saving, isOpen, save: () => saving.run(() => a.promise) };
      },
      template: `<Sheet v-model:open="isOpen" title="Add" :confirm-discard="false">
        <form id="f" :ref="saving.root" @submit.prevent="save"><input id="n" /></form>
        <template #footer>
          <AppButton id="cancel" type="button" @click="isOpen = false">Cancel</AppButton>
          <AppButton id="ok" type="submit" form="f" :saving="saving.is()" saving-label="Adding…">Add</AppButton>
        </template>
      </Sheet>`,
    });
    const w = show(Host, { global: { stubs: { Icon: true, Teleport: true } } });
    await flushPromises();
    await w.get("form").trigger("submit");
    await flushPromises();

    expect(w.get("#ok").text()).toBe("Adding…");
    expect(w.get("#cancel").attributes("inert")).toBe("");
    expect(w.get('[aria-label="Close"]').attributes("inert")).toBe("");
    expect(w.get("[data-saving-live]").text()).toBe("Adding…");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await w.get(".sheet__backdrop").trigger("click");
    await flushPromises();
    expect((w.vm as any).isOpen).toBe(true);

    a.ok();
    await flushPromises();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect((w.vm as any).isOpen).toBe(false);
  });
});

describe("a dialog that is saving", () => {
  it("ignores Escape and freezes its ✕ until the answer", async () => {
    const { Dialog } = await import("~/components/ui/dialog");
    const Content = (await import("~/components/App/DialogContent.vue")).default;
    const a = answer();
    const Host = defineComponent({
      components: { StockDialog: Dialog, Content },
      setup() {
        const saving = useSaving();
        const isOpen = ref(true);
        return { saving, isOpen, save: () => saving.run(() => a.promise) };
      },
      template: `<StockDialog v-model:open="isOpen"><Content><form id="f" :ref="saving.root" @submit.prevent="save"><input id="n" /></form></Content></StockDialog>`,
    });
    const w = show(Host);
    await flushPromises();
    const $ = (q: string) => document.querySelector<HTMLElement>(q);
    const escape = async () => {
      $("#n")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await flushPromises();
    };
    $("#f")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await flushPromises();
    expect($('[data-slot="dialog-close"]')!.hasAttribute("inert")).toBe(true);
    await escape();
    expect((w.vm as any).isOpen).toBe(true);
    a.ok();
    await flushPromises();
    await escape();
    expect((w.vm as any).isOpen).toBe(false);
  });
});

describe("the buttons", () => {
  it("AppButton: its own word, no click, and usable even where `disabled` turns true", async () => {
    const click = vi.fn();
    const w = show(AppButton, { props: { saving: true, savingLabel: "Sending…" }, attrs: { disabled: true, onClick: click }, slots: { default: "Send" } });
    expect(w.text()).toBe("Sending…");
    expect(w.attributes("disabled")).toBeUndefined();
    await w.trigger("click");
    expect(click).not.toHaveBeenCalled();
    await w.setProps({ saving: false });
    expect(w.text()).toBe("Send");
    expect(w.attributes("disabled")).toBeDefined();
  });

  it("ActionButton: a label changes, a glyph spins and is named for what it does", async () => {
    const click = vi.fn();
    const label = show(ActionButton, { props: { saving: true }, attrs: { onClick: click }, slots: { default: "Remove" }, global: { stubs: { Icon: true } } });
    expect(label.text()).toBe("Saving…");
    await label.get("button").trigger("click");
    expect(click).not.toHaveBeenCalled();
    const glyph = show(ActionButton, { props: { saving: true, icon: "lucide:x", title: "Remove" }, global: { stubs: { Icon: true } } });
    expect(glyph.get("button").attributes("aria-label")).toBe("Saving…");
    expect(glyph.find(".spinner-ios").exists()).toBe(true);
  });
});
