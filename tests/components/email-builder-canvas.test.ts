/** EmailBuilder/Root: opens the canvas it is given, and hands back the blocks with the MJML as they change. */
import { describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { toRef } from "vue";
import { useEmailBuilder } from "#core/app/composables/useEmailBuilder";

vi.stubGlobal("toRef", toRef);
vi.stubGlobal("onMounted", (fn: () => void) => fn());
vi.stubGlobal("useEmailBuilder", useEmailBuilder);
vi.stubGlobal("useAiAccess", () => ({ can: () => false }));
vi.stubGlobal("$fetch", async () => ({ library: {} }));
const { default: Root } = await import("../../app/components/EmailBuilder/Root.vue");

const block = {
  id: "b1",
  name: "Hero",
  slug: "hero",
  category: "hero",
  mjml_source: "<mj-text>{{{title}}}</mj-text>",
  variables_schema: null,
};
const canvas = { version: 1 as const, backgroundColor: "#ffffff", blocks: [{ block, variables: { title: "Pool" } }] };

const mountRoot = (props: Record<string, unknown>) =>
  shallowMount(Root as any, {
    props: { orgId: "org", ...props },
    global: {
      stubs: {
        EmailBuilderCanvas: { name: "CanvasStub", props: ["blocks"], template: "<div />" },
        EmailBuilderSidebar: true,
        AppButton: true,
        Icon: true,
      },
    },
  });

describe("EmailBuilder/Root", () => {
  it("shows the stored blocks and changes nothing by opening them", async () => {
    const w = mountRoot({ canvas, mjml: "<mjml>stored</mjml>" });
    await flushPromises();
    const blocks = w.findComponent({ name: "CanvasStub" }).props("blocks");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ blockId: "b1", variables: { title: "Pool" } });
    expect(w.emitted()).not.toHaveProperty("update:mjml");
    expect(w.emitted()).not.toHaveProperty("update:canvas");
  });

  it("emits the MJML and the canvas together on an edit, and empties both when cleared", async () => {
    const w = mountRoot({ canvas, mjml: "x" });
    const stub = w.findComponent({ name: "CanvasStub" });
    const id = stub.props("blocks")[0].instanceId;
    stub.vm.$emit("update-vars", { id, vars: { title: "Gym" } });
    await flushPromises();
    expect(w.emitted("update:mjml")!.at(-1)![0]).toContain("<mj-text>Gym</mj-text>");
    expect((w.emitted("update:canvas")!.at(-1)![0] as any).blocks[0].variables).toEqual({ title: "Gym" });
    stub.vm.$emit("remove", id);
    await flushPromises();
    expect(w.emitted("update:mjml")!.at(-1)![0]).toBe("");
    expect(w.emitted("update:canvas")!.at(-1)![0]).toBeNull();
  });
});
