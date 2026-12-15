/**
 * Documents (docs/plan-ux-rollout.md W1.7): what the resident still owes sits
 * at the top with its verb. Sign opens the home's sign sheet; Acknowledge is
 * the home's instant verb, hidden at once and restored by Undo, which cancels
 * the held write.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

const toastCalls: any[] = [];
vi.mock("vue-sonner", () => ({ toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn() }) }));

const undo = vi.fn(() => true);
const acknowledgeLater = vi.fn((_id: string, _how: string, _onFailed?: (e: unknown) => void) => ({ undo }));
vi.stubGlobal("useAcknowledge", () => ({ acknowledgeLater }));
const data = ref({
  forms: [{ id: "f1", title: "Pet registration", description: null, dueDate: "2026-12-18", hasDocument: true }],
  notices: [{ id: "n1", organization: "o1", title: "Water shut-off", ack_due: "2026-12-14" }],
});
const refresh = vi.fn();
vi.stubGlobal("useAsyncData", () => ({ data, refresh }));

const { default: WaitingOnYou } = await import("../../app/components/Documents/WaitingOnYou.vue");

const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const HomeSignSheet = defineComponent({ props: ["open", "form"], setup: (p) => () => (p.open ? h("div", { class: "sign-sheet", "data-form": p.form?.id }) : null) });
const Icon = defineComponent({ setup: () => () => h("i") });

const mountIt = () => mount(WaitingOnYou, { props: { organizationId: "o1" }, global: { components: { AppGroupedList, AppButton, HomeSignSheet, Icon } } });

beforeEach(() => {
  toastCalls.length = 0;
  undo.mockClear();
  acknowledgeLater.mockClear();
});

describe("DocumentsWaitingOnYou", () => {
  it("lists forms to sign and notices to acknowledge with their verbs", () => {
    const w = mountIt();
    expect(w.get("[data-testid=owed-form]").text()).toContain("Pet registration");
    expect(w.get("[data-testid=owed-form]").text()).toContain("Form to sign · due Dec 18");
    expect(w.get("[data-testid=owed-notice]").text()).toContain("acknowledge by Dec 14");
  });

  it("Sign opens the home's sign sheet for that form", async () => {
    const w = mountIt();
    expect(w.find(".sign-sheet").exists()).toBe(false);
    await w.get("[aria-label='Sign Pet registration']").trigger("click");
    expect(w.get(".sign-sheet").attributes("data-form")).toBe("f1");
  });

  it("Acknowledge hides the row at once and Undo cancels the held write", async () => {
    const w = mountIt();
    await w.get("[aria-label='Acknowledge Water shut-off']").trigger("click");
    expect(acknowledgeLater).toHaveBeenCalledWith("n1", "button", expect.any(Function));
    expect(w.find("[data-testid=owed-notice]").exists()).toBe(false);
    const t = toastCalls[0];
    expect(t.opts.duration).toBe(6000);
    t.opts.action.onClick();
    await w.vm.$nextTick();
    expect(undo).toHaveBeenCalled();
    expect(w.find("[data-testid=owed-notice]").exists()).toBe(true);
  });

  it("Acknowledge that was refused after the Undo window brings the notice back and says so", async () => {
    const w = mountIt();
    await w.get("[aria-label='Acknowledge Water shut-off']").trigger("click");
    acknowledgeLater.mock.calls[0]![2]!(new Error("down"));
    await w.vm.$nextTick();
    expect(w.find("[data-testid=owed-notice]").exists()).toBe(true);
    const { toast } = await import("vue-sonner");
    expect(toast.error).toHaveBeenCalledWith("Not acknowledged: Water shut-off", expect.anything());
  });

  it("renders nothing when nothing is owed", () => {
    data.value = { forms: [], notices: [] };
    expect(mountIt().find("[data-testid=documents-waiting]").exists()).toBe(false);
  });
});
