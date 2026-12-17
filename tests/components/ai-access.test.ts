/**
 * Settings › Features, "Who can use the assistant" (docs/plan-ai-access.md §4
 * P3): a chip saves one surface and the reach line follows it; a locked or off
 * surface has no controls; admins have no override; the sheet offers only what
 * a person's role can hold.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch } from "vue";
import { aiPersonOf, type AiPerson } from "#core/shared/ai/people";
import { groupsForSurface, normalizePolicy } from "#core/shared/ai/access";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

import AiAccess from "../../app/components/Settings/AiAccess.vue";

const box = (tag = "div") => defineComponent({ setup: (_, { slots }) => () => h(tag, [slots.default?.(), slots.footer?.()]) });
const button = defineComponent({
  props: { pressed: { type: Boolean, default: undefined }, title: String, disabled: Boolean },
  setup: (p, { slots }) => () =>
    h("button", { type: "button", "aria-pressed": p.pressed === undefined ? undefined : String(p.pressed), "aria-label": p.title, disabled: p.disabled }, slots.default?.()),
});
const Segmented = defineComponent({
  props: { modelValue: String, items: Array, label: String },
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h(
      "div",
      (p.items as { value: string; label: string }[]).map((i) =>
        h("button", { type: "button", "data-choice": i.value, "aria-pressed": String(i.value === p.modelValue), onClick: () => emit("update:modelValue", i.value) }, i.label),
      ),
    ),
});
const Input = defineComponent({
  props: { modelValue: String },
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("input", { value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const Sheet = defineComponent({
  props: { open: Boolean, title: String },
  setup: (p, { slots }) => () => (p.open ? h("div", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Switch = defineComponent({
  props: { modelValue: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () => h("button", { ...attrs, type: "button", "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const stubs = {
  AppSwitch: Switch,
  AppGroupedList: box("ul"),
  AppButton: button,
  ActionButton: button,
  AppSegmentedControl: Segmented,
  AppInput: Input,
  AppBottomSheet: Sheet,
};

const person = (id: string, over: { board?: boolean; admin?: boolean; residency?: "owner" | "tenant"; override?: object } = {}): AiPerson =>
  aiPersonOf(
    id,
    `${id} Person`,
    over.residency === "tenant" ? "Tenant" : "Owner",
    {
      context: {
        membershipId: id,
        active: true,
        residency: over.residency ?? "owner",
        hats: { admin: !!over.admin, board: !!over.board, manager: false },
      } as any,
      actors: [...(over.admin ? (["admin"] as const) : []), "member", ...(over.board ? (["board_president"] as const) : [])],
    },
    over.override ?? null,
  );

const people = [person("admin", { admin: true }), person("pres", { board: true }), person("owner"), person("tenant", { residency: "tenant" })];
const view = () => ({ policy: normalizePolicy(null), counts: { officers: 1, board: 1, management: 0, owners: 3, tenants: 1, everyone: 4 }, people });

const mountIt = async (props: { modules?: Record<string, unknown>; locks?: Record<string, { reason: string }> } = {}) => {
  const w = mount(AiAccess, { props: { orgId: "o1", modules: {}, locks: {}, ...props }, global: { stubs } });
  await flushPromises();
  return w;
};
type W = Awaited<ReturnType<typeof mountIt>>;
const surface = (w: W, key: string) => w.find(`[data-surface="${key}"]`);
const row = (w: W, id: string) => w.find(`[data-person="${id}"]`);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, opts?: any) => {
    if (opts?.method !== "PATCH") return view();
    if (url.startsWith("/api/org/members/")) return { person: { ...person("owner"), override: opts.body.override ?? {} } };
    return { policy: view().policy };
  });
});

describe("Who can use the assistant", () => {
  it("has a row per surface, offering only the groups that can hold it", async () => {
    const w = await mountIt();
    for (const s of ["ask", "assistant", "draft", "notices", "director"] as const) {
      expect(surface(w, s).findAll("[data-group]").map((b) => b.attributes("data-group")), s).toEqual(groupsForSurface(s));
    }
    expect(surface(w, "assistant").find("[data-group=owners]").exists()).toBe(false);
    expect(surface(w, "ask").find("[data-reach]").text()).toBe("Reaches 4 people");
    // Admin and president by default.
    expect(surface(w, "draft").find("[data-reach]").text()).toBe("Reaches 2 people");
  });

  it("a chip saves that one surface and the reach follows it", async () => {
    const w = await mountIt();
    const everyone = surface(w, "ask").find("[data-group=everyone]");
    expect(everyone.attributes("aria-pressed")).toBe("true");
    await everyone.trigger("click");
    await surface(w, "ask").find("[data-group=tenants]").trigger("click");
    await flushPromises();
    expect(surface(w, "ask").find("[data-reach]").text()).toBe("Reaches 2 people");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/org/ai-access", { method: "PATCH", body: { orgId: "o1", audiences: { ask: ["tenants"] } } });
    expect(row(w, "owner").find("[data-ai-cannot]").text()).toContain("Ask the HOA (not in a chosen group)");
    expect(row(w, "tenant").find("[data-ai-can]").text()).toContain("Ask the HOA (Tenants)");
  });

  it("a locked or off surface shows its state and no controls", async () => {
    const w = await mountIt({ modules: { ai_draft: false }, locks: { ai_director: { reason: "Not in your plan" } } });
    expect(surface(w, "draft").find("[data-surface-state]").text()).toContain("Off");
    expect(surface(w, "director").find("[data-surface-state]").text()).toContain("Not in your plan");
    for (const s of ["draft", "director"]) expect(surface(w, s).findAll("button"), s).toHaveLength(0);
    expect(surface(w, "ask").findAll("button").length).toBeGreaterThan(0);
  });

  it("offers no override on an admin, and searches people", async () => {
    const w = await mountIt();
    expect(row(w, "admin").find("[data-person-change]").exists()).toBe(false);
    expect(row(w, "admin").text()).toContain("(admin)");
    expect(row(w, "owner").find("[data-person-change]").exists()).toBe(true);
    await w.find("[data-testid=ai-access-search]").setValue("tenant");
    expect(w.findAll("[data-person]").map((p) => p.attributes("data-person"))).toEqual(["tenant"]);
  });

  it("an override offers only what the role can hold, and saves it", async () => {
    const w = await mountIt();
    await row(w, "owner").find("[data-person-change]").trigger("click");
    const sheet = w.find("[data-testid=ai-access-sheet]");
    expect(sheet.findAll("[data-override-row]").map((r) => r.attributes("data-override-row"))).toEqual(["*", "ask"]);
    await sheet.find('[data-override-row="ask"] [data-choice=deny]').trigger("click");
    await w.find("[data-testid=ai-access-save]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/org/members/owner/ai-access", { method: "PATCH", body: { orgId: "o1", override: { ask: "deny" } } });
    expect(row(w, "owner").find("[data-ai-cannot]").text()).toContain("Ask the HOA (blocked for them)");
    expect(row(w, "owner").text()).toContain("Has an override");
  });

  it("an admin turns the community's memory off, and a non-admin is not offered the switch", async () => {
    const memories = (canSwitchCommunity: boolean, community = true) => ({ managementReads: true, switches: { community, person: true }, canSwitchCommunity, board: [], mine: [] });
    fetchMock.mockImplementation(async (url: string, opts?: any) => {
      if (url === "/api/ai/memories") return memories(true);
      if (url === "/api/ai/memories/settings") return { switches: { community: opts.body.community, person: true } };
      return opts?.method !== "PATCH" ? view() : { policy: view().policy };
    });
    const w = await mountIt();
    const toggle = w.find("[data-memory-community]");
    expect(toggle.attributes("aria-checked")).toBe("true");
    await toggle.trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/memories/settings", { method: "PATCH", body: { orgId: "o1", community: false } });
    expect(w.find("[data-memory-community]").attributes("aria-checked")).toBe("false");

    fetchMock.mockImplementation(async (url: string) => (url === "/api/ai/memories" ? memories(false) : view()));
    const other = await mountIt();
    expect(other.find("[data-testid=ai-access-memory]").exists()).toBe(false);
  });

  it("renders nothing for someone the route refuses", async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error("no"), { statusCode: 403 }));
    const w = await mountIt();
    expect(w.find("[data-testid=ai-access]").exists()).toBe(false);
  });
});
