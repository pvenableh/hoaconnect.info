/**
 * The pay sheet (docs/spec-payments-owner.md §2.4, §2.7): ticks drive "Pay $X"
 * from the quote, "Pay a different amount" says what it covers, bills that
 * cannot be paid are not offered, a changed quote is said, a representative
 * picks who they pay for. The routes are fakes priced by the real `quote()`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent, watch } from "vue";
import { quote, type QuoteCharge } from "#core/shared/billing/quote";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";
import { ORDER_RULES, type ApplyOrder } from "#core/shared/funds/allocate";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedField from "../../app/components/App/GroupedField.vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useDirectusAuth", () => ({ user: { value: { email: "owner@example.com" } } }));
vi.stubGlobal("useRoute", () => ({ params: { slug: "demo" } }));
vi.stubGlobal("useActiveHoa", () => ({ activeHoa: { value: { slug: "demo" } } }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const DAY = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA");
};
const row = (id: string, amount: string, due: string, over: Record<string, any> = {}) => ({
  id, title: "Monthly dues", status: "active", request_type: "monthly_dues", amount, amount_remaining: amount,
  due_date: due, fundName: "Operating", unit: { id: "u1", label: "Unit 1" }, credit_covers: 0, payable: true, on_its_way: false, ...over,
});

let charges: any[];
let order: ApplyOrder;
let intentError: any;
const quoteCharges = (): QuoteCharge[] =>
  charges.filter((c) => !c.for_owner).map((c) => ({
    id: c.id, fundId: null, remainingCents: Math.round(Number(c.amount_remaining) * 100), dueDate: c.due_date,
    requestType: c.request_type, createdAt: null, title: c.title, source: null,
  }));
const priced = (body: any, method: "us_bank_account" | "card") =>
  quote({ charges: quoteCharges(), chargeIds: body.chargeIds, amountCents: body.amountCents, heldCreditCents: 0, method, fee: DEFAULT_FEE_SETTINGS, order });

const fetchMock = vi.fn(async (url: string, o: any = {}) => {
  if (url === "/api/org/money/my-charges") {
    return { charges, credit: 0, quickbooks_leads: false, demo: false, units: [{ id: "u1", label: "Unit 1", home: true }], apply_order: order };
  }
  if (url === "/api/org/money/quote") {
    return { quotes: o.body.options.map((x: any) => ({ method: x.method, quote: priced(o.body, x.method) })), cardPercentBps: 300, paymentInstructions: null };
  }
  if (intentError) {
    const e = intentError;
    intentError = null;
    throw e;
  }
  return { id: "pi_1", clientSecret: "s", livemode: false, quote: priced(o.body, o.body.method) };
});
vi.stubGlobal("$fetch", fetchMock);

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description", "confirmDiscard"],
  setup: (p, { slots }) => () => (p.open ? h("section", [h("p", { class: "desc" }, p.description), slots.default?.(), slots.footer?.()]) : null),
});
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
// Stripe's fields are Stripe's: ready as soon as mounted.
const PaymentStripeCard = defineComponent({
  props: ["amount", "paymentType"],
  emits: ["state", "success", "error"],
  setup: (_, { emit }) => {
    watch(() => true, () => emit("state", { ready: true, submitting: false }), { immediate: true });
    return () => h("form", { id: "payment-form" });
  },
});

const { default: Methods } = await import("../../app/components/Payment/Methods.vue");
const { default: PaySheet } = await import("../../app/components/Home/PaySheet.vue");

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};
async function open(props: Record<string, unknown> = {}) {
  const w = mount(PaySheet, {
    props: { open: true, ...props },
    global: {
      components: { AppBottomSheet, AppInput, AppGroupedList, AppGroupedField, AppGroupedRow, AppButton: pass("button"), AppEmptyState: pass(), PaymentMethods: Methods, PaymentStripeCard, PaymentTestModeBand: pass() },
      stubs: { NuxtLink: pass("a"), Icon: pass("i") },
    },
  });
  await settle();
  return w;
}
const payButton = (w: any) => w.find("[data-testid=pay-button]");
const bill = (w: any, i: number) => w.findAll("[data-testid=pay-bill]")[i]!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  useState("selectedOrgId").value = "org1";
  order = "due_date_then_type";
  intentError = null;
  charges = [row("dues", "400.00", DAY(-12)), row("roof", "250.00", DAY(0), { title: "Roof assessment", request_type: "assessment" }), row("jan", "400.00", DAY(30))];
  fetchMock.mockClear();
});
afterEach(() => {
  ORDER_RULES.fees_last.pinned = [];
  vi.useRealTimers();
});

describe("ticks drive the total", () => {
  it("ticks what is due, not what is coming up, and says the quote's total", async () => {
    const w = await open();
    expect(w.findAll("[data-testid=pay-bill]").map((b) => b.attributes("aria-checked"))).toEqual(["true", "true", "false"]);
    expect(w.find(".desc").text()).toBe("2 bills · $650.00 due");
    expect(payButton(w).text()).toBe("Pay $653.00");
    expect(payButton(w).attributes("disabled")).toBeUndefined();
    expect(w.text()).toContain("$3.00 fee · Lowest fee");

    await bill(w, 1).trigger("click");
    await settle();
    expect(payButton(w).text()).toBe("Pay $403.00");
    await w.find("[data-testid=pay-method-card]").trigger("click");
    await settle();
    expect(payButton(w).text()).toBe("Pay $412.00");

    await bill(w, 0).trigger("click");
    await settle();
    expect(payButton(w).attributes("disabled")).toBeDefined();
    expect(w.find("[data-testid=pay-nothing-ticked]").exists()).toBe(true);
  });

  it("opened from one charge, only its bill is ticked", async () => {
    const w = await open({ focusChargeId: "roof" });
    expect(w.findAll("[data-testid=pay-bill]").map((b) => b.attributes("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(payButton(w).text()).toBe("Pay $253.00");
  });
});

describe("pay a different amount", () => {
  async function type(value: string) {
    const w = await open();
    await w.find("[data-testid=pay-amount-open]").trigger("click");
    await w.find("[data-testid=pay-amount]").setValue(value);
    vi.advanceTimersByTime(500);
    await settle();
    return w;
  }

  it("says what the quote's lines pay", async () => {
    const w = await type("450");
    expect(w.find("[data-testid=pay-covers]").text()).toBe("This pays Monthly dues in full and $50.00 of the roof assessment.".replace("Monthly dues", `${new Date(`${charges[0].due_date}T12:00`).toLocaleDateString("en-US", { month: "long" })} dues`));
    expect(payButton(w).text()).toBe("Pay $453.00");
  });

  it("refuses over and under without asking the server", async () => {
    const over = await type("700");
    expect(over.find("[data-testid=pay-amount-error]").text()).toBe("That is more than these bills come to.");
    expect(payButton(over).attributes("disabled")).toBeDefined();
    const under = await type("0.20");
    expect(under.find("[data-testid=pay-amount-error]").text()).toBe("The least you can pay online is $0.50.");
  });
});

describe("what is not offered, and what changed", () => {
  it("a bill on its way is not listed; a line says why", async () => {
    charges[0].on_its_way = true;
    const w = await open();
    expect(w.findAll("[data-testid=pay-bill]")).toHaveLength(2);
    expect(w.find("[data-testid=pay-note]").text()).toContain("bank payment is on its way");
  });

  it("409 quote_changed: says the new amount and follows it", async () => {
    const changed = { ...priced({ chargeIds: ["dues"] }, "us_bank_account"), totalCents: 66000 };
    intentError = { statusCode: 409, data: { data: { reason: "quote_changed", quote: changed } } };
    fetchMock.mockClear();
    const w = await open();
    expect(w.find("[data-testid=pay-notice]").text()).toBe("The amount changed to $660.00.");
  });

  it("under a pinning order the fees lead, cannot be unticked, and are always sent", async () => {
    order = "fees_last";
    ORDER_RULES.fees_last.pinned = ["late_fee"];
    charges.push(row("late", "25.00", DAY(-1), { title: "Late fee", request_type: "late_fee", source_id: "dues" }));
    const w = await open({ focusChargeId: "roof" });
    expect(bill(w, 0).text()).toContain("Interest and fees");
    expect(bill(w, 0).attributes("disabled")).toBeDefined();
    const sent = fetchMock.mock.calls.find((c) => c[0] === "/api/org/money/quote")![1].body.chargeIds;
    expect(sent).toEqual(expect.arrayContaining(["late", "roof"]));
  });

  it("shows the server's pinned_missing refusal", async () => {
    intentError = { statusCode: 422, data: { message: "Interest and fees are paid first. Close and try again.", data: { reason: "pinned_missing" } } };
    const w = await open();
    expect(w.find("[data-testid=pay-error]").text()).toContain("Interest and fees are paid first.");
  });
});

describe("a representative", () => {
  it("picks who they are paying for, one payer at a time", async () => {
    charges.push(row("hers", "300.00", DAY(-1), { for_owner: { name: "Jane Smith", unit: "4B", memberId: "m-jane" }, unit: { id: "u9", label: "Unit 4B" } }));
    const w = await open({ payerKey: "self" });
    expect(w.find("[data-testid=pay-payer]").text()).toContain("Jane Smith · Unit 4B");
    fetchMock.mockClear();
    // The fake quote prices the caller's charges; the request is what matters.
    await w.findAll("[data-testid=pay-payer] [role=radio]")[1]!.trigger("click");
    await settle();
    const sent = fetchMock.mock.calls.find((c) => c[0] === "/api/org/money/quote")![1].body;
    expect(sent).toMatchObject({ memberId: "m-jane", chargeIds: ["hers"] });
  });
});
