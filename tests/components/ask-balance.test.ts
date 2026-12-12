/** Ask the HOA draws the asker's balance with the same lines as their pages (docs/spec-payments-owner.md §5A.5). */
import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { computed, ref, watch, defineComponent, h } from "vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useAiAccess", () => ({ can: () => true, ready: ref(true), load: async () => {} }));
vi.stubGlobal("watch", watch);
vi.stubGlobal("useState", (_k: string, init: () => unknown) => ref(init()));
vi.stubGlobal("useAiPrompts", () => ({ prompts: ref([]), load: async () => {}, run: async () => {} })); // main's suggested prompts (af9dc70d)
const balance = { everCharged: true, leftCents: 20700 };
vi.stubGlobal("$fetch", vi.fn(async () => ({ answer: "You have $207.00 left to pay.", grounded: true, credits: 0, balance, citations: [{ kind: "account", label: "My account", href: "/oak/payments/account" }] })));
const AskTheHoa = (await import("../../app/components/ai/AskTheHoa.vue")).default;

describe("AskTheHoa: a balance answer", () => {
  it("shows the sentence, the lines and the My account link, and no ledger list", async () => {
    const Lines = defineComponent({ props: ["balance", "href"], setup: (p) => () => h("div", { class: "lines" }, `${p.balance.leftCents} ${p.href}`) });
    const stub = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
    const w = mount(AskTheHoa, {
      props: { slug: "oak" },
      global: { components: { PaymentBalanceLines: Lines, AppInput: stub, AppButton: stub }, stubs: { Icon: true, NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' } } },
    });
    await w.find("button.rounded-full").trigger("click"); // an example question
    await flushPromises();
    expect(w.text()).toContain("You have $207.00 left to pay.");
    expect(w.find(".lines").text()).toBe("20700 /oak/payments/account");
    expect(w.find("[data-testid=ask-account]").attributes("href")).toBe("/oak/payments/account");
    expect(w.text()).not.toContain("From the ledger");
  });
});
