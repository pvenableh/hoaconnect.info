/**
 * The public pay-link page (docs/spec-pay-link.md §6.1, §6.2): every state,
 * one primary action, 44 px targets, and nothing about the person on screen.
 * The routes are fakes; the bill is the answer's allowlisted shape.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent, watch } from "vue";
import type { PayLinkBill } from "#core/shared/billing/pay-link";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedField from "../../app/components/App/GroupedField.vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";
import AppStatusDot from "../../app/components/App/StatusDot.vue";
import BalanceLines from "../../app/components/Payment/BalanceLines.vue";
import PayLinkAutopay from "../../app/components/Payment/PayLinkAutopay.vue";
import { droppedRequest } from "../helpers/request-errors";

const navigateTo = vi.fn();
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useHead", vi.fn());
vi.stubGlobal("navigateTo", navigateTo);
vi.stubGlobal("stripePublicKeyFor", () => "pk_test_x");
// Reading a session on this page would be a bug (§6.1).
vi.stubGlobal("useOrgNavigation", () => {
  throw new Error("the pay-link page has no community navigation");
});
vi.stubGlobal("useDirectusAuth", () => {
  throw new Error("the pay-link page reads no session");
});
let resendError: unknown = null;
vi.mock("@stripe/stripe-js", () => ({ loadStripe: async () => ({}) }));

const TOKEN = "tok_abc";
const DUES = "33333333-3333-4333-8333-333333333333";
const ROOF = "44444444-4444-4444-8444-444444444444";
const JAN = "55555555-5555-4555-8555-555555555555";

type Entry = PayLinkBill["bills"][number];
const entry = (over: Partial<Entry> & { key: string; title: string }): Entry => ({
  unitLabel: "Unit 201",
  dueDate: "2026-12-01",
  state: "due",
  ticked: true,
  lines: [{ chargeId: DUES, title: "Operating", fundName: "Operating", cents: 40000, payable: true }],
  ...over,
});
const roof = entry({ key: "self|u|2026-12-15", title: "Roof assessment", dueDate: "2026-12-15", lines: [{ chargeId: ROOF, title: "Roof assessment", fundName: "Roof", cents: 25000, payable: true }] });
const january = entry({ key: "self|u|2027-01-01", title: "January dues", dueDate: "2027-01-01", state: "upcoming", ticked: false, lines: [{ chargeId: JAN, title: "Operating", fundName: "Operating", cents: 40000, payable: true }] });
const summary = (subtotalCents: number, feeCents: number) => ({ subtotalCents, creditUsedCents: 0, feeCents, totalCents: subtotalCents + feeCents });

function answer(over: Partial<PayLinkBill> = {}): PayLinkBill {
  return {
    community: { name: "Oak Court HOA", logoUrl: null, accent: "#336699", slug: "oak-court" },
    testMode: true,
    units: ["Unit 201"],
    bills: [entry({ key: "self|u|2026-12-01", title: "December dues" }), roof, january],
    balance: { postedCents: 105000, onItsWayCents: 0, creditCents: 0, leftCents: 105000 },
    quotes: { us_bank_account: summary(65000, 300), card: summary(65000, 1950) },
    feeFree: { us_bank_account: false, card: false },
    cardPercentBps: 300,
    cardPaused: false,
    otherWays: "Mail a check to the office.",
    connectAccountId: "acct_1",
    livemode: false,
    receiptOnFile: true,
    hasAccount: false,
    expiresAt: "2027-02-10T12:00:00.000Z",
    ...over,
  };
}

let bill: PayLinkBill;
let getError: any;
let account: { next: string; url?: string };
const calls: Array<{ url: string; body: any }> = [];
const cents: Record<string, number> = { [DUES]: 40000, [ROOF]: 25000, [JAN]: 40000 };
const quoteFor = (body: any) => {
  const subtotal = body.amountCents ?? body.chargeIds.reduce((s: number, id: string) => s + cents[id]!, 0);
  const fee = body.method === "card" ? Math.round(subtotal * 0.03) : 300;
  return {
    lines: body.chargeIds.map((id: string) => ({ chargeId: id, fundId: "", title: "Operating", cents: cents[id], kind: "charge", owesCents: cents[id] })),
    creditUsedCents: 0,
    subtotalCents: subtotal,
    feeCents: fee,
    absorbedFeeCents: 0,
    totalCents: subtotal + fee,
    feeReason: "owner_pays",
  };
};
vi.stubGlobal(
  "$fetch",
  vi.fn(async (url: string, o: any = {}) => {
    calls.push({ url, body: o.body });
    if (url === `/api/pay/${TOKEN}`) {
      if (getError) throw getError;
      return bill;
    }
    if (url === `/api/pay/${TOKEN}/quote`) return { quote: quoteFor(o.body), cardFunding: "unknown" };
    if (url === `/api/pay/${TOKEN}/intent`) return { id: "pi_1", clientSecret: "s", livemode: false, connectAccountId: "acct_1", quote: quoteFor(o.body), status: "requires_payment_method" };
    if (url === `/api/pay/${TOKEN}/account`) return account;
    if (url === "/api/pay/resend" && resendError) throw resendError;
    if (url === "/api/pay/resend") return { message: "If the association has an email for this home, a new link is on its way." };
    throw new Error(`unexpected ${url}`);
  }),
);

// Stripe's fields are Stripe's: ready as soon as mounted; `finish` says it paid.
let finish: (status: string) => void;
let cardProps: any;
const PaymentStripeCard = defineComponent({
  props: ["amount", "paymentType", "email", "clientSecret", "returnUrl", "reprice", "beforeConfirm", "deferredIntent", "stripeAccount", "livemode"],
  emits: ["state", "success", "error", "verify"],
  setup(props, { emit }) {
    cardProps = props;
    finish = (status) => emit("success", "pi_1", status);
    watch(() => true, () => emit("state", { ready: true, submitting: false }), { immediate: true });
    return () => h("form", { id: "payment-form" });
  },
});
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppButton = defineComponent({
  inheritAttrs: false,
  props: ["variant", "size", "as"],
  setup: (p, { slots, attrs }) => () => h(p.as ?? "button", { ...attrs, "data-variant": p.variant ?? "default" }, slots.default?.()),
});
const stub = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });

const { default: Methods } = await import("../../app/components/Payment/Methods.vue");
const { default: PayLinkPage } = await import("../../app/components/Payment/PayLinkPage.vue");

const settle = async () => {
  for (let i = 0; i < 6; i++) await flushPromises();
};
async function open(props: Record<string, unknown> = { token: TOKEN }) {
  const w = mount(PayLinkPage, {
    props,
    attachTo: document.body,
    global: {
      components: {
        PaymentMethods: Methods,
        PaymentStripeCard,
        PaymentBalanceLines: BalanceLines,
        PaymentPayLinkAutopay: PayLinkAutopay,
        AppGroupedList,
        AppGroupedField,
        AppGroupedRow,
        AppStatusDot,
        AppInput,
        AppButton,
      },
      stubs: { Icon: true, NuxtLink: stub("a"), PaymentTestModeBand: stub("div"), AppSwitch: true, PaymentWalletButtons: true, PaymentAutopayOffer: true },
    },
  });
  await settle();
  return w;
}
type Wrapper = Awaited<ReturnType<typeof open>>;
/** The filled buttons on screen: a page has one primary action (§6.2). */
const primaries = (w: Wrapper) => w.findAll("button[data-variant='default'], a[data-variant='default']");
/** Every control a thumb presses is at least 44 px tall (h-11, min-h-11, size-11). */
const targets = (w: Wrapper) =>
  w.findAll("button, a, input").filter((el) => !/(^|\s)(h-11|min-h-11|size-11)(\s|$)/.test(el.attributes("class") ?? "") && !el.element.closest(".grouped-row--button"));
const rowButtons = (w: Wrapper) => targets(w).filter((el) => !el.classes().includes("grouped-row"));
const pay = (w: Wrapper) => w.get("[data-testid='paylink-pay']");

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  calls.length = 0;
  bill = answer();
  getError = null;
  account = { next: "check_email" };
});

describe("the bill", () => {
  it("shows what is due, the bills with ticks, both methods and one Pay button", async () => {
    const w = await open();
    const text = w.text();
    expect(w.get("[data-testid='paylink-heading']").text()).toBe("$650.00 due");
    expect(text).toContain("Oak Court HOA");
    expect(text).toContain("Unit 201");
    expect(text).toContain("December dues");
    expect(text).toContain("Bank account");
    expect(text).toContain("$3.00 fee · Lowest fee");
    expect(text).toContain("3% fee");
    expect(text).toContain("Email receipt to (optional)");
    expect(text).toContain("Pay a different amount");
    expect(text).toContain("Link works until Feb 10, 2027.");
    expect(text).not.toContain("Sign in to pay with your saved bank");
    expect(text).not.toContain("Use this next time");
    expect(text).not.toContain("Pay ahead");
    expect(w.findAll("[data-testid='pay-bill-details']")).toHaveLength(0);
    expect(pay(w).text()).toBe("Pay $653.00");
    expect(primaries(w)).toHaveLength(1);
    expect(rowButtons(w).map((e) => e.html())).toEqual([]);
  });

  it("asks only the link's routes, with nothing that names a household, and makes no intent on opening", async () => {
    await open();
    expect(calls.map((c) => c.url)).toEqual([`/api/pay/${TOKEN}`, `/api/pay/${TOKEN}/quote`]);
    expect(Object.keys(calls[1]!.body).sort()).toEqual(["chargeIds", "method", "sheetId"]);
    // Stripe's fields load on the community's account with no intent yet.
    expect(cardProps).toMatchObject({ clientSecret: null, stripeAccount: "acct_1", livemode: false });
    expect(await cardProps.deferredIntent()).toBe("s");
    expect(calls.at(-1)!.url).toBe(`/api/pay/${TOKEN}/intent`);
    expect(Object.keys(calls.at(-1)!.body).sort()).toEqual(["chargeIds", "method", "quoteTotalCents", "sheetId"]);
    // Stripe's fields get no address: nothing typed here is the payer's identity.
    expect(cardProps.email).toBe("");
    expect(cardProps.returnUrl).toBe("/pay/return");
  });

  it("re-prices a new tick with the quote, and writes the intent only when Pay is pressed", async () => {
    const w = await open();
    calls.length = 0;
    await w.findAll("[data-testid='pay-bill']")[1]!.trigger("click");
    await settle();
    expect(calls.map((c) => c.url)).toEqual([`/api/pay/${TOKEN}/quote`]);
    expect(pay(w).text()).toBe("Pay $403.00");
    expect(cardProps.amount).toBe(40300);
    await cardProps.deferredIntent();
    expect(calls.at(-1)).toMatchObject({ url: `/api/pay/${TOKEN}/intent`, body: { chargeIds: [DUES], quoteTotalCents: 40300 } });
    // Pressed again after a refusal: the same intent, brought up to date, not a second one.
    await w.findAll("[data-testid='pay-bill']")[1]!.trigger("click");
    await settle();
    await cardProps.deferredIntent();
    expect(calls.at(-1)).toMatchObject({ url: `/api/pay/${TOKEN}/intent`, body: { paymentIntentId: "pi_1" } });
  });

  it("sends a typed receipt address with the intent, and stops a bad one", async () => {
    const w = await open();
    await w.get("[data-testid='pay-receipt-email']").setValue("not-an-address");
    await settle();
    expect(w.text()).toContain("Check this email address.");
    expect(pay(w).attributes("disabled")).toBeDefined();
    await w.get("[data-testid='pay-receipt-email']").setValue("Me@Example.com");
    await settle();
    calls.length = 0;
    await cardProps.deferredIntent();
    expect(calls.at(-1)!.body.receiptEmail).toBe("me@example.com");
  });

  it("offers the sign-in to a household with an account", async () => {
    bill = answer({ hasAccount: true });
    const w = await open();
    expect(w.text()).toContain("Sign in to pay with your saved bank");
  });

  it("says a bill on its way and one covered by credit, with no tick", async () => {
    bill = answer({
      bills: [
        entry({ key: "a|1", title: "November dues", state: "on_its_way", ticked: false, lines: [{ chargeId: DUES, title: "Operating", fundName: "Operating", cents: 40000, payable: false }] }),
        entry({ key: "a|2", title: "Parking", state: "covered", ticked: false, lines: [{ chargeId: JAN, title: "Parking", fundName: "Operating", cents: 0, payable: true }] }),
        roof,
      ],
      balance: { postedCents: 65000, onItsWayCents: 40000, creditCents: 0, leftCents: 25000 },
    });
    const w = await open();
    const settled = w.findAll("[data-testid='pay-settled']").map((r) => r.text());
    expect(settled[0]).toContain("November dues");
    expect(settled[0]).toContain("On its way");
    expect(settled[1]).toContain("Covered by your credit");
    expect(w.findAll("[data-testid='pay-bill']")).toHaveLength(1);
    expect(w.get("[data-testid='paylink-heading']").text()).toBe("$250.00 due");
  });

  it("offers to pay early when nothing is due, once the bill is ticked", async () => {
    bill = answer({ bills: [january], balance: { postedCents: 40000, onItsWayCents: 0, creditCents: 0, leftCents: 40000 } });
    const w = await open();
    expect(w.get("[data-testid='paylink-heading']").text()).toBe("Nothing is due right now");
    expect(w.text()).toContain("Next: January dues, $400.00 on Jan 1.");
    await w.get("[data-testid='pay-bill']").trigger("click");
    await settle();
    expect(pay(w).text()).toBe("Pay Early");
    expect(primaries(w)).toHaveLength(1);
  });

  it("has no action when nothing is owed", async () => {
    bill = answer({ bills: [], balance: { postedCents: 0, onItsWayCents: 0, creditCents: 0, leftCents: 0 } });
    const w = await open();
    expect(w.get("[data-testid='paylink-heading']").text()).toBe("Nothing to pay");
    expect(w.text()).toContain("This home owes nothing to Oak Court HOA today.");
    expect(primaries(w)).toHaveLength(0);
  });

  it("keeps the bank when cards are paused", async () => {
    bill = answer({ cardPaused: true });
    const w = await open();
    expect(w.text()).toContain("Card payments from this link are paused for a day.");
    expect(w.get("[data-testid='pay-method-card']").attributes("disabled")).toBeDefined();
    expect(w.get("[data-testid='pay-method-us_bank_account']").attributes("disabled")).toBeUndefined();
  });

  it("a card with no fee (a state that bans it) says No fee, and the bank is not called the lowest", async () => {
    bill = answer({ quotes: { us_bank_account: summary(65000, 300), card: summary(65000, 0) }, feeFree: { us_bank_account: false, card: true } });
    const w = await open();
    const card = w.get("[data-testid='pay-method-card']").text();
    const bank = w.get("[data-testid='pay-method-us_bank_account']").text();
    expect(card).toContain("No fee");
    expect(card).not.toContain("3% fee");
    expect(bank).not.toContain("Lowest fee");
  });

  it("with nothing to price, a fee-free card still says No fee", async () => {
    bill = answer({ quotes: { us_bank_account: null, card: null }, feeFree: { us_bank_account: false, card: true } });
    const w = await open();
    expect(w.get("[data-testid='pay-method-card']").text()).toContain("No fee");
    expect(w.get("[data-testid='pay-method-us_bank_account']").text()).not.toContain("Lowest fee");
  });

  it("a card fee the state allows reads as its percent until a card is entered", async () => {
    bill = answer();
    const w = await open();
    expect(w.get("[data-testid='pay-method-card']").text()).toContain("3% fee");
    expect(w.get("[data-testid='pay-method-us_bank_account']").text()).toContain("Lowest fee");
  });

  it("shows nothing about the person, whatever the answer were to carry", async () => {
    bill = { ...answer(), name: "Jane Owner", email: "jane.owner@example.com", phone: "555-0199", address: "12 Elm St", memberId: "22222222-2222-4222-8222-222222222222" } as never;
    const w = await open();
    for (const secret of ["Jane", "jane.owner", "555-0199", "Elm St", "22222222"]) expect(w.html()).not.toContain(secret);
  });
});

describe("after paying", () => {
  it("card: paid, the receipt's addresses, the lines, and one autopay button", async () => {
    const w = await open();
    await w.get("[data-testid='pay-receipt-email']").setValue("me@example.com");
    await settle();
    finish("succeeded");
    await settle();
    expect(w.text()).toContain("Paid. Thank you.");
    expect(w.text()).toContain("Receipt sent to the email the association has on file and to me@example.com.");
    expect(w.findAll("[data-testid='paylink-paid-line']")).toHaveLength(2);
    expect(w.text()).toContain("$653.00");
    expect(primaries(w)).toHaveLength(1);
    expect(rowButtons(w)).toHaveLength(0);
    await w.get("[data-testid='paylink-account']").trigger("click");
    await settle();
    expect(calls.at(-1)).toEqual({ url: `/api/pay/${TOKEN}/account`, body: {} });
    expect(w.text()).toContain("Check your email for a link to create your account.");
  });

  it("says so when there is no email on file, and Not Now closes the offer", async () => {
    bill = answer({ receiptOnFile: false, hasAccount: true });
    account = { next: "sign_in", url: "/auth/login?redirect=/oak-court/payments%23autopay" };
    const w = await open();
    finish("succeeded");
    await settle();
    expect(w.text()).toContain("The association has no email for this home.");
    expect(w.get("[data-testid='paylink-account']").text()).toBe("Sign In");
    await w.get("[data-testid='paylink-account']").trigger("click");
    await settle();
    expect(navigateTo).toHaveBeenCalledWith(account.url);
    await w.get("[data-testid='paylink-not-now']").trigger("click");
    expect(w.find("[data-testid='paylink-autopay']").exists()).toBe(false);
  });

  it("bank: on its way", async () => {
    const w = await open();
    finish("processing");
    await settle();
    expect(w.text()).toContain("On its way");
    expect(w.text()).toContain("Bank payments take up to 4 business days. We'll email the receipt when it clears.");
  });

  it("the receipt's button lands on the offer, and opening it posts nothing", async () => {
    const w = await open({ token: TOKEN, account: true });
    expect(w.find("[data-testid='paylink-account']").exists()).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/account"))).toBe(false);
  });

  it("Stripe's return address carries no link and reads no bill", async () => {
    const w = await open({ token: "return", returned: "succeeded" });
    expect(w.text()).toContain("Thank you");
    expect(calls).toEqual([]);
  });
});

describe("refusals", () => {
  const refused = (statusCode: number, reason: string, extra: Record<string, unknown> = {}) => ({ statusCode, data: { data: { reason, ...extra } } });

  it.each([
    [404, "invalid", "This link isn't valid", 1],
    [410, "links_off", "Paying from a link is off", 1],
    [404, "module_off", "Online payments are off", 0],
    [409, "quickbooks_leads", "Pay from your invoice", 0],
    [403, "demo", "Payments are turned off in the demo", 0],
    [409, "not_collecting", "Online payments aren't set up", 0],
    [429, "rate_limited", "Too many tries", 0],
    [500, "boom", "Something went wrong", 1],
  ])("%s %s", async (status, reason, heading, actions) => {
    getError = refused(status, reason);
    const w = await open();
    expect(w.get("h1").text()).toBe(heading);
    expect(primaries(w)).toHaveLength(actions);
    expect(rowButtons(w)).toHaveLength(0);
  });

  it.each([
    [410, "links_off", "Oak Court HOA has turned off paying from a link."],
    [404, "module_off", "Oak Court HOA doesn't take payments online."],
    [409, "quickbooks_leads", "Pay as your invoice from Oak Court HOA says."],
    [409, "not_collecting", "Oak Court HOA isn't set up to take payments online yet."],
  ])("%s %s names the community and its other ways to pay", async (status, reason, words) => {
    getError = refused(status, reason, { community: { name: "Oak Court HOA", slug: "oak-court" }, otherWays: "Mail a check to PO Box 12." });
    const w = await open();
    expect(w.text()).toContain(words);
    if (reason === "links_off") expect(w.get("[data-testid='paylink-signin']").attributes("href")).toBe("/auth/login?redirect=/oak-court/payments");
    else expect(w.get("[data-testid='paylink-other-ways']").text()).toContain("Mail a check to PO Box 12.");
    expect(primaries(w)).toHaveLength(reason === "links_off" ? 1 : 0);
  });

  it("a refusal with no community says the association", async () => {
    getError = refused(404, "module_off");
    const w = await open();
    expect(w.text()).toContain("The association doesn't take payments online.");
    expect(w.find("[data-testid='paylink-other-ways']").exists()).toBe(false);
  });

  it("an expired link emails a new one and gives the same answer either way", async () => {
    getError = refused(410, "expired", { canResend: true });
    const w = await open();
    expect(w.text()).toContain("Links work for 60 days.");
    await w.get("[data-testid='paylink-resend']").trigger("click");
    await settle();
    expect(calls.at(-1)).toEqual({ url: "/api/pay/resend", body: { handle: TOKEN } });
    expect(w.text()).toContain("If the association has an email for this home, a new link is on its way.");
    expect(w.find("[data-testid='paylink-resend']").exists()).toBe(false);
  });

  it("a new link that could not be sent says so and keeps the button to try again", async () => {
    getError = refused(410, "expired", { canResend: true });
    const w = await open();
    resendError = droppedRequest();
    await w.get("[data-testid='paylink-resend']").trigger("click");
    await settle();
    resendError = null;
    expect(w.text()).toContain("Try again in a few minutes.");
    await w.get("[data-testid='paylink-resend']").trigger("click");
    await settle();
    expect(w.text()).toContain("a new link is on its way.");
    expect(w.text()).not.toContain("Try again in a few minutes.");
  });

  it("an expired link that cannot be sent again has no button", async () => {
    getError = refused(410, "expired", { canResend: false });
    const w = await open();
    expect(primaries(w)).toHaveLength(0);
  });

  it("the expired code page sends its handle", async () => {
    const w = await open({ only: "expired", handle: "h_1" });
    await w.get("[data-testid='paylink-resend']").trigger("click");
    await settle();
    expect(calls).toEqual([{ url: "/api/pay/resend", body: { handle: "h_1" } }]);
  });

  it("the invalid page takes a code from a letter, or says to wait", async () => {
    const w = await open({ only: "invalid" });
    await w.get("[data-testid='paylink-code']").setValue("K7M2-QX9R-4T");
    await w.get("form").trigger("submit");
    expect(navigateTo).toHaveBeenCalledWith("/p/K7M2-QX9R-4T", { external: true });
    const waiting = await open({ only: "invalid", wait: true });
    expect(waiting.text()).toContain("Wait a few minutes and try again.");
  });
});
