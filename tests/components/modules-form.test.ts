/**
 * Setup › Features (calm shell P3c): every switch has a row, a locked row shows
 * its reason and a disabled switch, children sit under the Assistant, and there
 * is no Save button. Each switch saves alone through PATCH /api/hoa/modules/:key.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";
import { ALL_MODULE_KEYS, MODULE_GROUPS } from "#core/app/composables/useModules";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("MODULE_GROUPS", MODULE_GROUPS);
const reloadAccess = vi.fn(async () => {});
vi.stubGlobal("useAiAccess", () => ({ reload: reloadAccess }));
const toastError = vi.fn();
vi.mock("vue-sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));
vi.mock("~/components/Settings/AiAccess.vue", () => ({ default: { name: "SettingsAiAccess", render: () => null } }));
vi.mock("~/components/Finance/LevelPicker.vue", () => ({ default: { name: "FinanceLevelPicker", render: () => null } }));

const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

import ModulesForm from "../../app/components/Settings/ModulesForm.vue";

const box = (tag = "div") => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) });
const Switch = defineComponent({
  props: { modelValue: Boolean, disabled: Boolean, id: String },
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("button", { type: "button", role: "switch", id: p.id, "aria-checked": String(p.modelValue), disabled: p.disabled, onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const stubs = { AppGroupedList: box("ul"), Label: box("label"), AppSwitch: Switch, FinanceLevelPicker: box() };

let features: { modules: Record<string, unknown>; locks: Record<string, unknown> };
const mountForm = async (modules: Record<string, unknown> = {}) => {
  const w = mount(ModulesForm, { props: { organization: { id: "o1", modules } as any }, global: { stubs } });
  await flushPromises();
  return w;
};
const row = (w: ReturnType<typeof mount>, key: string) => w.find(`[data-feature-row="${key}"]`);

beforeEach(() => {
  toastError.mockReset();
  features = { modules: {}, locks: {} };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, opts?: any) => {
    if (url === "/api/hoa/features") return features;
    const key = url.split("/").pop()!;
    return { modules: { ...features.modules, [key]: opts.body.enabled } };
  });
});

describe("Features page", () => {
  it("has a row for every key in ALL_MODULE_KEYS, including the five AI keys and projects", async () => {
    const w = await mountForm();
    for (const k of ALL_MODULE_KEYS) expect(row(w, k).exists(), k).toBe(true);
    for (const k of ["ai", "ai_ask", "ai_draft", "ai_notices", "ai_director", "projects"]) expect(ALL_MODULE_KEYS).toContain(k);
  });

  it("files Projects in its own Work group, not Community (spec §7 Q9)", () => {
    const groupOf = (k: string) => MODULE_GROUPS.find((g) => g.modules.some((m) => m.key === k))?.label;
    expect(groupOf("projects")).toBe("Work");
    expect(groupOf("polls")).toBe("Community");
  });

  it("draws each group as a headed grouped list, not a card", async () => {
    const w = await mountForm();
    expect(w.find("[data-testid=modules-settings]").exists()).toBe(true);
    for (const g of MODULE_GROUPS) expect(w.findAll("h2").map((x) => x.text())).toContain(g.label);
    expect(w.findAll("ul").length).toBe(MODULE_GROUPS.length);
    expect(row(w, "polls").element.closest("li")).not.toBeNull();
  });

  it("has no Save button", async () => {
    const w = await mountForm();
    expect(w.text()).not.toMatch(/save/i);
    expect(w.findAll("button").every((b) => b.attributes("role") === "switch")).toBe(true);
  });

  it("indents the four AI children under the Assistant row", async () => {
    const w = await mountForm();
    for (const k of ["ai_ask", "ai_draft", "ai_notices", "ai_director"]) expect(row(w, k).classes(), k).toContain("pl-6");
    expect(row(w, "ai").classes()).not.toContain("pl-6");
  });

  it("shows a locked row with its reason and a disabled, off switch", async () => {
    features = { modules: {}, locks: { polls: { reason: "Not in your plan", locked_at: "2026-12-06T00:00:00Z" } } };
    const w = await mountForm();
    const r = row(w, "polls");
    expect(r.text()).toContain("Not in your plan");
    const sw = r.find("[role=switch]");
    expect(sw.attributes("disabled")).toBeDefined();
    expect(sw.attributes("aria-checked")).toBe("false");
    expect(row(w, "meetings").find("[role=switch]").attributes("disabled")).toBeUndefined();
  });

  it("a locked Assistant locks its children and carries the reason", async () => {
    features = { modules: {}, locks: { ai: { reason: "Not in your plan", locked_at: "x" } } };
    const w = await mountForm();
    for (const k of ["ai", "ai_ask", "ai_director"]) {
      expect(row(w, k).text(), k).toContain("Not in your plan");
      expect(row(w, k).find("[role=switch]").attributes("disabled"), k).toBeDefined();
    }
  });

  it("dims children while the Assistant is off, keeping their own choice", async () => {
    const w = await mountForm({ ai: false, ai_draft: false });
    expect(row(w, "ai_ask").classes()).toContain("opacity-60");
    expect(row(w, "ai_ask").find("[role=switch]").attributes("aria-checked")).toBe("true");
    expect(row(w, "ai_draft").find("[role=switch]").attributes("aria-checked")).toBe("false");
    expect(row(w, "ai_ask").find("[role=switch]").attributes("disabled")).toBeUndefined();
  });

  it("saves one switch alone with PATCH /api/hoa/modules/:key", async () => {
    const w = await mountForm({ feed: false });
    await row(w, "polls").find("[role=switch]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/hoa/modules/polls", { method: "PATCH", body: { orgId: "o1", enabled: false } });
    expect(row(w, "polls").find("[role=switch]").attributes("aria-checked")).toBe("false");
    expect(w.emitted("updated")?.at(-1)?.[0]).toMatchObject({ modules: { polls: false } });
  });

  it("puts the switch back and says why when the server refuses", async () => {
    const w = await mountForm();
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/hoa/features") return features;
      throw Object.assign(new Error("Feature locked"), { statusCode: 403, data: { data: { state: "locked", reason: "Not in your plan" } } });
    });
    await row(w, "polls").find("[role=switch]").trigger("click");
    await flushPromises();
    expect(row(w, "polls").find("[role=switch]").attributes("aria-checked")).toBe("true");
    expect(toastError).toHaveBeenCalledWith("Not in your plan");
  });
});
