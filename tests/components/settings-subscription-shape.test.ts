/**
 * Subscription in the settings shape (docs/plan-ux-rollout.md W12.1, 2.9
 * Settings): the Organization tab's plan as grouped fields with add-on switches
 * inline, and /settings/subscription as headed grouped lists. The billing
 * actions are the same handlers on the same routes as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, resolveComponent, Suspense, watch } from "vue";
import { SegmentedStandIn, PageHeaderStandIn } from "../helpers/stand-ins";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => {
  const pass = { setup: (_: unknown, { slots }: any) => () => slots.default?.() };
  return { Dialog: pass, DialogDescription: pass, DialogHeader: pass, DialogTitle: pass };
});

const confirmMock = vi.fn(async (_o?: unknown) => true);
vi.mock("#core/app/composables/useConfirm", () => ({ useConfirm: () => ({ confirm: confirmMock }) }));
const setAddon = vi.fn(async () => {});
vi.stubGlobal("useOrgStorage", () => ({ getMeter: vi.fn(async () => ({ usedBytes: 0, limitBytes: null })), setAddon }));
vi.mock("#core/app/composables/useStorageFormat", () => ({ useStorageFormat: () => ({ formatFileSize: (n: number) => `${n} B` }) }));

const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));
// What a page drawn on the server must ask with: plain $fetch carries no sign-in there.
const requestFetch = vi.fn();
vi.stubGlobal("useRequestFetch", () => requestFetch);
const route = { query: {} as Record<string, string> };
const replace = vi.fn();
const refreshMemberships = vi.fn(async () => {});
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useRouter", () => ({ replace }));
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ email: "board@elm.example" }) }));
const org = ref<Record<string, unknown>>({ subscription_status: "active", is_free_account: false });
vi.stubGlobal("useSelectedOrg", async () => ({ currentOrg: computed(() => ({ organization: org.value })), selectedOrgId: ref("o1"), refreshMemberships }));
const QUOTE = {
  cycle: "monthly",
  units: 40,
  band: { slug: "b2", name: "Mid", minUnits: 26, maxUnits: 75, contactOnly: false },
  monthly: { available: true, periodAmount: 149, onboardingAmount: 1500, firstInvoiceCents: 164900 },
  annual: { available: true, periodAmount: 1490, firstInvoiceCents: 149000 },
  ladder: [
    { slug: "b1", name: "Small", minUnits: 1, maxUnits: 25, priceMonthly: 99, priceYearly: 990, contactOnly: false, current: false },
    { slug: "b2", name: "Mid", minUnits: 26, maxUnits: 75, priceMonthly: 149, priceYearly: 1490, contactOnly: false, current: true },
  ],
};
const quote = ref<Record<string, unknown>>(QUOTE);
const refreshQuote = vi.fn(async () => {});
vi.stubGlobal("useAsyncData", async (_key: string, read: () => unknown) => {
  read();
  return { data: quote, pending: ref(false), error: ref(null), refresh: refreshQuote };
});

const { default: SubscriptionSettingsCard } = await import("../../app/components/Settings/SubscriptionSettingsCard.vue");
const { default: SubscriptionPage } = await import("../../app/pages/settings/subscription.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "to", "button", "icon", "trailing", "status", "statusLabel"],
  setup: (p, { attrs }) => () => h(p.to ? "a" : "button", { ...(p.to ? { href: p.to } : { type: "button" }), ...attrs }, [p.title, " · ", p.meta, " · ", p.trailing]),
});
const Field = defineComponent({
  props: ["label", "value", "strong"],
  setup: (p, { slots }) => () => h("div", { "data-field": p.label }, [h("dt", p.label), h("dd", slots.default?.() ?? p.value)]),
});
const List = defineComponent({
  inheritAttrs: false,
  props: ["as", "empty", "emptyTitle"],
  setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, p.empty ? [p.emptyTitle, slots["empty-actions"]?.()] : slots.default?.()),
});
const Switch = defineComponent({
  inheritAttrs: false,
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("button", { type: "button", role: "switch", "aria-label": attrs["aria-label"], "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = {
  AppGroupedList: List,
  AppGroupedRow: Row,
  AppGroupedField: Field,
  AppSwitch: Switch,
  AppButton: Button,
  AppBadge: pass("span"),
  AppSegmentedControl: SegmentedStandIn,
  AppPageHeader: PageHeaderStandIn,
  AppDialogContent: pass(),
  PageContainer: pass(),
  PaymentStripeModeBadge: pass("span"),
  PaymentStripeCard: pass(),
  Icon: pass("i"),
};

beforeEach(() => {
  setAddon.mockClear();
  fetchMock.mockReset();
  requestFetch.mockClear();
  org.value = { subscription_status: "active", is_free_account: false };
});

describe("Organization › Subscription tab", () => {
  const ORG = { id: "o1", subscription_status: "active", billing_cycle: "month", member_count: 12, subscription_plan: { name: "Standard", description: "All features", price_monthly: 49 }, active_addons: {} };

  it("shows the plan as grouped fields and the same billing controls as before, with no card", async () => {
    const w = mount(SubscriptionSettingsCard, { props: { organization: ORG as any }, global: { stubs } });
    await flushPromises();
    expect(w.find("[data-field=Plan]").text()).toContain("Standard");
    expect(w.find("[data-field=Price]").text()).toContain("$49.00 per month");
    expect(w.find("[data-field=Members]").text()).toContain("12");
    const upgrade = w.findAll("button").find((b) => b.text().includes("Upgrade Plan"))!;
    const manage = w.findAll("button").find((b) => b.text().includes("Manage Billing"))!;
    expect(upgrade.attributes("disabled")).toBeDefined();
    expect(manage.attributes("disabled")).toBeDefined();
  });

  it("a comped community reads Comped, as the Settings glance does, with no trial or price", async () => {
    const comped = { ...ORG, subscription_status: "trial", is_free_account: true, subscription_plan: null };
    const w = mount(SubscriptionSettingsCard, { props: { organization: comped as any }, global: { stubs } });
    await flushPromises();
    expect(w.find("[data-field=Plan]").text()).toContain("Comped");
    expect(w.find("[data-testid=subscription-card-status]").text()).toBe("Comped");
    expect(w.find("[data-field=Price]").exists()).toBe(false);
    expect(w.find("[data-testid=subscription-trial]").exists()).toBe(false);
  });

  it("an add-on switch saves as it flips, through the same storage call", async () => {
    const w = mount(SubscriptionSettingsCard, { props: { organization: ORG as any }, global: { stubs } });
    await flushPromises();
    const sw = w.find("[data-addon-row] [role=switch]");
    const key = w.find("[data-addon-row]").attributes("data-addon-row");
    await sw.trigger("click");
    await flushPromises();
    expect(setAddon).toHaveBeenCalledWith(key, true);
    expect(w.find("[data-addon-row] [role=switch]").attributes("aria-checked")).toBe("true");
  });
});

describe("phone add-ons on the card", () => {
  const PHONE_ORG = { id: "o1", subscription_status: "active", billing_cycle: "month", member_count: 12, subscription_plan: { name: "Standard" }, active_addons: { phone_line: true, phone_voice: true } };
  const row = (w: any, key: string) => w.find(`[data-addon-row=${key}] [role=switch]`);

  it("lists both phone add-ons with their prices", async () => {
    const w = mount(SubscriptionSettingsCard, { props: { organization: { ...PHONE_ORG, active_addons: {} } as any }, global: { stubs } });
    await flushPromises();
    expect(w.find("[data-addon-row=phone_line]").text()).toContain("$19/mo");
    expect(w.find("[data-addon-row=phone_voice]").text()).toContain("$6/mo");
  });

  it("turning the line on goes straight through setAddon, with no question", async () => {
    confirmMock.mockClear();
    const w = mount(SubscriptionSettingsCard, { props: { organization: { ...PHONE_ORG, active_addons: {} } as any }, global: { stubs } });
    await flushPromises();
    await row(w, "phone_line").trigger("click");
    await flushPromises();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(setAddon).toHaveBeenCalledWith("phone_line", true);
  });

  it("asks before turning the line off, and does nothing on Cancel", async () => {
    confirmMock.mockClear();
    confirmMock.mockResolvedValueOnce(false);
    const w = mount(SubscriptionSettingsCard, { props: { organization: PHONE_ORG as any }, global: { stubs } });
    await flushPromises();
    await row(w, "phone_line").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(setAddon).not.toHaveBeenCalled();
    expect(row(w, "phone_line").attributes("aria-checked")).toBe("true");
  });

  it("turns the line off on a yes, and the voice shows off with it", async () => {
    const w = mount(SubscriptionSettingsCard, { props: { organization: PHONE_ORG as any }, global: { stubs } });
    await flushPromises();
    await row(w, "phone_line").trigger("click");
    await flushPromises();
    expect(setAddon).toHaveBeenCalledWith("phone_line", false);
    expect(row(w, "phone_line").attributes("aria-checked")).toBe("false");
    expect(row(w, "phone_voice").attributes("aria-checked")).toBe("false");
  });
});

describe("/settings/subscription", () => {
  const mountPage = async () => {
    const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(SubscriptionPage) }) }), { global: { stubs } });
    await flushPromises();
    return w;
  };

  it("is one surface of headed grouped lists, the ladder a row per band", async () => {
    const w = await mountPage();
    expect(w.findAll("[data-testid=subscription-surface]")).toHaveLength(1);
    expect(w.find("[data-testid=subscription-status]").text()).toBe("Active");
    expect(w.find("[data-testid=subscription-band]").text()).toBe("Mid");
    expect(w.find("[data-testid=subscription-price]").text()).toContain("$149");
    const ladder = w.findAll("[data-testid=subscription-ladder] li");
    expect(ladder).toHaveLength(2);
    expect(ladder[1]!.text()).toContain("Mid · yours");
    expect(w.find("a[href='mailto:support@hoaconnect.info']").exists()).toBe(true);
  });

  it("asks for the price with the sign-in, so opening or refreshing the page works", async () => {
    await mountPage();
    expect(requestFetch).toHaveBeenCalledWith("/api/org/billing/band", { query: { organizationId: "o1" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("back from paying, it says so instead of asking again, until the community is active", async () => {
    vi.useFakeTimers();
    try {
      org.value = { subscription_status: "trial", is_free_account: false, trial_ends_at: "2026-12-30T00:00:00Z" };
      route.query = { redirect_status: "succeeded", payment_intent_client_secret: "pi_secret" };
      const w = await mountPage();
      expect(w.find("[data-testid=subscription-paid]").text()).toContain("no need to pay again");
      expect(w.find("[data-testid=subscription-subscribe]").exists()).toBe(false);
      expect(replace).toHaveBeenCalledWith({ query: { redirect_status: "succeeded" } });

      refreshMemberships.mockImplementation(async () => void (org.value = { subscription_status: "active", is_free_account: false }));
      await vi.advanceTimersByTimeAsync(2000);
      expect(w.find("[data-testid=subscription-paid]").exists()).toBe(false);
      expect(w.find("[data-testid=subscription-status]").text()).toBe("Active");
      expect(refreshQuote).toHaveBeenCalledTimes(1);
      const asked = refreshMemberships.mock.calls.length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(refreshMemberships).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
      route.query = {};
    }
  });

  it("a yearly subscriber reads the yearly price, with no first-invoice fee", async () => {
    org.value = { subscription_status: "active", is_free_account: false };
    quote.value = { ...QUOTE, cycle: "annual" };
    const w = await mountPage();
    expect(w.find("[data-testid=subscription-price]").text()).toContain("$1,490");
    expect(w.text()).toContain("/year");
    expect(w.text()).not.toContain("onboarding");
    quote.value = QUOTE;
  });

  it("Manage billing opens the Stripe portal through the same route", async () => {
    fetchMock.mockResolvedValue({ url: "" });
    const w = await mountPage();
    expect(w.find("[data-testid=subscription-subscribe]").exists()).toBe(false);
    await w.find("[data-testid=subscription-manage-billing]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/stripe/portal", { method: "POST", body: { organizationId: "o1" } });
  });

  it("Subscribe starts the band checkout through the same route", async () => {
    org.value = { subscription_status: "trial", is_free_account: false, trial_ends_at: "2026-12-30T00:00:00Z" };
    fetchMock.mockResolvedValue({ clientSecret: null, firstInvoiceCents: 14900, band: { name: "Mid" } });
    const w = await mountPage();
    expect(w.find("[data-testid=subscription-manage-billing]").exists()).toBe(false);
    await w.find("[data-testid=subscription-subscribe]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/stripe/subscribe-band", {
      method: "POST",
      body: { organizationId: "o1", interval: "monthly", onboarding: "standard" },
    });
  });
});
