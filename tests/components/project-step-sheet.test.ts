/**
 * The step editor (app/components/projects/StepSheet.vue): what it sends when a
 * step is added or changed, what it leaves to the container (the dates of an
 * existing step), and what a person without the right to write can do (nothing).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, reactive, ref, watch } from "vue";
import AppButton from "../../app/components/App/Button.vue";
import StepSheet from "../../app/components/projects/StepSheet.vue";

const { events } = vi.hoisted(() => ({ events: {} as Record<string, any> }));
vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("#core/app/composables/useProjectEvents", async (real) => ({ ...(await real<object>()), useProjectEvents: () => events }));
vi.stubGlobal("computed", computed);
vi.stubGlobal("reactive", reactive);
vi.stubGlobal("ref", ref);
vi.stubGlobal("watch", watch);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true), prompt: vi.fn(async () => null) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

// 2026-12-10 is a Thursday; five working days end on Wednesday the 16th.
const roof = { id: "e1", title: "Roof", type: "phase", status: "active", event_date: "2026-12-10", end_date: "2026-12-16", duration_days: 5, is_milestone: false };
const paint = { id: "e2", title: "Paint", type: "phase", status: "active", depends_on: "e1", event_date: "2026-12-17", end_date: "2026-12-17", duration_days: 1, is_milestone: true };
const party = { id: "e3", title: "Party", type: "other", status: "active", event_date: "2026-12-03", end_date: "2026-12-03", duration_days: 1, is_milestone: true };
const all = [roof, paint, party];

const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-saving-scope": "" }, slots.default?.()) : null),
});
const AppInput = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("input", { value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const DateInput = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("input", { class: "date", value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppSegmentedControl = defineComponent({
  props: ["modelValue", "items"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("div", p.items.map((i: any) => h("button", { type: "button", "data-length": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});

/** What the sheet told the container, in order, mixed with the writes. */
let log: string[] = [];

function open(event: any = null, canWrite = true) {
  const w = mount(StepSheet, {
    attachTo: document.body,
    props: {
      open: true,
      projectId: "p1",
      event,
      events: all,
      canWrite,
      onChanged: () => log.push("changed"),
      onReschedule: () => log.push("reschedule"),
      "onUpdate:open": (v: boolean) => log.push(`open:${v}`),
    },
    global: {
      config: { warnHandler: () => {} },
      components: { AppBottomSheet, AppButton, AppInput, DateInput, AppSegmentedControl, Icon: { render: () => null }, NuxtLink: { render: () => null } },
    },
  });
  const submit = async () => {
    await w.find("form").trigger("submit");
    await flushPromises();
  };
  return { w, submit };
}

// The dates below are 2026's: another year's are written with the year.
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
  document.body.innerHTML = "";
  log = [];
  Object.assign(events, {
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => void log.push("update")),
    remove: vi.fn(),
    requestApproval: vi.fn(),
    decideApproval: vi.fn(),
    spawnProject: vi.fn(),
  });
});

describe("adding a step", () => {
  it("sends every field of a one-day step", async () => {
    const { w, submit } = open();
    await w.find("#step-name").setValue(" Inspect ");
    await w.find(".date").setValue("2026-12-21");
    await submit();
    expect(events.create).toHaveBeenCalledWith("p1", {
      title: "Inspect", type: "phase", depends_on: null, event_date: "2026-12-21", duration_days: 1, is_milestone: true,
    });
    expect(log).toEqual(["changed", "open:false"]);
  });

  it("sends a several-day step, saying when it ends, and allows no date", async () => {
    const { w, submit } = open();
    await w.find("#step-name").setValue("Permit");
    expect(w.text()).toContain("You can add a date later.");
    await w.find('[data-length="several"]').trigger("click");
    await w.find(".date").setValue("2026-12-17");
    expect(w.text()).toContain("Ends Dec 23");
    await w.find(".date").setValue("");
    await w.find("#step-kind").setValue("inspection");
    await submit();
    expect(events.create).toHaveBeenCalledWith("p1", {
      title: "Permit", type: "inspection", depends_on: null, event_date: null, duration_days: 5, is_milestone: false,
    });
  });

  it("starts after the step it comes after, and says so", async () => {
    const { w } = open();
    await w.find("#step-after").setValue("e1");
    expect((w.find(".date").element as HTMLInputElement).value).toBe("2026-12-17");
    expect(w.text()).toContain('Start moved to Dec 17, after "Roof" ends.');
  });
});

describe("editing a step", () => {
  it("sends only the new name, and moves no dates", async () => {
    const { w, submit } = open(roof);
    await w.find("#step-name").setValue("New roof");
    await submit();
    expect(events.update).toHaveBeenCalledWith("e1", { title: "New roof" });
    expect(log).toEqual(["update", "changed", "open:false"]);
  });

  it("leaves a changed date to the container, after the other fields are saved", async () => {
    const { w, submit } = open(roof);
    await w.find("#step-name").setValue("New roof");
    await w.find(".date").setValue("2026-12-14");
    await submit();
    expect(log).toEqual(["update", "changed", "reschedule", "open:false"]);
    expect(w.emitted("reschedule")).toEqual([["e1", { start: "2026-12-14", duration: 5 }]]);
  });

  it("saves a cleared date itself", async () => {
    const { w, submit } = open(roof);
    await w.find(".date").setValue("");
    await submit();
    expect(events.update).toHaveBeenCalledWith("e1", { event_date: null, duration_days: null });
    expect(w.emitted("reschedule")).toBeUndefined();
  });

  it("does not offer a step that is already waiting on this one", () => {
    const { w } = open(roof);
    expect(w.findAll("#step-after option").map((o) => o.text())).toEqual(["Nothing, it starts on its own", "Party"]);
  });

  it("keeps what is typed when the same step is read again", async () => {
    const { w } = open(roof);
    await w.find("#step-name").setValue("Half typed");
    await w.setProps({ event: { ...roof } });
    expect((w.find("#step-name").element as HTMLInputElement).value).toBe("Half typed");
  });

  it("writes once for two presses", async () => {
    const { w } = open(roof);
    await w.find("#step-name").setValue("New roof");
    const form = w.find("form");
    form.trigger("submit");
    form.trigger("submit");
    await flushPromises();
    expect(events.update).toHaveBeenCalledTimes(1);
  });

  it("stays open with what was typed when the save is refused", async () => {
    events.update.mockRejectedValue(new Error("no"));
    const { w, submit } = open(roof);
    await w.find("#step-name").setValue("New roof");
    await w.find(".date").setValue("2026-12-14");
    await submit();
    expect(log).toEqual([]);
    expect((w.find("#step-name").element as HTMLInputElement).value).toBe("New roof");
  });
});

describe("without the right to write", () => {
  it("shows the facts and offers nothing to press", () => {
    const { w } = open({ ...paint, approval: "rejected", approval_note: "Wrong color" }, false);
    expect(w.text()).toContain("Paint");
    expect(w.text()).toContain("Roof");
    expect(w.text()).toContain("Wrong color");
    expect(w.findAll("button, input, select")).toHaveLength(0);
  });
});
