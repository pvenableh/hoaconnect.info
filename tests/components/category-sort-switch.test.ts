/**
 * "Sort documents by date" in the category editor: the switch shows the saved
 * value, and a change is kept and saved. It was given `:checked`, which the
 * switch (`model-value`) ignores.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick, ref, resolveComponent, useTemplateRef } from "vue";
import { openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const update = vi.fn(async (_id: string, _d: any): Promise<any> => ({}));
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useTemplateRef", useTemplateRef);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []), create: vi.fn(), update, remove: vi.fn() }));
vi.stubGlobal("useAsyncData", async (_k: unknown, fn: () => Promise<unknown>) => {
  const data = ref(await fn());
  return { data, refresh: async () => void (data.value = await fn()) };
});

const { default: CategoryManager } = await import("../../app/components/Documents/CategoryManager.vue");
const { default: AppSwitch } = await import("../../app/components/App/Switch.vue");
const { Switch } = await import("../../app/components/ui/switch");

const category = (sort_by_date: boolean) => ({
  id: "c1",
  name: "Minutes",
  slug: "minutes",
  description: "",
  icon: "heroicons:folder",
  sort_by_date,
});

async function openEditor(sorted: boolean) {
  const screen = await openScreen(
    CategoryManager,
    {},
    { AppSwitch, AppHapticTick: false, Switch: false, SwitchRoot: false, SwitchThumb: false, Primitive: false }
  );
  screen.state.openEditDialog(category(sorted));
  await nextTick();
  await flushPromises();
  return screen;
}

beforeEach(() => update.mockClear());

describe("Sort documents by date switch", () => {
  it("shows the saved value", async () => {
    const on = await openEditor(true);
    expect(on.w.get("#sort-by-date").attributes("aria-checked")).toBe("true");
    on.w.unmount();
    const off = await openEditor(false);
    expect(off.w.get("#sort-by-date").attributes("aria-checked")).toBe("false");
  });

  it("keeps a change and saves it", async () => {
    const { w, state } = await openEditor(false);
    await w.get("#sort-by-date").trigger("click");
    await nextTick();
    expect(state.formData.sort_by_date).toBe(true);
    expect(w.get("#sort-by-date").attributes("aria-checked")).toBe("true");
    await state.saveCategory();
    expect(update.mock.calls[0]![1].sort_by_date).toBe(true);
  });
});
