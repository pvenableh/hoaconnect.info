/**
 * A prompt with `save` (docs/spec-saving-state.md): eight screens closed the
 * prompt first and wrote after, so a refusal lost the typed reason.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { useConfirm } from "#core/app/composables/useConfirm";
import AppButton from "~/components/App/Button.vue";

vi.stubGlobal("useConfirm", useConfirm);
const Field = { props: ["modelValue"], emits: ["update:modelValue"], template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />` };
const $ = (q: string) => document.querySelector<HTMLElement>(q);

let w: any;
afterEach(() => {
  w?.unmount();
  document.body.innerHTML = "";
});

async function ask(save: (t: string) => Promise<unknown>) {
  const Dialog = (await import("~/components/App/ConfirmDialog.vue")).default;
  w = mount(Dialog as any, { global: { components: { AppButton, AppInput: Field, AppTextarea: Field } }, attachTo: document.body });
  const answer = vi.fn();
  useConfirm().prompt({ title: "Why?", required: true, confirmLabel: "Withdraw", save }).then(answer);
  await flushPromises();
  const input = $("[data-confirm-field] input") as HTMLInputElement;
  input.value = "  Wrong month ";
  input.dispatchEvent(new Event("input"));
  await flushPromises();
  $("[data-confirm-action]")!.click();
  await flushPromises();
  return { answer, input };
}

describe("prompt({ save })", () => {
  it("stays up while it writes, keeps the text on a refusal, and closes when it worked", async () => {
    const results: Array<{ ok: () => void; no: (e: unknown) => void }> = [];
    const save = vi.fn(() => new Promise<void>((ok, no) => results.push({ ok, no })));
    const { answer, input } = await ask(save);

    expect(save).toHaveBeenCalledWith("Wrong month");
    expect($("[data-confirm-action]")!.textContent!.trim()).toBe("Saving…");
    expect(input.hasAttribute("inert")).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    $("[data-confirm-action]")!.click();
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    expect($("[data-confirm-dialog]")).toBeTruthy();

    results[0]!.no({ data: { message: "Already decided." } });
    await flushPromises();
    expect($('[role="alert"]')!.textContent).toBe("Already decided.");
    expect(input.value).toBe("  Wrong month ");
    expect(answer).not.toHaveBeenCalled();

    $("[data-confirm-action]")!.click();
    await flushPromises();
    results[1]!.ok();
    await flushPromises();
    expect(answer).toHaveBeenCalledWith("Wrong month");
  });
});
