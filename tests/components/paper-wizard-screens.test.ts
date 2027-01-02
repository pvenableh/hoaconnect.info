/** The paper wizard's screens, each empty and filled, and the sheet around them (docs/plan-contract-to-project.md §6.4). Made-up data; requests are mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { afterEach } from "vitest";
import { computed, defineComponent, h, reactive, ref } from "vue";
import { emptyPaperFacts } from "../../core/shared/projects/from-paper";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const fetched = vi.fn();
const gone = vi.fn();
let settings: object | null = null;
vi.stubGlobal("$fetch", fetched);
vi.stubGlobal("navigateTo", gone);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: vi.fn() }));
vi.stubGlobal("useDirectusItems", (name: string) => ({
  get: async () => (name === "hoa_organizations" ? { id: "o1", settings } : null),
}));
vi.mock("#core/app/composables/useProjects", () => ({
  useProjects: () => ({
    list: async () => [
      { id: "p1", title: "Roof", status: "active", team: null, parent_project: null, member_visible: true },
      { id: "p2", title: "Flashing", status: "active", team: null, parent_project: "p1", member_visible: true },
      { id: "p3", title: "Old", status: "archived" },
    ],
  }),
}));

const { usePaperWizard } = await import("../../app/components/projects/paper-wizard");
const load = async (n: string) => (await import(`../../app/components/projects/${n}.vue`)).default;
const names = ["PaperLine", "PaperMoney", "PaperWhen", "PaperVendor", "PaperFile", "PaperCheck", "PaperProject", "PaperDates", "PaperDone"];
const screens = Object.fromEntries(await Promise.all(names.map(async (n) => [`Projects${n}`, await load(n)])));
const Wizard = await load("PaperWizard");

const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const button = defineComponent({ inheritAttrs: false, props: ["saving", "savingLabel"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, p.saving ? p.savingLabel : slots.default?.()) });
const field = defineComponent({ inheritAttrs: false, props: ["modelValue"], emits: ["update:modelValue"], setup: (p, { emit, attrs }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }) });
const check = defineComponent({ inheritAttrs: false, props: ["modelValue"], emits: ["update:modelValue"], setup: (p, { emit, attrs }) => () => h("button", { ...attrs, role: "switch", "aria-checked": String(!!p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }) });
const sheet = defineComponent({ props: ["open", "dirty", "description"], setup: (p, { slots }) => () => (p.open ? h("section", { "data-dirty": String(p.dirty) }, [h("p", p.description), slots.default?.(), h("footer", slots.footer?.())]) : null) });
const sortable = defineComponent({ props: ["modelValue"], setup: (p, { slots }) => () => h("div", p.modelValue.map((element: any, index: number) => slots.item?.({ element, index }))) });
const picker = defineComponent({ name: "VendorsPicker", props: ["offer", "deferNew"], emits: ["picked", "new"], setup: () => () => h("div", { "data-testid": "picker" }) });
const components = {
  ...screens, AppBottomSheet: sheet, AppDropTarget: pass, AppButton: button, ActionButton: button, AppInput: field, DateInput: field, AppSwitch: check, Checkbox: check,
  AppSortable: sortable, Label: pass, Icon: pass, AiSpendMark: pass, VendorsPicker: picker,
};
enableAutoUnmount(afterEach);
beforeEach(() => {
  fetched.mockReset();
  gone.mockReset();
  settings = { id: "s1", reminders: null };
});

const on = (value: unknown, page: number | null = 1, words: string | null = null) => ({ value, page, words });
const facts = () => ({
  ...emptyPaperFacts(),
  kind: on("contract"), title: on("Roof repair"), vendorName: on("Acme Roofing"), price: on(10000, 3, "a total of $10,000"), startsOn: on({ on: "2099-02-01" }),
  payments: [{ label: "Deposit", amount: null, percent: 30, when: { after: { count: 30, unit: "days", from: "signing" } }, page: 3, words: null }],
});
const state = (o = {}) => reactive(usePaperWizard({ orgId: () => "o1", picksVendor: () => false, today: () => "2027-01-01", ...o }));
async function filled(o = {}) {
  const w = state(o);
  fetched.mockResolvedValueOnce({ facts: facts(), credits: 40 });
  w.choose(new File(["%PDF"], "roof.pdf", { type: "application/pdf" }));
  await w.read();
  return w;
}
const show = (name: string, props: object) => mount(screens[`Projects${name}`], { props: props as any, global: { components } });
const id = (t: string) => `[data-testid="${t}"]`;

describe("the paper", () => {
  it("asks for a file, or says to type it in", () => {
    const w = show("PaperFile", { wizard: state(), canRead: true });
    expect(w.find(id("paper-drop")).exists()).toBe(true);
    expect(w.text()).toContain("Type it in instead");
    expect(w.find(id("paper-cost")).exists()).toBe(false);
  });
  it("says what reading costs before it is read, to those who may", () => {
    const s = state();
    s.choose(new File(["%PDF"], "roof.pdf", { type: "application/pdf" }));
    expect(show("PaperFile", { wizard: s, canRead: true }).get(id("paper-cost")).text()).toMatch(/about [\d,]+ AI credits/);
    const no = show("PaperFile", { wizard: s, canRead: false });
    expect(no.find(id("paper-cost")).exists()).toBe(false);
    expect(no.text()).toContain("roof.pdf");
  });
});

describe("what it says", () => {
  const open = (wizard: any, p = {}) => show("PaperCheck", { orgId: "o1", wizard, picks: false, ...p });
  it("is a plain form when typed in, with no word of a paper", () => {
    const w = open(state());
    expect(w.find(id("paper-vendor-name")).exists()).toBe(true);
    expect(w.text()).not.toContain("Not in the paper");
    expect(w.findAll(id("paper-payment"))).toHaveLength(0);
  });
  it("says where each line was found and what is not there", async () => {
    const w = open(await filled());
    expect(w.text()).toContain("Found on page 3: “a total of $10,000”");
    expect(w.text()).toContain("Not in the paper");
    expect(w.text()).toContain("40 AI credits used");
    expect(w.get(id("paper-payment")).text()).toContain("30% of the price, $3,000");
    expect(w.get(id("paper-after")).text()).toContain("30 days after signing");
    expect(w.get(id("paper-after")).text()).toContain("Fill in the day it was signed");
  });
  it("offers the directory where it may be searched, with the paper's name, and keeps a new name for later", async () => {
    const s = await filled({ picksVendor: () => true });
    const w = open(s, { picks: true });
    const p = w.getComponent(picker);
    expect(p.props("offer")).toBe("Acme Roofing");
    p.vm.$emit("new", "Acme Roofing");
    await flushPromises();
    expect(w.get(id("paper-vendor-new")).text()).toContain("New: Acme Roofing");
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it("names the vendor it was opened from, with nothing to choose", () => {
    const fixed = { id: "v1", label: "Lift Co" };
    const w = open(state({ vendor: () => fixed }), { picks: true, fixed });
    expect(w.get(id("paper-vendor-fixed")).text()).toBe("Lift Co");
    expect(w.find(id("picker")).exists()).toBe(false);
  });
});

describe("the project", () => {
  const props = { projects: [{ id: "p1", title: "Roof", team: null, parent: null, memberVisible: true }, { id: "p2", title: "Flashing", team: null, parent: "p1", memberVisible: true }], people: [{ id: "u1", name: "Pat Diaz" }], teams: [] };
  it("starts as a new one named for the paper, with its price", async () => {
    const w = show("PaperProject", { wizard: await filled(), ...props });
    expect((w.get(id("paper-name")).element as HTMLInputElement).value).toBe("Roof repair");
    expect((w.get(id("paper-budget")).element as HTMLInputElement).value).toBe("10,000");
    expect(w.get(id("paper-status")).text()).toContain("Active");
    expect(w.find(id("paper-target")).exists()).toBe(false);
  });
  it("offers only projects that can hold a phase, and any for the paper alone", async () => {
    const s = await filled();
    const w = show("PaperProject", { wizard: s, ...props });
    await w.get(id("paper-mode-phase")).trigger("change");
    expect(w.get(id("paper-target")).text()).not.toContain("Flashing");
    await w.get(id("paper-mode-paper")).trigger("change");
    expect(w.get(id("paper-target")).text()).toContain("Flashing");
    expect(w.find(id("paper-name")).exists()).toBe(false);
    await w.get(id("paper-target")).setValue("p2");
    expect(s.target?.id).toBe("p2");
  });
  it("says so with no project to add to, and when they did not load", async () => {
    const s = state();
    s.setMode("phase");
    expect(show("PaperProject", { wizard: s, ...props, projects: [] }).find(id("paper-no-projects")).exists()).toBe(true);
    expect(show("PaperProject", { wizard: s, ...props, projects: null, projectsFailed: true }).text()).toContain("didn't load");
  });
});

describe("the dates", () => {
  const props = { remindersOn: true, isAdmin: false };
  it("says there are none, and adds one", async () => {
    const w = show("PaperDates", { wizard: state(), ...props });
    expect(w.text()).toContain("no dates yet");
    expect(w.find(id("paper-reminders")).exists()).toBe(false);
    await w.get(id("paper-date-add")).trigger("click");
    await flushPromises();
    expect(w.findAll(id("paper-date"))).toHaveLength(1);
  });
  it("lists each with its reminder, and says which cannot have one yet", async () => {
    const w = show("PaperDates", { wizard: await filled(), ...props });
    const rows = w.findAll(id("paper-date"));
    expect(rows).toHaveLength(2);
    expect(rows[0]!.get(id("paper-date-who")).text()).toContain("Whoever is in charge");
    expect(rows[1]!.get(id("paper-date-remind")).attributes("aria-checked")).toBe("false");
    await rows[0]!.get(id("paper-date-remove")).trigger("click");
    expect(w.get(id("paper-date-back")).text()).toContain("Put Back 1");
  });
  it("offers only people who can open each date, and lets go of one who no longer can", async () => {
    const people = [{ id: "uA", name: "Ada", hidden: true, staff: true }, { id: "uO", name: "Olive", hidden: false, staff: false }];
    const wizard = state({ people: () => people });
    wizard.editProject({ memberVisible: true });
    expect(wizard.canTell("start").map((p: any) => p.name)).toEqual(["Ada", "Olive"]);
    expect(wizard.canTell("payment").map((p: any) => p.name)).toEqual(["Ada"]);
    const key = wizard.addDate();
    wizard.editDate(key, { title: "Tear off", date: "2099-02-01", remind: true, remindTo: "uO" });
    const w = show("PaperDates", { wizard, ...props });
    expect((w.get(id("paper-date-who")).element as HTMLSelectElement).value).toBe("uO");
    wizard.editProject({ memberVisible: false });
    await flushPromises();
    expect(w.get(id("paper-date-who")).text()).not.toContain("Olive");
    expect(wizard.body().steps[0]!.remindTo).toBeNull();
  });
  it("offers an admin to turn reminders on, tells anyone else, and says nothing when it cannot tell", async () => {
    const wizard = await filled();
    const admin = show("PaperDates", { wizard, ...props, remindersOn: false, isAdmin: true });
    await admin.get(id("paper-reminders-on")).trigger("click");
    expect(admin.emitted("turn-on")).toHaveLength(1);
    const other = show("PaperDates", { wizard, ...props, remindersOn: false });
    expect(other.get(id("paper-reminders-off")).text()).toBe("Reminders are off for this community. An administrator can turn them on.");
    expect(other.find(id("paper-reminders-on")).exists()).toBe(false);
    for (const remindersOn of [null, true]) expect(show("PaperDates", { wizard, ...props, remindersOn }).find(id("paper-reminders-off")).exists()).toBe(false);
  });
});

describe("the sheet", () => {
  const access = (o = {}) => ({ isAdmin: computed(() => true), anyProject: computed(() => true), leadTeams: ref([]), may: computed(() => true), mayOn: () => true, picksVendor: computed(() => false), canRead: computed(() => true), ...o }) as any;
  const open = (p = {}) => mount(Wizard, { props: { open: true, orgId: "o1", access: access(), ...p } as any, global: { components } });
  const press = async (w: any, t: string) => {
    await w.get(id(t)).trigger("click");
    await flushPromises();
  };
  async function type(w: any) {
    await press(w, "paper-next");
    await w.get(id("paper-vendor-name")).setValue("Acme Roofing");
    await w.get(id("paper-kind")).setValue("contract");
    await w.get(id("paper-title")).setValue("Roof repair");
  }

  it("goes from typing to a project, and opens it", async () => {
    const w = open();
    await type(w);
    await press(w, "paper-next");
    await press(w, "paper-next");
    expect(w.text()).toContain("4 of 4 · Dates and reminders");
    fetched.mockResolvedValueOnce({ projectId: "p9", already: false, made: { vendors: 1, papers: 1, projects: 1, steps: 0 } });
    await press(w, "paper-create");
    expect(w.emitted("made")).toEqual([["p9"]]);
    expect(w.get(id("paper-done")).text()).toContain("Roof repair is ready");
    expect(w.get(id("paper-done")).text()).toContain("Acme Roofing, added to your vendors");
    await press(w, "paper-open-project");
    expect(gone).toHaveBeenCalledWith("/demo/projects/p9");
  });

  it("says what is missing by the button, and keeps its place when closed and opened", async () => {
    const w = open();
    await press(w, "paper-next");
    expect(w.find(id("paper-problem")).exists()).toBe(false);
    await press(w, "paper-next");
    expect(w.get(id("paper-problem")).text()).toBe("Say who it is from.");
    await w.get(id("paper-vendor-name")).setValue("Acme Roofing");
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    expect((w.get(id("paper-vendor-name")).element as HTMLInputElement).value).toBe("Acme Roofing");
    expect(w.get("section").attributes("data-dirty")).toBe("true");
  });

  it("says a refusal there and stays on the dates", async () => {
    const w = open();
    await type(w);
    await press(w, "paper-next");
    await press(w, "paper-next");
    fetched.mockRejectedValueOnce({ statusCode: 409, data: { data: { reason: "not_ready" } } });
    await press(w, "paper-create");
    expect(w.get(id("paper-problem")).text()).toContain("nothing was made");
    expect(w.find(id("paper-dates")).exists()).toBe(true);
    expect(w.emitted("made")).toBeUndefined();
  });

  it("offers reading only to whoever may use the assistant", async () => {
    for (const may of [true, false]) {
      const w = open({ access: access({ canRead: computed(() => may) }) });
      const input = w.get(id("paper-input"));
      Object.defineProperty(input.element, "files", { value: [new File(["%PDF"], "roof.pdf", { type: "application/pdf" })], configurable: true });
      await input.trigger("change");
      expect(w.find(id("paper-read")).exists()).toBe(may);
      expect(w.find(id("paper-next")).exists()).toBe(!may);
    }
  });

  it("tells a non-admin reminders are off only when the setting can be read", async () => {
    for (const [s, told] of [[{ id: "s1", reminders: null }, true], [{ id: "s1" }, false], [null, false]] as const) {
      settings = s;
      const w = open({ access: access({ isAdmin: computed(() => false) }) });
      await type(w);
      await press(w, "paper-next");
      await press(w, "paper-next");
      await press(w, "paper-date-add");
      await w.get(`${id("paper-date")} input:not(${id("paper-date-name")})`).setValue("2099-01-01");
      await flushPromises();
      expect(w.find(id("paper-reminders-off")).exists()).toBe(told);
    }
  });
});
