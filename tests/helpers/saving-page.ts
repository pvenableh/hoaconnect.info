/**
 * Mounts a whole page or panel for the saving tests (docs/spec-saving-state.md)
 * with the real AppButton, and gives the test its setup state, so a form can be
 * filled without walking every menu to it.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, Suspense, type Component } from "vue";
import AppButton from "../../app/components/App/Button.vue";

const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  emits: ["update:open"],
  setup: (p, { slots }) => () =>
    p.open
      ? h("section", { class: "sheet", "data-title": p.title, "data-saving-scope": "" }, [slots.default?.(), slots.footer?.()])
      : null,
});

/** A stub that keeps its attributes and draws its default slot. */
export const pass = (tag = "div") =>
  defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });

export async function openScreen(screen: Component, props: Record<string, unknown> = {}, stubs: Record<string, any> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(screen, props) }) }), {
    attachTo: document.body,
    shallow: true,
    global: {
      config: { warnHandler: () => {} },
      stubs: { Suspense: false, AppBottomSheet, AppButton, Button: false, Primitive: false, [(screen as any).__name]: false, ...stubs },
      renderStubDefaultSlot: true,
    },
  });
  await flushPromises();
  const inner = w.findComponent(screen);
  return { w, inner, state: (inner.vm as any).$.setupState as Record<string, any> };
}

/** A write that stays in flight until `go()`. */
export function gate<T>(value: T) {
  let go!: () => void;
  let fail!: (e: unknown) => void;
  const wait = new Promise<T>((yes, no) => ((go = () => yes(value)), (fail = no)));
  return { wait, go, fail };
}
