/** The member's card (docs/spec-payment-options.md §6.3): notices, "I've Sent It", setup D, no repeated online section. */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import type { WaysToPay } from "#core/shared/payments/ways";

const Card = (await import("../../app/components/Payment/WaysToPayCard.vue")).default;
const Button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const global = { components: { AppButton: Button, PaymentCopyButton: Button } };

const ways: WaysToPay = {
  groups: [{ payToId: "a", label: "Send to", cents: 35000, chargeIds: ["c1"], sentCents: 0, sends: [{ method: "zelle", address: "dues@x.test", name: "Lenox", lines: [], memo: "Unit 4B", reference: null, qr: null }] }],
  online: { cents: 35000, url: "/lenox/payments", feeWords: "A fee applies" },
  quickbooks: [],
  external: null,
  other: null,
  billUrl: "/lenox/payments",
  order: ["groups", "online"],
  empty: false,
  orderNote: null,
};

describe("WaysToPayCard on a bill", () => {
  it("offers I've Sent It only to the household, and Undo on a notice", async () => {
    const w = mount(Card, { props: { ways, canSend: true, sent: { a: [{ id: "n1", words: "$350.00 by Zelle, sent Dec 18, on its way" }] } }, global });
    expect(w.text()).toContain("$350.00 by Zelle, sent Dec 18, on its way");
    await w.find('[data-testid="ways-sent-it"]').trigger("click");
    expect(w.emitted("send")![0]).toEqual([ways.groups[0]]);
    await w.findAll("button").find((b) => b.text() === "Undo")!.trigger("click");
    expect(w.emitted("undo")).toEqual([["n1"]]);
    expect(mount(Card, { props: { ways }, global }).find('[data-testid="ways-sent-it"]').exists()).toBe(false);
  });

  it("leaves the online section out where the page already takes the payment", () => {
    expect(mount(Card, { props: { ways }, global }).text()).toContain("Online, card or bank");
    expect(mount(Card, { props: { ways, hideOnline: true }, global }).text()).not.toContain("Online, card or bank");
  });

  it("says the other system's last balance, and shows nothing when nothing is owed", () => {
    const other = { ...ways, groups: [], online: null, order: [], importedBalance: { from: "Coastal Management", day: "2026-12-01", cents: 35000 } };
    expect(mount(Card, { props: { ways: other }, global }).text()).toContain("Balance from Coastal Management as of Dec 1: $350.00.");
    expect(mount(Card, { props: { ways: { ...ways, empty: true } }, global }).find('[data-testid="ways-to-pay"]').exists()).toBe(false);
  });
});
