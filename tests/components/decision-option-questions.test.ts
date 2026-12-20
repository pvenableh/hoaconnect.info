/** The questions under an option: who gets an Ask button and who an Answer one. */
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, ref } from "vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("nextTick", nextTick);
const post = vi.fn(async () => ({ comment: { id: "new" } }));
vi.stubGlobal("usePolls", () => ({ postOptionQuestion: post }));
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useSaving", () => ({ active: ref(false), is: () => false, run: (_: string, fn: () => Promise<unknown>) => fn() }));
vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { default: Questions } = await import("../../app/components/decisions/OptionQuestions.vue");

const AppButton = defineComponent({ setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const AppTextarea = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("textarea", { value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }),
});
const waiting = { id: "q1", optionKey: "a", body: "<p>Does it fade?</p>", by: "Jane Ames", at: null, answers: [] };
const draw = (props: Record<string, unknown>) =>
  mount(Questions, {
    props: { pollId: "p", optionKey: "a", optionLabel: "Oak", questions: [waiting], canAsk: true, canAnswer: false, ...props },
    global: { components: { AppButton, AppTextarea }, stubs: { Icon: true } },
  });

describe("DecisionsOptionQuestions", () => {
  it("shows a waiting question and lets a member ask", async () => {
    const w = draw({});
    expect(w.text()).toContain("Does it fade?");
    expect(w.text()).toContain("Asked by Jane Ames · Waiting for an answer");
    expect(w.find("[data-testid=answer-q1]").exists()).toBe(false);
    await w.get("[data-testid=ask-question]").trigger("click");
    await w.get("textarea").setValue("How heavy?");
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenLastCalledWith("p", { body: "<p>How heavy?</p>", optionId: "a" });
    expect(w.emitted("changed")).toHaveLength(1);
  });

  it("lets whoever runs it answer the question", async () => {
    const w = draw({ canAnswer: true, canAsk: false });
    expect(w.find("[data-testid=ask-question]").exists()).toBe(false);
    await w.get("[data-testid=answer-q1]").trigger("click");
    await w.get("textarea").setValue("No.");
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenLastCalledWith("p", { body: "<p>No.</p>", optionId: "a", parentComment: "q1" });
  });

  it("is nothing at all with no questions and nothing to ask", () => {
    expect(draw({ questions: [], canAsk: false }).find("[data-questions]").exists()).toBe(false);
  });
});
