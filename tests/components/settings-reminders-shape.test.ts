/**
 * Organization › Reminders in the settings shape (docs/plan-ux-rollout.md
 * W12.1, 2.9 Settings): the send time, each reminder and the preview open a
 * sheet; the next-24-hours check runs from its row into a sheet. A sheet opens
 * on what is on file, and its Save is the same reminders PUT as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

const { default: RemindersSettingsForm } = await import("../../app/components/Settings/RemindersSettingsForm.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "button", "icon", "trailing", "status", "statusLabel"],
  setup: (p, { attrs }) => () => h("button", { type: "button", ...attrs }, [h("span", p.title), " · ", h("span", p.meta), " · ", p.trailing]),
});
const Sheet = defineComponent({
  props: ["open", "title", "size"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const Switch = defineComponent({
  inheritAttrs: false,
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("button", { type: "button", role: "switch", "data-testid": attrs["data-testid"], "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = {
  AppGroupedList: pass("ul"),
  AppGroupedRow: Row,
  AppBottomSheet: Sheet,
  AppSwitch: Switch,
  AppButton: Button,
  AppInput: pass("input"),
  Checkbox: pass("span"),
  Label: pass("label"),
  Icon: pass("i"),
};

const ORG = { id: "o1", timezone: "America/New_York" };
const mountForm = (reminders: Record<string, unknown> | null = null) =>
  mount(RemindersSettingsForm, { props: { organization: ORG as any, settings: { reminders } as any }, global: { stubs } });

beforeEach(() => fetchMock.mockReset());

describe("Organization › Reminders", () => {
  it("is grouped rows with no cards: the send time, one row per reminder, the preview and the check", async () => {
    const w = mountForm();
    expect(w.find("[data-testid=reminders-row-clock]").text()).toContain("9:00 am · Eastern");
    expect(w.find("[data-testid=reminders-row-dues]").text()).toContain("Off");
    expect(w.find("[data-testid=reminders-row-preview]").exists()).toBe(true);
    expect(w.find("[data-testid=reminders-dry-run-button]").exists()).toBe(true);
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("a reminder's sheet turns it on and saves the same PUT, then closes", async () => {
    fetchMock.mockResolvedValue({ reminders: { rules: { dues: { enabled: true } } }, timezone: "America/New_York" });
    const w = mountForm();
    await w.find("[data-testid=reminders-row-dues]").trigger("click");
    expect(w.find("[data-sheet=Dues]").exists()).toBe(true);
    const save = () => w.find("[data-testid=reminders-save]");
    expect(save().attributes("disabled")).toBeDefined();
    await w.find("[data-testid=reminder-toggle-dues]").trigger("click");
    expect(save().attributes("disabled")).toBeUndefined();
    await w.find("form#reminders-form").trigger("submit");
    await flushPromises();
    const [url, opts] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/org/reminders/settings");
    expect(opts.method).toBe("PUT");
    expect(opts.body.orgId).toBe("o1");
    expect(opts.body.rules.dues.enabled).toBe(true);
    expect(opts.body.rules.meeting.enabled).toBe(false);
    expect(w.emitted("updated")).toHaveLength(1);
    expect(w.find("[data-sheet]").exists()).toBe(false);
  });

  it("a cancelled edit never rides along: the next sheet opens on what is on file", async () => {
    const w = mountForm();
    await w.find("[data-testid=reminders-row-dues]").trigger("click");
    await w.find("[data-testid=reminder-toggle-dues]").trigger("click");
    await w.findAll("[data-sheet] button").find((b) => b.text() === "Cancel")!.trigger("click");
    await w.find("[data-testid=reminders-row-meeting]").trigger("click");
    await w.find("[data-testid=reminder-toggle-meeting]").trigger("click");
    fetchMock.mockResolvedValue({ reminders: {}, timezone: "America/New_York" });
    await w.find("form#reminders-form").trigger("submit");
    await flushPromises();
    const body = fetchMock.mock.calls[0]![1].body;
    expect(body.rules.meeting.enabled).toBe(true);
    expect(body.rules.dues.enabled).toBe(false);
  });

  it("the next-24-hours check opens its result in a sheet and sends nothing", async () => {
    fetchMock.mockResolvedValue({ headline: "Nothing goes out", notifications: [], total: 0, unreachable: [], off: [], localTime: "12:00" });
    const w = mountForm();
    await w.find("[data-testid=reminders-dry-run-button]").trigger("click");
    await flushPromises();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/org/reminders/dry-run");
    expect(w.find("[data-testid=reminders-dry-headline]").text()).toBe("Nothing goes out");
  });
});
