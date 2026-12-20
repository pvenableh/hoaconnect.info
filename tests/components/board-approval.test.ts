/**
 * The board approval panel on a closed decision, and the hand-off sheet that
 * starts its project (docs/spec-decision-track.md, slice 1). Every state the
 * panel draws comes from `GET /api/org/board-approvals`; these tests give it
 * that answer and look at what a board member would see and press.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

import BoardApproval from "../../app/components/decisions/BoardApproval.vue";
import ProjectHandoffSheet from "../../app/components/decisions/ProjectHandoffSheet.vue";

const passthrough = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({
  inheritAttrs: false,
  props: { saving: Boolean, disabled: Boolean, variant: String, size: String, type: { type: String, default: "button" } },
  setup: (p, { slots, attrs }) => () => h("button", { ...attrs, type: p.type, disabled: p.disabled || undefined }, slots.default?.()),
});
const AppTextarea = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("textarea", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
});
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
});
const AppSegmentedControl = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "items"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("div", attrs, (p.items as any[]).map((i) => h("button", { type: "button", "data-answer": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});
const Select = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (_, { slots, emit }) => () => h("div", { "data-testid": "select", onPick: (e: any) => emit("update:modelValue", e.detail) }, slots.default?.()),
});
const AppStatusDot = defineComponent({ inheritAttrs: false, props: ["tone", "label"], setup: (p, { attrs }) => () => h("span", { ...attrs, "data-tone": p.tone }, p.label) });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const Checkbox = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("input", { type: "checkbox", checked: p.modelValue, onChange: (e: any) => emit("update:modelValue", e.target.checked) }),
});
const AppBottomSheet = defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => (p.open ? h("section", [h("h2", p.title), slots.default?.()]) : null) });
const Sheet = defineComponent({ props: ["open", "approvalId"], setup: (p) => () => h("div", { "data-testid": "handoff-sheet", "data-open": String(p.open) }) });

const components = {
  AppButton,
  AppTextarea,
  AppInput,
  AppSegmentedControl,
  Select,
  AppSelectTrigger: passthrough("div"),
  AppSelectContent: passthrough("div"),
  SelectItem: passthrough("div"),
  SelectValue: passthrough("span"),
  AppStatusDot,
  NuxtLink,
  Icon: passthrough("i"),
  Checkbox,
  AppBottomSheet,
  DecisionsProjectHandoffSheet: Sheet,
};

const options = [
  { key: "a", label: "Hotel Chic Dark", cost: 18400, motion: "Approve Option 1, Hotel Chic Dark, at $18,400, as chosen by the owners" },
  { key: "b", label: "Coastal Light", cost: 16200, motion: "Approve Option 2, Coastal Light, at $16,200, as chosen by the owners" },
];
const decision = (over: Record<string, unknown> = {}) => ({ closed: true, outcome: "chosen", sentence: "Hotel Chic Dark was chosen, 14 to 9.", chosenKey: "a", options, ...over });
const approval = (over: Record<string, unknown> = {}) => ({
  id: "ap1",
  motion: "Approve Option 1, Hotel Chic Dark, at $18,400, as chosen by the owners",
  method: "sign_off",
  status: "pending",
  optionLabel: "Hotel Chic Dark",
  optionCost: 18400,
  yes: 0,
  no: 0,
  abstain: 0,
  note: null,
  decidedAt: null,
  decidedByName: null,
  decision: { id: "p1", title: "Lobby" },
  idea: null,
  meeting: null,
  project: null,
  ...over,
});
const can = (over: Record<string, unknown> = {}) => ({ decide: true, startProject: false, projectWrite: true, ...over });

let api: Record<string, ReturnType<typeof vi.fn>>;
let confirm: ReturnType<typeof vi.fn>;
let navigateToOrg: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  api = { forDecision: vi.fn(), send: vi.fn(), decide: vi.fn(), projectDraft: vi.fn(), startProject: vi.fn() };
  confirm = vi.fn(async () => true);
  navigateToOrg = vi.fn(async () => {});
  vi.stubGlobal("useBoardApprovals", () => api);
  vi.stubGlobal("useConfirm", () => ({ confirm }));
  vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg }));
});

async function panel(read: unknown) {
  if (read instanceof Error) api.forDecision.mockRejectedValue(read);
  else api.forDecision.mockResolvedValue(read);
  const w = mount(BoardApproval, { props: { pollId: "p1" }, global: { components } });
  await flushPromises();
  return w;
}
const testid = (id: string) => `[data-testid=${id}]`;

describe("the board approval panel", () => {
  it("is not drawn when the route refuses the caller, or the decision is still open", async () => {
    expect((await panel(Object.assign(new Error("no"), { statusCode: 403 }))).find(testid("board-approval")).exists()).toBe(false);
    expect((await panel({ approval: null, decision: decision({ closed: false }), can: can() })).find(testid("board-approval")).exists()).toBe(false);
  });

  it("chosen, not sent: the motion filled in and editable, and Send to the board", async () => {
    const w = await panel({ approval: null, decision: decision(), can: can() });
    // The Result card just above already says it.
    expect(w.find(testid("board-approval-outcome")).exists()).toBe(false);
    const motion = w.get(testid("board-approval-motion"));
    expect((motion.element as HTMLTextAreaElement).value).toBe(options[0].motion);
    await motion.setValue("Approve the Hotel Chic Dark lobby at $18,400");
    api.send.mockResolvedValue({ approval: approval({ motion: "Approve the Hotel Chic Dark lobby at $18,400" }), created: true });
    await w.get(testid("board-approval-send")).trigger("submit");
    await flushPromises();
    expect(api.send).toHaveBeenCalledWith("p1", { motion: "Approve the Hotel Chic Dark lobby at $18,400" });
    expect(w.get(testid("board-approval-motion-text")).text()).toBe("Approve the Hotel Chic Dark lobby at $18,400");
    expect(w.get(testid("board-approval-status")).text()).toBe("Waiting for the board");
  });

  it("no option chosen: only a quiet Send to the board anyway, which asks for the option and the motion", async () => {
    const w = await panel({ approval: null, decision: decision({ outcome: "tied", chosenKey: null, sentence: "A tie." }), can: can() });
    expect(w.find(testid("board-approval-send")).exists()).toBe(false);
    // The Result card just above says the outcome; the panel does not repeat it.
    expect(w.find(testid("board-approval-outcome")).exists()).toBe(false);
    expect(w.text()).not.toContain("A tie.");
    await w.get(testid("board-approval-anyway")).trigger("click");
    expect(w.text()).not.toContain("A tie.");
    const button = w.get(testid("board-approval-send-button"));
    expect(button.attributes("disabled")).toBeDefined();
    w.getComponent(Select).vm.$emit("update:modelValue", "b");
    await flushPromises();
    // The hand-picked option's motion does not claim the voters chose it.
    expect((w.get(testid("board-approval-motion")).element as HTMLTextAreaElement).value).toBe("Approve Option 2, Coastal Light, at $16,200");
    expect(w.get(testid("board-approval-send-button")).attributes("disabled")).toBeUndefined();
    api.send.mockResolvedValue({ approval: approval(), created: true });
    await w.get(testid("board-approval-send")).trigger("submit");
    expect(api.send).toHaveBeenCalledWith("p1", { optionId: "b", motion: "Approve Option 2, Coastal Light, at $16,200" });
  });

  it("a projects helper sees the approved state and Start the project, never Send or the board's answer", async () => {
    const helper = can({ decide: false, startProject: true });
    const w = await panel({ approval: approval({ status: "passed", decidedByName: "Pat Lee", decidedAt: "2026-12-19T15:00:00Z" }), decision: decision(), can: helper });
    expect(w.get(testid("board-approval-decided")).text()).toContain("Approved by Pat Lee");
    expect(w.find(testid("board-approval-start")).exists()).toBe(true);
    expect(w.find(testid("board-approval-send")).exists()).toBe(false);
    expect(w.find(testid("board-approval-decide")).exists()).toBe(false);
    const waiting = await panel({ approval: null, decision: decision({ outcome: "tied", chosenKey: null }), can: helper });
    expect(waiting.find(testid("board-approval-send")).exists()).toBe(false);
    expect(waiting.find(testid("board-approval-anyway")).exists()).toBe(false);
  });

  it("pending: Approve, Not approved and Table; the last two need a note", async () => {
    const w = await panel({ approval: approval(), decision: decision(), can: can() });
    expect(w.findAll("[data-answer]").map((b) => b.text())).toEqual(["Approve", "Not approved", "Table"]);
    expect(w.get(testid("board-approval-decide-button")).attributes("disabled")).toBeUndefined();
    await w.get("[data-answer=failed]").trigger("click");
    expect(w.get(testid("board-approval-decide-button")).attributes("disabled")).toBeDefined();
    expect(w.get("label[for=board-approval-note]").text()).toContain("needed");
    await w.get(testid("board-approval-note-field")).setValue("Over the reserve this year.");
    expect(w.get(testid("board-approval-decide-button")).text()).toBe("Record as not approved");
    api.decide.mockResolvedValue({ approval: approval({ status: "failed", note: "Over the reserve this year.", decidedByName: "Pat Lee", decidedAt: "2026-12-19T15:00:00Z" }), recorded: true, ideaMoved: null, ideaError: null });
    await w.get(testid("board-approval-decide")).trigger("submit");
    await flushPromises();
    expect(confirm).toHaveBeenCalled();
    expect(api.decide).toHaveBeenCalledWith("ap1", "failed", "Over the reserve this year.");
    expect(w.get(testid("board-approval-status")).text()).toBe("Not approved");
    expect(w.get(testid("board-approval-note")).text()).toBe("Over the reserve this year.");
  });

  it("pending, for someone who cannot decide: the motion and no answers", async () => {
    const w = await panel({ approval: approval(), decision: decision(), can: can({ decide: false }) });
    expect(w.get(testid("board-approval-motion-text")).text()).toBe(approval().motion);
    expect(w.find(testid("board-approval-decide")).exists()).toBe(false);
  });

  it("tabled: says so with its note, and can still be answered", async () => {
    const w = await panel({ approval: approval({ status: "tabled", note: "Wait for the second quote.", decidedByName: "Pat Lee", decidedAt: "2026-12-10T15:00:00Z" }), decision: decision(), can: can() });
    expect(w.get(testid("board-approval-status")).text()).toBe("Tabled");
    expect(w.get(testid("board-approval-note")).text()).toContain("Wait for the second quote.");
    expect(w.find(testid("board-approval-decide")).exists()).toBe(true);
  });

  it("approved: who and when, the note, and Start the project for project access", async () => {
    const w = await panel({
      approval: approval({ status: "passed", note: "Use the reserve.", decidedByName: "Pat Lee", decidedAt: "2026-12-19T15:00:00Z" }),
      decision: decision(),
      can: can({ startProject: true }),
    });
    expect(w.get(testid("board-approval-decided")).text()).toBe("Approved by Pat Lee on December 19, 2026.");
    expect(w.get(testid("board-approval-note")).text()).toBe("Use the reserve.");
    expect(w.get(testid("handoff-sheet")).attributes("data-open")).toBe("false");
    await w.get(testid("board-approval-start")).trigger("click");
    expect(w.get(testid("handoff-sheet")).attributes("data-open")).toBe("true");
  });

  it("approved with a project: links to it", async () => {
    const w = await panel({ approval: approval({ status: "passed", project: { id: "pr9", title: "Lobby refresh" } }), decision: decision(), can: can() });
    expect(w.get(testid("board-approval-project")).find("a").attributes("href")).toBe("/demo/projects/pr9");
    expect(w.find(testid("board-approval-start")).exists()).toBe(false);
  });

  it("approved, for someone without project access: says who can start it", async () => {
    const w = await panel({ approval: approval({ status: "passed" }), decision: decision(), can: can({ projectWrite: false }) });
    expect(w.find(testid("board-approval-start")).exists()).toBe(false);
    expect(w.get(testid("board-approval-who-starts")).text()).toContain("An administrator can start it here");
  });

  it("not approved: the words, not only a colour, and the note", async () => {
    const w = await panel({ approval: approval({ status: "failed", note: "Too much." }), decision: decision(), can: can() });
    expect(w.get(testid("board-approval-status")).text()).toBe("Not approved");
    expect(w.get(testid("board-approval-decided")).text()).toBe("Not approved.");
    expect(w.get(testid("board-approval-note")).text()).toBe("Too much.");
  });
});

describe("the hand-off sheet", () => {
  const draft = {
    draft: { title: "Lobby: Hotel Chic Dark", description: "Dark walls and brass.", budget_amount: 18400, status: "planning", member_visible: true },
    files: [
      { id: "f1", kind: "image", name: "render.jpg", type: "image/jpeg" },
      { id: "f2", kind: "attachment", name: "quote.pdf", type: "application/pdf" },
    ],
  };
  async function sheet() {
    api.projectDraft.mockResolvedValue(draft);
    const w = mount(ProjectHandoffSheet, { props: { open: true, approvalId: "ap1" }, global: { components } });
    await flushPromises();
    return w;
  }

  it("shows every line the project takes as a field, with each file ticked", async () => {
    const w = await sheet();
    expect(api.projectDraft).toHaveBeenCalledWith("ap1");
    expect((w.get(testid("handoff-title")).element as HTMLInputElement).value).toBe("Lobby: Hotel Chic Dark");
    expect((w.get(testid("handoff-description")).element as HTMLTextAreaElement).value).toBe("Dark walls and brass.");
    expect((w.get(testid("handoff-budget")).element as HTMLInputElement).value).toBe("18400");
    expect(w.findAll("input[type=checkbox]").map((c) => (c.element as HTMLInputElement).checked)).toEqual([true, true]);
  });

  it("starts the project with what was corrected, then goes to it", async () => {
    const w = await sheet();
    await w.get(testid("handoff-budget")).setValue("17000");
    await w.findAll("input[type=checkbox]")[1]!.setValue(false);
    api.startProject.mockResolvedValue({ projectId: "pr9", files: { copied: 1, failed: [] } });
    await w.get(testid("handoff-form")).trigger("submit");
    await flushPromises();
    expect(api.startProject).toHaveBeenCalledWith("ap1", { title: "Lobby: Hotel Chic Dark", description: "Dark walls and brass.", budget_amount: 17000, fileIds: ["f1"] });
    expect(navigateToOrg).toHaveBeenCalledWith("/projects/pr9");
    expect(toast.success).toHaveBeenCalledWith("Project started");
  });

  it("names the files that did not copy", async () => {
    const w = await sheet();
    api.startProject.mockResolvedValue({ projectId: "pr9", files: { copied: 1, failed: ["quote.pdf"] } });
    await w.get(testid("handoff-form")).trigger("submit");
    await flushPromises();
    expect(toast.warning).toHaveBeenCalledWith("The project was started, but one file didn't copy: quote.pdf. Add it on the project page.");
  });

  it("cannot start with no title or a negative budget", async () => {
    const w = await sheet();
    await w.get(testid("handoff-budget")).setValue("-5");
    expect(w.get(testid("handoff-start")).attributes("disabled")).toBeDefined();
    await w.get(testid("handoff-budget")).setValue("");
    await w.get(testid("handoff-title")).setValue("  ");
    expect(w.get(testid("handoff-start")).attributes("disabled")).toBeDefined();
  });
});
