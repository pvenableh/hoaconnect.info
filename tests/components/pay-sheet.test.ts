/**
 * The pay sheet (docs/spec-payments-owner.md §2.4, §2.7): ticks drive "Pay $X"
 * from the quote, "Pay a different amount" says what it covers, bills that
 * cannot be paid are not offered, a changed quote is said, a representative
 * picks who they pay for. "Pay with" (§3.5, §3.6, §3.7): saved methods bank
 * first with a fee each, paid with no Stripe fields; "Use this next time" on by
 * default; a hand-typed bank; the dark Element. The routes are fakes priced by
 * the real `quote()`.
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
import { EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useDirectusAuth", () => ({ user: { value: { email: "owner@example.com" } } }));
vi.stubGlobal("useRoute", () => ({ params: { slug: "demo" } }));
vi.stubGlobal("useActiveHoa", () => ({ activeHoa: { value: { slug: "demo" } } }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("stripePublicKeyFor", () => "pk_test_x");
// useSelectedOrg's memberships, which the sheet reads for the community's name.
const memberships = ref<any[]>([{ organization: { id: "org1", name: "Maple Court HOA" } }]);
vi.stubGlobal("useNuxtData", () => ({ data: memberships }));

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
let methods: any[];
/** What Stripe would know of each saved method. */
let fundings: Record<string, "credit" | "debit">;
let intentStatus: string;
const handleNextAction = vi.fn(async () => ({ paymentIntent: { status: "succeeded" } }));
const confirmPayment = vi.fn();
const elementsMade: any[] = [];
const elementsUpdate = vi.fn();
const elementsSubmit = vi.fn(async () => ({}));
const createPaymentMethod = vi.fn(async () => ({ paymentMethod: { id: "pm_new" } }));
const elementCreate = vi.fn(() => ({ on: (e: string, cb: () => void) => e === "ready" && cb(), mount: () => {}, destroy: () => {} }));
vi.mock("@stripe/stripe-js", () => ({
  loadStripe: async () => ({
    handleNextAction,
    confirmPayment,
    createPaymentMethod,
    elements: (o: any) => (elementsMade.push(o), { create: elementCreate, update: elementsUpdate, submit: elementsSubmit, getElement: () => null }),
  }),
}));
const quoteCharges = (): QuoteCharge[] =>
  charges.filter((c) => !c.for_owner).map((c) => ({
    id: c.id, fundId: null, remainingCents: Math.round(Number(c.amount_remaining) * 100), dueDate: c.due_date,
    requestType: c.request_type, createdAt: null, title: c.title, source: null,
  }));
/** Pay ahead (§2.9): the fake route offers 3, 6 or 12 months of $250.00 dues when on. */
let aheadOn = false;
const aheadCharges = (n: number): QuoteCharge[] =>
  Array.from({ length: n }, (_, i) => ({ id: `ahead:${i}`, fundId: null, remainingCents: 25000, dueDate: `2027-${String(i + 1).padStart(2, "0")}-01`, requestType: "monthly_dues", createdAt: null, title: "Monthly dues", source: "schedule" }));
const aheadAnswer = (body: any) => ({
  offered: [3, 6, 12],
  months: body.aheadMonths ?? null,
  cents: (body.aheadMonths ?? 0) * 25000,
  lines: aheadCharges(body.aheadMonths ?? 0).map((c, i) => ({ title: c.title, fundId: null, periodStart: c.dueDate, periodEnd: `2027-${String(i + 1).padStart(2, "0")}-28`, cents: 25000 })),
});
const priced = (body: any, method: "us_bank_account" | "card", cardFunding?: "credit" | "debit") => {
  const ahead = aheadCharges(body.aheadMonths ?? 0);
  return quote({ charges: [...quoteCharges(), ...ahead], chargeIds: [...body.chargeIds, ...ahead.map((c) => c.id)], amountCents: body.amountCents, heldCreditCents: 0, method, cardFunding, fee: DEFAULT_FEE_SETTINGS, order });
};

const fetchMock = vi.fn(async (url: string, o: any = {}) => {
  if (url === "/api/org/money/my-charges") {
    return { charges, credit: 0, quickbooks_leads: false, demo: false, units: [{ id: "u1", label: "Unit 1", home: true }], apply_order: order };
  }
  if (url === "/api/org/money/my-methods") return { methods };
  if (url === "/api/org/money/booked") return { transactionId: "tx_1", status: "succeeded" };
  if (url === "/api/org/money/quote") {
    const payAhead = aheadOn && (o.body.aheadOffer || o.body.aheadMonths) ? { payAhead: aheadAnswer(o.body) } : {};
    if (!o.body.chargeIds.length && !o.body.aheadMonths) return { quotes: [], ...payAhead };
    const quotes = o.body.options.map((x: any) => {
      if (!x.savedMethodId) return { method: x.method, quote: priced(o.body, x.method) };
      const m = methods.find((s) => s.id === x.savedMethodId)!;
      return { method: m.type, savedMethodId: m.id, cardFunding: fundings[m.id], quote: priced(o.body, m.type, fundings[m.id]) };
    });
    return { quotes, cardPercentBps: 300, paymentInstructions: null, ...payAhead };
  }
  if (intentError) {
    const e = intentError;
    intentError = null;
    throw e;
  }
  return { id: "pi_1", clientSecret: "s", status: intentStatus, livemode: false, connectAccountId: "acct_1", quote: priced(o.body, o.body.method) };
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
  emits: ["state", "success", "error", "verify"],
  setup: (_, { emit }) => {
    watch(() => true, () => emit("state", { ready: true, submitting: false }), { immediate: true });
    return () => h("form", { id: "payment-form" });
  },
});

const { default: Methods } = await import("../../app/components/Payment/Methods.vue");
const { default: PaySheet } = await import("../../app/components/Home/PaySheet.vue");

const AppSwitch = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("button", { type: "button", role: "switch", "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});

const settle = async () => {
  for (let i = 0; i < 4; i++) await flushPromises();
};
async function open(props: Record<string, unknown> = {}) {
  const w = mount(PaySheet, {
    props: { open: true, ...props },
    global: {
      components: { AppSwitch, AppBottomSheet, AppInput, AppGroupedList, AppGroupedField, AppGroupedRow, AppButton: pass("button"), AppEmptyState: EmptyStandIn, PaymentMethods: Methods, PaymentStripeCard, PaymentTestModeBand: pass(), PaymentWalletButtons: pass() },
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
  methods = [];
  fundings = {};
  intentStatus = "succeeded";
  handleNextAction.mockClear();
  elementsMade.length = 0;
  elementsUpdate.mockClear();
  charges = [row("dues", "400.00", DAY(-12)), row("roof", "250.00", DAY(0), { title: "Roof assessment", request_type: "assessment" }), row("jan", "400.00", DAY(30))];
  fetchMock.mockClear();
  aheadOn = false;
});
afterEach(() => {
  ORDER_RULES.fees_last.pinned = [];
  vi.useRealTimers();
});

describe("ticks drive the total", () => {
  it("ticks what is due, not what is coming up, and says the quote's total", async () => {
    const w = await open();
    expect(w.findAll("[data-testid=pay-bill]").map((b) => b.attributes("aria-checked"))).toEqual(["true", "true", "false"]);
    // The community's name first, then what is due.
    expect(w.find(".desc").text()).toBe("Maple Court HOA · 2 bills · $650.00 due");
    expect(payButton(w).text()).toBe("Pay $655.00");
    expect(payButton(w).attributes("disabled")).toBeUndefined();
    expect(w.text()).toContain("$5.00 fee · Lowest fee");

    await bill(w, 1).trigger("click");
    await settle();
    expect(payButton(w).text()).toBe("Pay $403.23");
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

  it("opens at the charge it was opened from; opened for everything due, at the top", async () => {
    const seen: (string | null)[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.textContent); } as any;
    try {
      const one = await open({ focusChargeId: "jan" });
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain("$400.00");
      expect(seen[0]).toContain(one.findAll("[data-testid=pay-bill]")[2]!.text().slice(0, 8));
      // Ticking does not move the list.
      await bill(one, 0).trigger("click");
      await settle();
      await open();
      expect(seen).toHaveLength(1);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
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
    expect(payButton(w).text()).toBe("Pay $453.63");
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

const intentCalls = () => fetchMock.mock.calls.filter((c) => c[0] === "/api/stripe/paymentintent").map((c) => c[1].body);
const saved = (id: string, type: "card" | "us_bank_account", brand: string, last4: string) => ({ id, type, brand, last4, isAutopay: false, lastUsedAt: DAY(-1) });
/** The sheet's Pay is a submit of `#payment-form`; the fake sheet does not wire it. */
const pressPay = async (w: any) => {
  await w.find("form#payment-form").trigger("submit");
  await settle();
};

describe("saved methods", () => {
  beforeEach(() => {
    // The route answers the last used first.
    methods = [saved("visa", "card", "visa", "4242"), saved("chase", "us_bank_account", "Chase", "6789")];
  });

  it("lists bank first, a fee on each row, the last used chosen, no Stripe fields", async () => {
    const w = await open();
    const rows = w.findAll("[data-testid=pay-method-saved]");
    expect(rows.map((r) => r.text())).toEqual(["Chase ••6789Bank · $5.00 fee · Lowest fee", "Visa ••4242Card · 3% fee ($19.50)"]);
    expect(rows[1]!.attributes("aria-checked")).toBe("true");
    expect(w.text()).toContain("Add a bank account");
    expect(w.findComponent(PaymentStripeCard).exists()).toBe(false);
    expect(w.find("[data-testid=pay-save]").exists()).toBe(false);
    expect(payButton(w).text()).toBe("Pay $669.50");
    expect(payButton(w).attributes("disabled")).toBeUndefined();
    expect(intentCalls()).toHaveLength(0);
  });

  it("Pay is the second tap: the server confirms the saved method", async () => {
    const w = await open();
    await w.findAll("[data-testid=pay-method-saved]")[0]!.trigger("click");
    await settle();
    await pressPay(w);
    expect(intentCalls()).toEqual([expect.objectContaining({ savedMethodId: "chase", method: "us_bank_account", quoteTotalCents: 65500 })]);
    expect(w.find("[data-testid=pay-done]").exists()).toBe(true);
    // The page reads again once the webhook has booked it (2.6), and the
    // done step links the receipt.
    expect(w.emitted("paid")).toBeFalsy();
    await vi.waitFor(() => expect(w.emitted("paid")).toBeTruthy(), { timeout: 3000 });
    expect(fetchMock.mock.calls.find((c) => c[0] === "/api/org/money/booked")![1]).toMatchObject({ query: { intent: "pi_1" } });
    await settle();
    expect(w.find("[data-testid=pay-done-receipt]").attributes("href")).toMatch(/^\/api\/org\/money\/receipts\/tx_1\.pdf\?orgId=/);
  });

  it("3D Secure goes through handleNextAction", async () => {
    intentStatus = "requires_action";
    const w = await open();
    await pressPay(w);
    expect(handleNextAction).toHaveBeenCalledWith({ clientSecret: "s" });
    expect(w.find("[data-testid=pay-done]").exists()).toBe(true);
  });

  it("a refused payment says why, and the next try is a new attempt", async () => {
    const w = await open();
    intentError = { statusCode: 402, data: { message: "Your card was declined." } };
    await pressPay(w);
    expect(w.find("[data-testid=pay-error]").text()).toBe("Your card was declined.");
    await pressPay(w);
    const [first, second] = intentCalls();
    expect(second.sheetId).not.toBe(first.sheetId);
    expect(w.find("[data-testid=pay-done]").exists()).toBe(true);
  });

  it("a debit card says it has no fee", async () => {
    fundings.visa = "debit";
    const w = await open();
    expect(w.findAll("[data-testid=pay-method-saved]")[1]!.text()).toContain("Card · No fee on this card");
  });
});

describe("a new method", () => {
  it("\"Use this next time\" is on, and switching it off says so to the server", async () => {
    const w = await open();
    expect(w.find("[data-testid=pay-method-us_bank_account]").attributes("aria-checked")).toBe("true");
    expect(w.find("[data-testid=pay-save] [role=switch]").attributes("aria-checked")).toBe("true");
    expect(intentCalls()[0].saveMethod).toBe(true);
    await w.find("[data-testid=pay-save] [role=switch]").trigger("click");
    await settle();
    expect(intentCalls().at(-1)).toMatchObject({ saveMethod: false, paymentIntentId: "pi_1" });
  });

  it("a bank typed by hand: what happens next, the verification page, no Pay", async () => {
    const w = await open();
    w.findComponent(PaymentStripeCard).vm.$emit("verify", "https://payments.stripe.com/verify/x");
    await settle();
    expect(w.find("[data-testid=pay-verify]").text()).toContain("Check your bank in 1–2 business days for a small deposit from Stripe. We'll email you a link to finish.");
    expect(w.find("[data-testid=pay-verify-link]").attributes("href")).toBe("https://payments.stripe.com/verify/x");
    expect(w.find("[data-testid=pay-verify-link]").text()).toBe("Open Verification Page");
    expect(payButton(w).exists()).toBe(false);
    expect(w.emitted("paid")).toBeFalsy();
  });
});

describe("the Stripe Element follows the theme (§3.7), with no Link", () => {
  it("dark passes night, a flip updates the Element, Link is off", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { stripePublicKey: "pk_test_x", stripePublicKeyTest: "pk_test_x" } }));
    document.documentElement.classList.add("dark");
    const { default: StripeCard } = await import("../../app/components/Payment/StripeCard.vue");
    const w = mount(StripeCard, {
      attachTo: document.body,
      props: { paymentType: "card", email: "o@example.com", amount: 100, clientSecret: "s", livemode: false, externalSubmit: true },
      global: { components: { PaymentTestFills: pass(), AppButton: pass("button") }, stubs: { Icon: pass("i") } },
    });
    await settle();
    expect(elementsMade[0].appearance.theme).toBe("night");
    expect(elementCreate).toHaveBeenCalledWith("payment", { wallets: { applePay: "never", googlePay: "never", link: "never" }, layout: { type: "accordion", defaultCollapsed: false } });
    document.documentElement.classList.remove("dark");
    await settle();
    expect(elementsUpdate.mock.calls.at(-1)![0].appearance.theme).toBe("stripe");
    w.unmount();
  });
});

describe("a deferred intent (the pay link: no payment until Pay)", () => {
  const mountDeferred = async (props: Record<string, unknown>) => {
    vi.stubGlobal("useRuntimeConfig", () => ({ public: { stripePublicKey: "pk_test_x", stripePublicKeyTest: "pk_test_x" } }));
    const { default: StripeCard } = await import("../../app/components/Payment/StripeCard.vue");
    const w = mount(StripeCard, {
      attachTo: document.body,
      props: { email: "", clientSecret: null, livemode: false, stripeAccount: "acct_1", externalSubmit: true, inPlace: true, ...props },
      global: { components: { PaymentTestFills: pass(), AppButton: pass("button") }, stubs: { Icon: pass("i") } },
    });
    await settle();
    return w;
  };

  it("draws the bank's fields for the amount alone, follows the amount, and makes the intent after the fields are complete", async () => {
    const order: string[] = [];
    elementsSubmit.mockImplementation(async () => (order.push("submit"), {}));
    const deferredIntent = vi.fn(async () => (order.push("intent"), "s_new"));
    confirmPayment.mockImplementation(async () => (order.push("confirm"), { paymentIntent: { id: "pi_new", status: "processing" } }));
    const w = await mountDeferred({ paymentType: "us_bank_account", amount: 10300, deferredIntent });
    expect(elementsMade.at(-1)).toMatchObject({ mode: "payment", amount: 10300, currency: "usd", paymentMethodTypes: ["us_bank_account"] });
    expect(elementsMade.at(-1).clientSecret).toBeUndefined();
    expect(deferredIntent).not.toHaveBeenCalled();
    await w.setProps({ amount: 20300 });
    expect(elementsUpdate).toHaveBeenCalledWith({ amount: 20300 });
    await w.find("form#payment-form").trigger("submit");
    await settle();
    expect(order).toEqual(["submit", "intent", "confirm"]);
    expect(confirmPayment.mock.calls.at(-1)![0]).toMatchObject({ clientSecret: "s_new", redirect: "if_required" });
    expect(confirmPayment.mock.calls.at(-1)![0].elements).toBeTruthy();
    expect(w.emitted("success")![0]).toEqual(["pi_new", "processing"]);
    w.unmount();
  });

  it("a card: made, then the intent, then re-priced by its funding, then confirmed with it", async () => {
    const order: string[] = [];
    const deferredIntent = vi.fn(async () => (order.push("intent"), "s_card"));
    const reprice = vi.fn(async () => (order.push("reprice"), 10000));
    createPaymentMethod.mockImplementation(async () => (order.push("method"), { paymentMethod: { id: "pm_new" } }));
    confirmPayment.mockImplementation(async () => (order.push("confirm"), { paymentIntent: { id: "pi_c", status: "succeeded" } }));
    const w = await mountDeferred({ paymentType: "card", amount: 10000, deferredIntent, reprice });
    expect(elementsMade.at(-1)).toMatchObject({ mode: "payment", paymentMethodTypes: ["card"], paymentMethodCreation: "manual" });
    await w.find("form#payment-form").trigger("submit");
    await settle();
    expect(order).toEqual(["method", "intent", "reprice", "confirm"]);
    expect(reprice).toHaveBeenCalledWith("pm_new");
    expect(confirmPayment.mock.calls.at(-1)![0]).toMatchObject({ clientSecret: "s_card", confirmParams: { payment_method: "pm_new" } });
    w.unmount();
  });

  it("a declined card: the message is brought into view, since Pay sits far below it", async () => {
    const seen = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, o?: unknown) { seen(this.textContent?.trim(), o); } as any;
    try {
      confirmPayment.mockResolvedValue({ error: { type: "card_error", message: "Your card has been declined." } });
      const w = await mountDeferred({ paymentType: "us_bank_account", amount: 10300, deferredIntent: vi.fn(async () => "s_new") });
      expect(seen).not.toHaveBeenCalled();
      await w.find("form").trigger("submit");
      await flushPromises();
      expect(w.find("[data-testid=payment-error]").text()).toContain("Your card has been declined.");
      expect(seen).toHaveBeenCalledWith("Your card has been declined.", { block: "center" });
      w.unmount();
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });
});

describe("pay ahead (§2.9.3)", () => {
  const quoteBodies = () => fetchMock.mock.calls.filter((c) => c[0] === "/api/org/money/quote").map((c) => (c[1] as any).body);

  it("offers 3, 6 or 12 months under the bills; 12 months adds the months with one fee", async () => {
    aheadOn = true;
    const w = await open();
    expect(quoteBodies()[0]).toMatchObject({ aheadOffer: true });
    expect(w.findAll("[data-testid^=pay-ahead-]").map((b) => b.text())).toEqual(["Off", "3 months", "6 months", "12 months"]);
    expect(payButton(w).text()).toBe("Pay $655.00");

    await w.find("[data-testid=pay-ahead-12]").trigger("click");
    await settle();
    expect(quoteBodies().at(-1)).toMatchObject({ aheadMonths: 12 });
    // $650.00 due + 12 × $250.00 ahead + one $5.00 bank fee (Stripe's cost, capped).
    expect(payButton(w).text()).toBe("Pay $3,655.00");
    expect(w.find("[data-testid=pay-ahead-line]").text()).toContain("$3,000.00");
    expect(w.find("[data-testid=pay-ahead-line]").text()).toContain("January–December 2027");
    expect(w.findAll("[data-testid=pay-fee-line]")).toHaveLength(1);
    expect(w.find("[data-testid=pay-fee-line]").text()).toContain("$5.00");
    // Paying ahead pays in full: no different amount.
    expect(w.find("[data-testid=pay-amount-open]").exists()).toBe(false);
    // The intent carries the months.
    const intent = fetchMock.mock.calls.filter((c) => c[0] === "/api/stripe/paymentintent").at(-1)![1] as any;
    expect(intent.body).toMatchObject({ aheadMonths: 12, quoteTotalCents: 365500 });

    await w.find("[data-testid=pay-ahead-off]").trigger("click");
    await settle();
    expect(payButton(w).text()).toBe("Pay $655.00");
    expect(w.find("[data-testid=pay-amount-open]").exists()).toBe(true);
  });

  it("all caught up: the sheet offers paying ahead instead of saying there is nothing", async () => {
    aheadOn = true;
    charges = [];
    const w = await open();
    expect(w.find("[data-testid=pay-ahead]").exists()).toBe(true);
    expect(w.find("[data-testid=pay-nothing-ticked]").text()).toBe("Choose how many months to pay ahead.");
    await w.find("[data-testid=pay-ahead-3]").trigger("click");
    await settle();
    expect(payButton(w).text()).toBe("Pay $755.00");
  });

  it("nothing to pay ahead: no row, and all caught up stays", async () => {
    const w = await open();
    expect(w.find("[data-testid=pay-ahead]").exists()).toBe(false);
    charges = [];
    const empty = await open();
    expect(empty.find("[data-testid=pay-ahead]").exists()).toBe(false);
    expect(empty.html()).toContain("all caught up");
  });
});

describe("a payment plan from the pay sheet (spec-payment-plans §8.1)", () => {
  const PlanAsk = defineComponent({ props: ["open", "unitId", "memberId", "ownHome", "demo"], setup: (p) => () => h("div", { "data-testid": "plan-ask-stub" }, `${p.unitId} ${p.memberId} ${p.ownHome}`) });
  const openWith = async (props: Record<string, unknown> = {}) => {
    const w = mount(PaySheet, {
      props: { open: true, ...props },
      global: {
        components: { AppSwitch, AppBottomSheet, AppInput, AppGroupedList, AppGroupedField, AppGroupedRow, AppButton: pass("button"), AppEmptyState: EmptyStandIn, PaymentMethods: Methods, PaymentStripeCard, PaymentTestModeBand: pass(), PaymentWalletButtons: pass(), PaymentPlanAskSheet: PlanAsk },
        stubs: { NuxtLink: pass("a"), Icon: pass("i") },
      },
    });
    await settle();
    return w;
  };

  it("offers the ask under a past-due bill, closes and opens it", async () => {
    const w = await openWith();
    expect(w.find("[data-testid=pay-sheet-ask-plan]").text()).toBe("Can't pay it all? Ask for a payment plan");
    await w.find("[data-testid=pay-sheet-ask-plan]").trigger("click");
    expect(w.emitted("close")).toHaveLength(1);
    expect(w.find("[data-testid=plan-ask-stub]").text()).toBe("u1 null true");
  });

  it("offers nothing when nothing is past due", async () => {
    charges = [row("jan", "400.00", DAY(30))];
    const w = await openWith();
    expect(w.find("[data-testid=pay-sheet-ask-plan]").exists()).toBe(false);
  });

  it("opened to pay off a plan, ticks every bill of the plan and not the rest", async () => {
    const plan = (id: string, n: number, due: string) => row(id, "206.06", due, { title: `Payment plan ${n} of 6`, source: "plan", source_id: "p1", plan_line: { n, of: 6 } });
    charges = [row("jan", "400.00", DAY(-3)), plan("p-1", 1, DAY(10)), plan("p-2", 2, DAY(40))];
    const w = await openWith({ planId: "p1" });
    expect(w.findAll("[data-testid=pay-bill]").map((b) => b.attributes("aria-checked"))).toEqual(["false", "true", "true"]);
  });
});

// Why: the form was live while the money was being taken. A bill changed then
// emptied the price the success step reads, and another payer remade the form,
// so a payment that went through showed an error or the Pay button again.
describe("while a payment is processing (docs/spec-saving-state.md)", () => {
  /** Holds the payment at the server until `go()`. */
  const holdIntent = () => {
    let go!: () => void;
    const real = fetchMock.getMockImplementation()!;
    const wait = new Promise<void>((r) => (go = r));
    fetchMock.mockImplementation(async (url: string, o: any = {}) => {
      if (url === "/api/stripe/paymentintent") await wait;
      return real(url, o);
    });
    return { go, restore: () => fetchMock.mockImplementation(real) };
  };

  it("the bills do not change, and the payment ends on its receipt", async () => {
    methods = [saved("visa", "card", "visa", "4242")];
    const w = await open();
    const held = holdIntent();
    try {
      await pressPay(w);
      await bill(w, 1).trigger("click");
      await settle();
      expect(bill(w, 1).attributes("aria-checked")).toBe("true");
      held.go();
      await settle();
      expect(w.find("[data-testid=pay-done]").exists()).toBe(true);
      expect(w.find("[data-testid=pay-error]").exists()).toBe(false);
    } finally {
      held.restore();
    }
  });

  it("another payer cannot be picked until it ends", async () => {
    methods = [saved("visa", "card", "visa", "4242")];
    charges.push(row("hers", "300.00", DAY(-1), { for_owner: { name: "Jane Smith", unit: "4B", memberId: "m-jane" }, unit: { id: "u9", label: "Unit 4B" } }));
    const w = await open({ payerKey: "self" });
    const held = holdIntent();
    try {
      await pressPay(w);
      await w.findAll("[data-testid=pay-payer] [role=radio]")[1]!.trigger("click");
      await settle();
      held.go();
      await settle();
      expect(w.find("[data-testid=pay-done]").exists()).toBe(true);
      expect(intentCalls()).toHaveLength(1);
    } finally {
      held.restore();
    }
  });
});
