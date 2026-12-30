/** EmailBuilder/VariableEditor: every field's edit reaches the block, however fast the next field is typed. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { useDebounceFn } from "@vueuse/core";
import { defineComponent, h } from "vue";

vi.stubGlobal("useDebounceFn", useDebounceFn);
const { default: VariableEditor } = await import("../../app/components/EmailBuilder/VariableEditor.vue");

const AppInput = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup:
    (p, { emit }) =>
    () =>
      h("input", { value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const block = {
  id: "b1",
  name: "Hero",
  category: "hero",
  mjml_source: "<mj-text>{{{title}}}{{{body}}}</mj-text>",
  variables_schema: [
    { key: "title", label: "Title", type: "text" },
    { key: "body", label: "Body", type: "html" },
  ],
};
const onUpdate = vi.fn();
const mountEditor = () =>
  mount(VariableEditor as any, {
    props: { block, variables: { title: "", body: "" }, onUpdate },
    global: { stubs: { AppInput, Label: true, Icon: true } },
  });

describe("EmailBuilder/VariableEditor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    onUpdate.mockClear();
  });
  afterEach(() => void vi.useRealTimers());

  it("keeps the first field's edit when a second field is typed straight after", async () => {
    const w = mountEditor();
    await w.find("input").setValue("Pool closed");
    await w.find("textarea").setValue("Until Friday");
    await vi.advanceTimersByTimeAsync(1000);
    const seen = Object.fromEntries(onUpdate.mock.calls as Array<[string, string]>);
    expect(seen).toEqual({ title: "Pool closed", body: "Until Friday" });
  });

  it("keeps an edit when the panel closes straight after", async () => {
    const w = mountEditor();
    await w.find("input").setValue("Pool closed");
    w.unmount();
    await vi.advanceTimersByTimeAsync(1000);
    expect(onUpdate.mock.calls).toEqual([["title", "Pool closed"]]);
  });
});
