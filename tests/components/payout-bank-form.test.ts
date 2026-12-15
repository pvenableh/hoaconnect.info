/**
 * Add a Bank Account (docs/spec-saving-state.md, plan-payments-easy §14): the
 * form emptied the moment Stripe answered, while our server was still adding
 * the account, and a refusal there had lost the numbers.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { onBeforeUnmount } from "vue";
import AppButton from "~/components/App/Button.vue";

vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("stripePublicKeyFor", () => "pk_test_x");
const createToken = vi.fn(async () => ({ token: { id: "btok_1", bank_account: { last4: "6789", bank_name: "STRIPE TEST BANK" } } }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: async () => ({ createToken }) }));

const Field = { props: ["modelValue"], emits: ["update:modelValue"], template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />` };

describe("PayoutMapBankForm", () => {
  it("keeps the numbers, frozen, until the account is added, and after a refusal", async () => {
    let refuse!: (e: unknown) => void;
    const added: Array<{ id: string }> = [];
    const add = vi.fn((t: { id: string }) => {
      added.push(t);
      return new Promise<void>((_, no) => (refuse = no));
    });
    const Form = (await import("~/components/Funds/PayoutMapBankForm.vue")).default;
    // `onToken` is how the old form handed the token over, so the same test fails there.
    const w = mount(Form as any, {
      props: { testMode: true, add, onToken: add },
      global: { components: { AppButton, AppInput: Field, Label: { template: "<label><slot /></label>" } } },
      attachTo: document.body,
    });
    const value = (id: string) => (w.get(id).element as HTMLInputElement).value;
    await w.get("#pb-holder").setValue("Lenox");
    await w.get("#pb-routing").setValue("110000000");
    await w.get("#pb-account").setValue("000123456789");
    await w.get("#pb-account-again").setValue("000123456789");
    await w.get("form").trigger("submit");
    await flushPromises();

    expect(added[0]!.id).toBe("btok_1");
    expect(value("#pb-account")).toBe("000123456789");
    expect(w.get("#pb-account").attributes("inert")).toBe("");
    expect(w.get('[type="submit"]').text()).toBe("Adding…");
    await w.get("form").trigger("submit");
    expect(createToken).toHaveBeenCalledTimes(1);

    refuse({ data: { message: "Stripe refused that account." } });
    await flushPromises();
    expect(w.get('[role="alert"]').text()).toBe("Stripe refused that account.");
    expect(value("#pb-routing")).toBe("110000000");
    expect(value("#pb-account-again")).toBe("000123456789");
    expect(w.find("[inert]").exists()).toBe(false);
    w.unmount();
  });
});
