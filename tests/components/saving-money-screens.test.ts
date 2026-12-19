/**
 * What the money screens did around a save (docs/spec-saving-state.md): a pick
 * or a switch that snapped back, a sheet that closed on a refusal, a page that
 * became a spinner on the reread and dropped what was chosen beside it, and
 * row actions that could be sent twice. Each case fails on the code before
 * useSaving. `useAsyncData` here is close to Nuxt's: `refresh` goes through
 * "pending" and keeps the old data, which is what made the pages blank.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, ref, Suspense, watch, type Ref } from "vue";
import AppButton from "~/components/App/Button.vue";
import { SegmentedStandIn, TabLineStandIn, EmptyStandIn, GroupedFieldStandIn, PageHeaderStandIn, StatusDotStandIn } from "../helpers/stand-ins";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));
const stripeApi = vi.hoisted(() => ({ confirmSetup: vi.fn(), confirmPayment: vi.fn() }));
vi.mock("@stripe/stripe-js", () => ({
  loadStripe: async () => ({
    confirmSetup: stripeApi.confirmSetup,
    confirmPayment: stripeApi.confirmPayment,
    elements: () => ({
      create: () => ({ on: (e: string, fn: () => void) => e === "ready" && fn(), mount: () => {} }),
      getElement: () => null,
    }),
  }),
}));

// ── The server ──────────────────────────────────────────────────────────────
type Call = { url: string; method: string; body: any; query: any };
let calls: Call[] = [];
let answer: (c: Call) => unknown = () => ({});
const writes = () => calls.filter((c) => c.method !== "GET");
vi.stubGlobal("$fetch", (url: string, o: any = {}) => {
  const c = { url, method: o.method ?? "GET", body: o.body, query: o.query };
  calls.push(c);
  return (async () => answer(c))();
});
/** An answer held until told. */
function held<T = unknown>() {
  let done!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((done = a), (fail = b)));
  return { promise, done, fail };
}

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useRequestFetch", () => (globalThis as any).$fetch);
vi.stubGlobal("useAsyncData", (_key: unknown, handler: () => Promise<unknown>, opts: any = {}) => {
  const data = ref(opts.default?.() ?? null) as Ref<unknown>;
  const status = ref("pending");
  const error = ref<unknown>(null);
  const refresh = async () => {
    status.value = "pending";
    try {
      data.value = await handler();
      error.value = null;
      status.value = "success";
    } catch (e) {
      error.value = e;
      status.value = "error";
    }
  };
  const first = refresh();
  for (const w of opts.watch ?? []) watch(w, () => void refresh());
  const out = { data, status, error, refresh, pending: computed(() => status.value === "pending") };
  return Object.assign(first.then(() => out), out);
});
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true) }));
vi.stubGlobal("useCapabilities", () => ({ can: () => true }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
vi.stubGlobal("useRoute", () => ({ query: {}, params: { accountId: "acc1" } }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
vi.stubGlobal("useBillingMemberships", () => ({ accounts: ref([{ id: "acc1", role: "owner" }]) }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { stripePublicKey: "pk_test", agencyPriceIdMonthly: "p" } }));
vi.stubGlobal("useDirectusFiles", () => ({ getAuthUrl: () => "" }));
vi.stubGlobal("useDeskLink", () => ({ copyDeskLink: vi.fn() }));
const promptMock = vi.fn();
vi.stubGlobal("useConfirm", () => ({ confirm: async () => true, alert: async () => {}, prompt: promptMock }));

// ── Stand-ins ───────────────────────────────────────────────────────────────
const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map((s) => s?.({}))) });
const Item = defineComponent({ inheritAttrs: false, emits: ["select"], setup: (_, { slots, attrs, emit }) => () => h("button", { ...attrs, role: "menuitem", onClick: () => emit("select") }, slots.default?.()) });
const AppSwitch = defineComponent({
  inheritAttrs: false,
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("button", { ...attrs, role: "switch", disabled: p.disabled, "aria-checked": String(!!p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const AppBottomSheet = defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet" }, [slots.default?.(), slots.footer?.()]) : null) });
const components = {
  AppButton, AppSwitch, AppBottomSheet, DropdownMenuItem: Item,
  AppEmptyState: EmptyStandIn,
  AppStatusDot: StatusDotStandIn,
  AppPageHeader: PageHeaderStandIn,
  AppGroupedField: GroupedFieldStandIn,
  ...Object.fromEntries(["PageContainer", "AppGroupedList", "AppGroupedRow", "DropdownMenu", "DropdownMenuTrigger", "AppDropdownMenuContent", "AppDeskOnly", "Label", "Icon", "NuxtLink"].map((n) => [n, pass()])),
  AppTabLine: TabLineStandIn,
  AppSegmentedControl: SegmentedStandIn,
};
const stubs = Object.fromEntries(
  ["SweepCard", "BankReadyToRecord", "BankPayoutsToConfirm", "BankPaymentNames", "BankPartySheet", "ReceivablesRecordPaymentSheet", "BankPaymentNameSheet", "FundsFundSelect", "PastBooksStatementAccounts", "QuickBooksSyncRuns", "PaymentRefundSheet", "OpeningPaidAheadSheet", "TransferKindChoice", "DateInput", "BankDepositSeen", "BillingAccountSubscribe", "MissingRecords", "AppDataTable", "BookkeeperPackCard", "ReportUploadSheet"].map((n) => [n, true]),
);

const open: VueWrapper[] = [];
async function show(load: () => Promise<{ default: unknown }>, props: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const C = (await load()).default as any;
  const given = ref(props);
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(C, given.value) }) }), {
    attachTo: document.body,
    global: { components: { ...components, ...(more as any) }, stubs },
  });
  open.push(w);
  await flushPromises();
  return { w, given };
}
const button = (w: any, text: string) => w.findAll("button").find((b: any) => b.text() === text)!;
const refusal = { data: { message: "No." } };

beforeEach(() => {
  open.splice(0).forEach((w) => w.unmount());
  calls = [];
  answer = () => ({});
  vi.clearAllMocks();
});

describe("Bank", () => {
  it("PayoutMatch: the bank row a person picked survives a refusal and its reread", async () => {
    const payout = () => ({ id: "p1", matched: null, candidates: [{ transactionId: "t1", amount: 5, date: "2026-12-01", accountName: "A" }, { transactionId: "t2", amount: 5, date: "2026-12-02", accountName: "B" }] });
    answer = () => Promise.reject(refusal);
    const { w, given } = await show(() => import("~/components/Bank/PayoutMatch.vue"), { orgId: "org1", payout: payout(), canMatch: true });
    await w.get("select").setValue("t2");
    await button(w, "Confirm Match").trigger("click");
    await flushPromises();
    given.value = { ...given.value, payout: payout() }; // the reread: the same rows, new objects
    await flushPromises();
    expect((w.get("select").element as HTMLSelectElement).value).toBe("t2");
    await button(w, "Confirm Match").trigger("click");
    expect(writes().map((c) => c.body.transactionId)).toEqual(["t2", "t2"]);
  });

  it("BankMatches: a refused transfer keeps the sheet open, and the list up", async () => {
    const pair = { out: { id: "o1", date: "2026-12-01", accountName: "A" }, in: { id: "i1", date: "2026-12-01", accountName: "B" }, amount: 10, fromFund: { name: "Operating" }, toFund: { name: "Reserve" }, sameFund: false, recorded: null, days: 0 };
    const list = { viewer: { canMatch: true }, transfers: [pair], deposits: [], expenses: [] };
    const post = held();
    answer = (c) => (c.method === "POST" ? post.promise : list);
    const { w } = await show(() => import("~/components/Bank/BankMatches.vue"), { orgId: "org1", version: 0 });
    await button(w, "Confirm").trigger("click");
    await w.get("[data-testid=pair-kind-form]").trigger("submit");
    await flushPromises();
    expect(w.get("[data-testid=pair-kind-form] [type=submit]").text()).toBe("Saving…");
    const reread = held();
    answer = () => reread.promise;
    post.fail(refusal);
    await flushPromises();
    expect(w.find("[data-testid=bank-transfer-proposals]").exists()).toBe(true);
    reread.done(list);
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("No.");
    expect(w.find("[data-testid=pair-kind-form]").exists()).toBe(true);
  });

  const account = { id: "a1", connection: "c1", name: "Checking", mask: "1", fund: null, owner_visible: false, receives_payments: false, status: "active" };
  const bankAnswer = (a = account) => ({ connections: [{ id: "c1", label: "First Bank", status: "active" }], accounts: [a] });

  it("BankSettings: a switch shows its new side at once and the page stays up for the reread", async () => {
    answer = (c) => (c.url.includes("past-books") ? null : bankAnswer());
    const { w } = await show(() => import("~/components/Bank/BankSettings.vue"));
    const sw = () => w.get('[aria-label="Owners see the balance"]');
    const patch = held();
    const reread = held();
    answer = (c) => (c.method === "PATCH" ? patch.promise : reread.promise);
    await sw().trigger("click");
    await flushPromises();
    expect(sw().attributes("aria-checked")).toBe("true");
    patch.done({});
    await flushPromises();
    expect(sw().attributes("aria-checked")).toBe("true");
    reread.done(bankAnswer({ ...account, owner_visible: true }));
    await flushPromises();
    expect(sw().attributes("aria-checked")).toBe("true");
    expect(sw().attributes("disabled")).toBeUndefined();
  });

  it("BankSettings: a consent that is ending says by when, and a bank we can no longer reach can be removed", async () => {
    const list = { connections: [{ id: "c1", label: "First Bank", provider: "stripe_fc", status: "active", deactivates_on: "2027-01-12" }], accounts: [account] };
    answer = (c) => (c.url.includes("past-books") ? null : list);
    const { w } = await show(() => import("~/components/Bank/BankSettings.vue"));
    expect(w.get("[data-testid=bank-relink]").text()).toContain("Reconnect by Jan 12, 2027");
    answer = (c) => (c.method === "DELETE" && !c.query.forget ? Promise.reject({ data: { reason: "provider_auth" } }) : list);
    await button(w, "Disconnect").trigger("click");
    await flushPromises();
    expect(writes().map((c) => c.query.forget ?? false)).toEqual([false, true]);
    expect(toast.success).toHaveBeenCalledWith("Bank removed");
  });

  it("BankSettings: an account that stopped is named beside Reconnect", async () => {
    const savings = { ...account, id: "a2", name: "Savings", mask: "1234" };
    answer = (c) =>
      c.url.includes("past-books") ? null : { connections: [{ id: "c1", label: "First Bank", provider: "stripe_fc", status: "active", stopped: ["a2"] }], accounts: [account, savings] };
    const { w } = await show(() => import("~/components/Bank/BankSettings.vue"));
    const notice = w.get("[data-testid=bank-relink]").text();
    expect(notice).toContain("Savings ••1234 stopped updating.");
    expect(notice).toContain("Reconnect");
    expect(notice).not.toContain("Checking");
  });

  it("BankSettings: Connect says so, once, while the bank is saved after its window closes", async () => {
    let onSuccess!: (t: string, m: unknown) => void;
    vi.stubGlobal("Plaid", { create: (cfg: any) => ((onSuccess = cfg.onSuccess), { open() {} }) });
    const post = held();
    answer = (c) => (c.url.endsWith("link-token") ? { demo: false, linkToken: "lt" } : c.method === "POST" ? post.promise : c.url.includes("past-books") ? null : bankAnswer());
    const { w } = await show(() => import("~/components/Bank/BankSettings.vue"));
    await w.get("[data-testid=bank-connect]").trigger("click");
    await flushPromises();
    void onSuccess("public", {});
    await flushPromises();
    expect(w.get("[data-testid=bank-connect]").text()).toBe("Connecting…");
    await w.get("[data-testid=bank-connect]").trigger("click");
    await flushPromises();
    expect(calls.filter((c) => c.url.endsWith("link-token"))).toHaveLength(1);
    post.done({});
    await flushPromises();
    expect(w.get("[data-testid=bank-connect]").text()).toContain("Connect a Bank");
  });

  it("BankFeed: a row action is sent once, the page stays up, and Show More's rows are read again", async () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, amount: 5, date: "2026-12-01", match_kind: "none", party: null, suggestions: i ? [] : [{ kind: "unit", id: "u1", label: "Unit 1" }] }));
    const reads = (c: Call) => (c.url.endsWith("/transactions") ? { transactions: rows(Number(c.query.limit)), hasMore: true } : c.url.endsWith("/accounts") ? bankAnswer() : {});
    answer = reads;
    const { w } = await show(() => import("~/components/Bank/BankFeed.vue"), {}, { BankMatches: pass() });
    await button(w, "Show More").trigger("click");
    await flushPromises();
    const post = held();
    const reread = held();
    answer = (c) => (c.method === "POST" ? post.promise : c.url.endsWith("/accounts") ? reread.promise : reads(c));
    const suggest = () => w.get("[data-testid=bank-row-suggestions] button");
    await suggest().trigger("click");
    await suggest().trigger("click");
    await flushPromises();
    expect(writes()).toHaveLength(1);
    expect(suggest().text()).toBe("Saving…");
    post.done({});
    await flushPromises();
    expect(w.find("[data-testid=bank-feed-rows]").exists()).toBe(true);
    reread.done(bankAnswer());
    await flushPromises();
    expect(w.findAll("[data-testid=bank-feed-rows] > li")).toHaveLength(50);
  });

  it("PaymentNames: Put Back is sent once, and the first name's reread keeps the section", async () => {
    const past = { canEdit: true, names: [{ id: "n1", name: "A LLC", end_date: "2026-01-01", party: null }] };
    answer = () => past;
    const { w } = await show(() => import("~/components/Bank/PaymentNames.vue"), { orgId: "org1" });
    await w.findAll("button").find((b: any) => b.attributes("aria-expanded") !== undefined)!.trigger("click");
    const patch = held();
    answer = (c) => (c.method === "PATCH" ? patch.promise : past);
    await button(w, "Put Back").trigger("click");
    await w.get("[data-testid=payment-names-past] button").trigger("click");
    await flushPromises();
    expect(writes()).toHaveLength(1);

    answer = () => ({ canEdit: true, names: [] });
    const two = await show(() => import("~/components/Bank/PaymentNames.vue"), { orgId: "org1", version: 0 });
    answer = () => new Promise(() => {});
    two.given.value = { orgId: "org1", version: 1 };
    await flushPromises();
    expect(two.w.find("[data-testid=payment-names]").exists()).toBe(true);
  });
});

describe("QuickBooks", () => {
  it("matching one customer keeps the picks on the others and the notice", async () => {
    const status = { link: { status: "active", companyName: "Co" }, access: { canMatchCustomers: true, canConnect: true }, unmatched: 2, unmapped: 0 };
    const customer = (id: string) => ({ id, displayName: id, status: "unmatched", suggestion: null });
    const customers = { frozen: false, customers: [customer("c1"), customer("c2")], units: [{ id: "u1", unitNumber: "1", owners: [{ memberId: "m1", name: "Pat" }] }] };
    const reads = (c: Call) => (c.url.endsWith("/customers") ? customers : status);
    answer = reads;
    const Matching = (await import("~/components/QuickBooks/CustomerMatching.vue")).default;
    const AppTabLine = defineComponent({ emits: ["update:modelValue"], setup: (_, { emit }) => () => h("button", { id: "to-customers", onClick: () => emit("update:modelValue", "customers") }) });
    const { w } = await show(() => import("~/components/QuickBooks/QuickBooksSettings.vue"), {}, { QuickBooksCustomerMatching: Matching, AppTabLine });
    await w.get("#to-customers").trigger("click");
    await flushPromises();
    await w.get("#unit-c1").setValue("u1");
    await w.get("#unit-c2").setValue("u1");
    await w.findAll("button").filter((b: any) => b.text() === "Confirm")[0]!.trigger("click");
    await flushPromises();
    expect((w.get("#unit-c2").element as HTMLSelectElement).value).toBe("u1");
    expect(w.get('p[role="status"]').text()).toContain("c1 matched to unit 1.");
  });

  it("the fund mapping stays up through its reread and says it saved", async () => {
    const funds = { canEdit: true, frozen: false, classes: [], items: [{ qboId: "i1", name: "Dues", fundId: null, requestType: null, mapped: false }], funds: [] };
    answer = () => funds;
    const { w } = await show(() => import("~/components/QuickBooks/FundMapping.vue"), { orgId: "org1" }, { QuickBooksFundPicker: pass() });
    const type = w.get("#type-i1");
    await type.setValue((type.element as HTMLSelectElement).options[1]!.value);
    const reread = held();
    answer = (c) => (c.method === "PUT" ? {} : reread.promise);
    await w.get("[data-testid=qbo-funds-save]").trigger("click");
    await flushPromises();
    expect(w.find("#type-i1").exists()).toBe(true);
    expect(w.text()).toContain("Saved. New invoices");
  });
});

describe("Receivables", () => {
  const payment = (i: number) => ({ id: `p${i}`, amount: 5, method: "check", offline: true, status: "succeeded", reference: "1001", receivedOn: "2026-12-01", allocations: [] });

  it("PaymentsTab: the reference is written from inside the prompt, and Show More's rows stay", async () => {
    answer = (c) => ({ payments: Array.from({ length: Number(c.query.limit) }, (_, i) => payment(i + Number(c.query.offset ?? 0))), hasMore: true });
    const { w } = await show(() => import("~/components/Receivables/PaymentsTab.vue"), { orgId: "org1", canRecord: true, canReverse: false, version: 0 });
    await button(w, "Show More").trigger("click");
    await flushPromises();
    const rows = () => w.findAll('[role="menuitem"]').filter((b: any) => b.text() === "Edit reference");
    expect(rows()).toHaveLength(50);
    const reads = answer;
    // A refusal has to reach the prompt, which then keeps the text on screen.
    answer = (c) => (c.method === "PATCH" ? Promise.reject(refusal) : reads(c));
    let refused: unknown;
    promptMock.mockImplementation(async (o: any) => (await o.save("1042").catch((e: unknown) => (refused = e)), null));
    await rows()[40]!.trigger("click");
    await flushPromises();
    expect(refused).toBe(refusal);
    answer = (c) => (c.method === "PATCH" ? {} : reads(c));
    promptMock.mockImplementation(async (o: any) => (await o.save("1042"), "1042"));
    await rows()[40]!.trigger("click");
    await flushPromises();
    expect(writes().at(-1)).toMatchObject({ url: "/api/org/payments/p40", body: { reference: "1042" } });
    expect(rows()).toHaveLength(50);
  });

  it("ReceiveTab and DepositsTab stay up through the reread after a write", async () => {
    answer = (c) => (c.url.endsWith("/deposits") ? { deposits: [] } : { payments: [] });
    const receive = await show(() => import("~/components/Receivables/ReceiveTab.vue"), { orgId: "org1", canRecord: true, version: 0 });
    answer = (c) => (c.method === "POST" ? {} : new Promise(() => {}));
    await receive.w.get("[data-testid=open-deposit-btn]").trigger("click");
    await flushPromises();
    expect(receive.w.get("[data-testid=open-deposit-btn]").text()).toBe("Opening…");

    answer = (c) => (c.url.endsWith("/deposits") ? { deposits: [{ id: "d1", status: "open", count: 0, total: 0 }] } : {});
    const deposits = await show(() => import("~/components/Receivables/DepositsTab.vue"), { orgId: "org1", canRecord: true, version: 0 });
    answer = (c) => (c.method === "PATCH" ? {} : new Promise(() => {}));
    await button(deposits.w, "Void deposit").trigger("click");
    await flushPromises();
    expect(deposits.w.find("[data-testid=deposits-list]").exists()).toBe(true);
  });
});

describe("Opening, billing and reports", () => {
  it("PaidAhead: the hold switch keeps its new side until the reread lands", async () => {
    const list = (hold: boolean) => ({ approvalId: "ap1", status: "proposed", hold, canHold: true, mine: true, lines: [], approval: { progress: "" }, totalCents: 0 });
    const record = (hold: boolean) => ({ startDate: "2026-01-01", canWrite: true, quickbooksLeads: false, paidAhead: { lists: [list(hold)], homes: [], summary: "" } });
    const reread = held();
    const { w, given } = await show(() => import("~/components/Opening/PaidAhead.vue"), { orgId: "org1", record: record(true), reread: () => reread.promise });
    const sw = () => w.get("[data-testid=paid-ahead-list-hold]").attributes("aria-checked");
    await w.get("[data-testid=paid-ahead-list-hold]").trigger("click");
    await flushPromises();
    expect(writes()).toHaveLength(1);
    expect(sw()).toBe("false");
    given.value = { ...given.value, record: record(false) };
    reread.done(null);
    await flushPromises();
    expect(sw()).toBe("false");
  });

  it("the agency billing page stays up while it rereads", async () => {
    answer = () => ({ account: { name: "Agency", hasSubscription: true }, properties: [], members: [] });
    const { w } = await show(() => import("~/pages/billing/[accountId].vue"));
    answer = (c) => (c.method === "POST" ? {} : new Promise(() => {}));
    await w.findAll("button").find((b: any) => b.text() === "Sync seats")!.trigger("click");
    await flushPromises();
    expect(w.text()).toContain("Properties");
  });

  it("the agency card form says when Stripe gives neither a yes nor an error", async () => {
    answer = () => ({ clientSecret: "cs", type: "setup_intent", seats: 1 });
    stripeApi.confirmSetup.mockResolvedValue({ setupIntent: { status: "requires_payment_method" } });
    const { w } = await show(() => import("~/components/BillingAccount/Subscribe.vue"), { accountId: "acc1", prices: { monthly: "p", yearly: "py" }, billingCycle: "monthly", email: "a@example.com" });
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(w.text()).toContain("Stripe hasn't confirmed this yet.");
  });

  const cardForm = () => show(() => import("~/components/BillingAccount/Subscribe.vue"), { accountId: "acc1", prices: { monthly: "p", yearly: "py" }, billingCycle: "monthly", email: "a@example.com" });

  it("the agency card form draws a new one when its attempt was replaced or expired", async () => {
    answer = () => ({ clientSecret: "cs", type: "payment_intent", seats: 1 });
    stripeApi.confirmPayment.mockResolvedValue({ error: { message: "unexpected state", payment_intent: { status: "canceled" } } });
    const { w } = await cardForm();
    expect(writes()).toHaveLength(1);
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(writes()).toHaveLength(2);
    expect(w.text()).toContain("nothing was charged");
    expect(w.get("button[type=submit]").attributes("disabled")).toBeUndefined();
  });

  it("the agency card form counts a payment another tab made as paid", async () => {
    answer = () => ({ clientSecret: "cs", type: "payment_intent", seats: 1 });
    stripeApi.confirmPayment.mockResolvedValue({ error: { message: "unexpected state", payment_intent: { status: "succeeded" } } });
    const { w } = await cardForm();
    await w.get("form").trigger("submit");
    await flushPromises();
    expect(w.findComponent({ name: "Subscribe" }).emitted("success")).toHaveLength(1);
    expect(w.text()).not.toContain("unexpected state");
  });

  const Cycle = defineComponent({ props: ["items", "modelValue"], emits: ["update:modelValue"], setup: (p, { emit }) => () => p.items.map((i: any) => h("button", { type: "button", "data-cycle": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label)) });
  const cardFormWith = (prices: Record<string, string>) =>
    show(() => import("~/components/BillingAccount/Subscribe.vue"), { accountId: "acc1", prices, billingCycle: "yearly", email: "a@example.com" }, { AppSegmentedControl: Cycle });

  it("the agency card form opens on the account's interval and redraws for the other, with its price", async () => {
    answer = (c) => ({ clientSecret: c.body.priceId, type: "payment_intent", seats: 2, amountDueCents: c.body.priceId === "py" ? 100000 : 10000 });
    const { w } = await cardFormWith({ monthly: "p", yearly: "py" });
    expect(w.text()).toContain("billed yearly");
    expect(w.text()).toContain("$1,000.00 due today");
    await w.get("[data-cycle=monthly]").trigger("click");
    await flushPromises();
    expect(writes().map((c) => c.body.priceId)).toEqual(["py", "p"]);
    expect(w.text()).toContain("billed monthly");
    expect(w.text()).toContain("$100.00 due today");
  });

  it("the agency card form keeps the last interval picked when answers come out of order", async () => {
    const slow = held<any>();
    answer = (c) => (c.body.priceId === "py" ? slow.promise : { clientSecret: "m", type: "payment_intent", seats: 2, amountDueCents: 10000 });
    const { w } = await cardFormWith({ monthly: "p", yearly: "py" });
    await w.get("[data-cycle=monthly]").trigger("click");
    await flushPromises();
    slow.done({ clientSecret: "y", type: "payment_intent", seats: 2, amountDueCents: 100000 });
    await flushPromises();
    expect(w.text()).toContain("$100.00 due today");
  });

  it("the agency card form offers no choice when only one price is set up", async () => {
    answer = () => ({ clientSecret: "cs", type: "payment_intent", seats: 1 });
    const { w } = await cardFormWith({ monthly: "p", yearly: "" });
    expect(w.find("[data-cycle]").exists()).toBe(false);
    expect(writes()[0]!.body.priceId).toBe("p");
  });

  it("a report's withdraw reason is written from inside the prompt", async () => {
    const report = { id: "r1", title: "May", status: "published", audience: "owners", report_type: "income_statement", period_start: "2026-05-01", period_end: "2026-05-31" };
    answer = () => ({ shape: "owner", fiscalYears: [2026], groups: [{ fiscalYear: 2026, reports: [report] }], checklist: null, viewer: { canWrite: true } });
    const reads = answer;
    const { w } = await show(() => import("~/components/pages/FinancialReportsPage.vue"));
    answer = (c) => (c.method === "PATCH" ? Promise.reject(refusal) : reads(c));
    let refused: unknown;
    promptMock.mockImplementation(async (o: any) => (await o.save("Wrong month").catch((e: unknown) => (refused = e)), null));
    await w.findAll('[role="menuitem"]').find((b: any) => b.text().includes("Withdraw"))!.trigger("click");
    await flushPromises();
    expect(refused).toBe(refusal);
    expect(writes()[0]!.body.report).toEqual({ status: "withdrawn", reason: "Wrong month" });
  });
});
