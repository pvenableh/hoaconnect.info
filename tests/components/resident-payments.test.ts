/**
 * Resident payments on a phone (docs/plan-ux-rollout.md W1.1): the history is
 * one grouped list per month, newest first, each row opening its charge (or
 * Stripe's receipt when it names none). What's due is one bill per unit and day
 * (docs/spec-payments-owner.md §2.3).
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, resolveComponent, Suspense } from "vue";
import { groupByMonth, monthKeyOf, monthLabel } from "#core/shared/month-groups";
import PaymentHistoryMonths from "../../app/components/Payment/HistoryMonths.vue";

const AppGroupedList = defineComponent({ setup: (_, { slots }) => () => h("div", { class: "list" }, slots.default?.()) });
const AppGroupedRow = defineComponent({
  props: ["title", "meta", "trailing", "to"],
  setup: (p) => () => h(p.to ? "a" : "div", { href: p.to, class: "row" }, [p.title, " | ", p.meta, " | ", p.trailing]),
});

describe("groupByMonth", () => {
  it("keeps the caller's order and labels months, the year only when it is not this one", () => {
    const rows = [
      { d: "2026-12-03T10:00:00Z" },
      { d: "2026-12-01" },
      { d: "2026-11-20" },
      { d: "2025-11-20" },
      { d: null },
    ];
    const g = groupByMonth(rows, (r) => r.d, { currentYear: 2026, undatedLabel: "Earlier" });
    expect(g.map((x) => [x.label, x.items.length])).toEqual([
      ["December", 2],
      ["November", 1],
      ["November 2025", 1],
      ["Earlier", 1],
    ]);
  });
  it("reads a bare calendar day as written, not as UTC midnight", () => {
    expect(monthKeyOf("2026-12-01")).toBe("2026-12");
    expect(monthKeyOf("not a date")).toBeNull();
    expect(monthLabel("2026-03")).toBe("March 2026");
  });
});

describe("PaymentHistoryMonths", () => {
  const mountIt = (rows: any[]) =>
    mount(PaymentHistoryMonths, {
      props: {
        rows,
        chargePath: (id: string | number) => `/demo/payments/${id}`,
        formatDate: (d: string | null | undefined) => (d ? d.slice(0, 10) : "—"),
        currency: (v: number) => `$${v.toFixed(2)}`,
      },
      global: { components: { AppGroupedList, AppGroupedRow } },
    });

  it("groups by month and links each row to its charge, or to the receipt", () => {
    const year = new Date().getFullYear();
    const w = mountIt([
      { id: "tx-1", description: "Dues", date: `${year}-12-02`, amount: 125, receiptHref: "/api/org/money/receipts/tx-1.pdf?orgId=o", chargeId: "c1" },
      { id: "tx-2", description: "Fee", date: `${year}-12-01`, amount: 25, receiptHref: "/api/org/money/receipts/tx-2.pdf?orgId=o", chargeId: null },
      { id: "req-3", description: "Dues", date: `${year}-11-02`, amount: 125, receiptHref: null, chargeId: "c3" },
    ]);
    const months = w.findAll("[data-testid=payments-history-month]").map((m) => m.text());
    expect(months).toEqual(["December", "November"]);
    const links = w.findAll("a.row").map((a) => a.attributes("href"));
    expect(links).toEqual(["/api/org/money/receipts/tx-1.pdf?orgId=o", "/api/org/money/receipts/tx-2.pdf?orgId=o", "/demo/payments/c3"]);
    expect(w.text()).toContain("$125.00");
  });
});

describe("what's due", () => {
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.toLocaleDateString("en-CA");
  };
  const row = (id: string, amount: string, due: string, unit: string, over: Record<string, unknown> = {}) => ({
    id, title: "Monthly dues", status: "active", request_type: "monthly_dues", amount, amount_remaining: amount,
    due_date: due, fundName: "Operating", unit: { id: unit, label: `Unit ${unit}` }, credit_covers: 0, payable: true, ...over,
  });

  async function page(funds: Record<string, unknown> = { funds: [] }, extra: Record<string, unknown> = {}) {
    const statement = {
      charges: [
        row("dues", "400.00", day(-12), "4B", { credit_covers: 40 }),
        row("roof", "250.00", day(0), "4B", { title: "Roof assessment", request_type: "assessment" }),
        row("jan", "400.00", day(30), "4B"),
        row("other", "100.00", day(40), "12"),
      ],
      credit: 40,
      units: [{ id: "4B", label: "Unit 4B", home: true }, { id: "12", label: "Unit 12", home: false }],
      ...extra,
    };
    vi.stubGlobal("resolveComponent", resolveComponent);
    vi.stubGlobal("onMounted", onMounted);
    vi.stubGlobal("definePageMeta", () => {});
    vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ id: "m1" }) }));
    vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
    vi.stubGlobal("useDirectusItems", () => ({ list: async () => [] }));
    vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
    vi.stubGlobal("usePhoneLayout", () => ref(false));
    vi.stubGlobal("useStatementPdf", () => ({ download: async () => {}, busy: ref(false) }));
    vi.stubGlobal("useRoute", () => ({ path: "/demo/payments", query: {}, params: {} }));
    vi.stubGlobal("useAsyncData", async (key: string) => ({
      data: computed(() => (key.startsWith("member-payments") ? statement : key.startsWith("member-funds") ? funds : [])),
      status: ref("success"),
      refresh: () => {},
    }));
    const { default: Page } = await import("../../app/pages/[slug]/payments/index.vue");

    const pass = () => defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
    const AppPageHeader = defineComponent({
      props: ["primary", "facts"],
      setup: (p) => () => h("header", [
        h("p", { class: "facts" }, (p.facts ?? []).map((f: any) => `${f.value} ${f.noun}`).join(" · ")),
        p.primary ? h("button", { "data-testid": p.primary.testid, onClick: p.primary.onSelect }, p.primary.label) : null,
      ]),
    });
    const HomePaySheet = defineComponent({
      props: ["open", "focusChargeId", "payerKey"],
      setup: (p) => () => h("div", { class: "sheet", "data-open": String(p.open), "data-focus": p.focusChargeId ?? "" }),
    });
    const stub = pass();
    const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
      global: {
        components: {
          AppPageHeader, HomePaySheet, AppGroupedList: stub, PageContainer: stub, PaymentTestModeBand: stub, AppEmptyState: stub,
          AppStatusDot: defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", p.label) }),
          PaymentHistoryMonths: stub, AppDataTable: stub, PaymentSavedMethodsSheet: stub, BankOwnerBalances: stub,
          PaymentPlanCard: defineComponent({ props: ["plan", "payable", "canWithdraw"], setup: (p) => () => h("div", { class: "plan-card" }, `${p.plan.id} ${p.canWithdraw}`) }),
          PaymentPlanAskSheet: defineComponent({ props: ["unitId"], setup: (p) => () => h("div", { class: "ask" }, p.unitId) }),
          AppButton: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) }),
        },
        stubs: { NuxtLink: stub, Icon: stub },
      },
    });
    await flushPromises();
    return w;
  }

  it("groups bills by unit; the header pays what is due, credit netted; a bill row opens only that bill", async () => {
    const w = await page();
    expect(w.findAll("[data-testid=bill-group-heading]").map((h) => h.text())).toEqual(["Unit 4B", "Unit 12"]);
    expect(w.find(".facts").text()).toBe("$610.00 due now · $500.00 upcoming · $40.00 credit on your account");
    const pay = w.find("[data-testid=payments-header-pay]");
    expect(pay.text()).toBe("Pay $610.00");
    await pay.trigger("click");
    expect(w.find(".sheet").attributes()).toMatchObject({ "data-open": "true", "data-focus": "" });
    await w.findAll("[data-testid=payments-bill]")[1]!.trigger("click");
    expect(w.find(".sheet").attributes("data-focus")).toBe("roof");
  });

  it("says the opening under review under the funds, only while there is a sentence (D-78)", async () => {
    const fund = { id: "op", name: "Operating", kind: "operating", balance: 100, status: "active" };
    const sentence = "$2,500.00 of the association's opening cash is not yet assigned to a fund while the accountant confirms past years.";
    const w = await page({ funds: [fund], underReviewSentence: sentence });
    expect(w.find("[data-testid=funds-under-review]").text()).toBe(sentence);
    const none = await page({ funds: [fund], underReviewSentence: null });
    expect(none.find("[data-testid=funds-under-review]").exists()).toBe(false);
  });

  it("says where each fund's money is kept, and the day, under its card (spec-fund-routing §7)", async () => {
    const year = new Date().getFullYear();
    const fund = (id: string, keptIn: Record<string, unknown> | null) => ({ id, name: id, kind: "reserve", balance: 100, status: "active", keptIn });
    const w = await page({
      funds: [
        fund("routed", { text: "Kept in its own savings account", dateLabel: "last arrived", date: `${year}-12-08` }),
        fund("sweep", { text: "Kept in the operating account until the board moves it", dateLabel: "last moved", date: `${year - 1}-12-09` }),
        fund("with", { text: "Kept with the operating account", dateLabel: null, date: null }),
      ],
    });
    expect(w.findAll("[data-testid=fund-kept-in]").map((p) => p.text())).toEqual([
      "Kept in its own savings account · last arrived Dec 8",
      `Kept in the operating account until the board moves it · last moved Dec 9, ${year - 1}`,
      "Kept with the operating account",
    ]);
  });

  it("offers a payment plan once under a past-due home's bills, and shows the plans (spec-payment-plans §8.1)", async () => {
    const w = await page(undefined, {
      plan_rules: { ownersMayAsk: true, maxInstallments: 12, minInstallmentCents: 2500, minTotalCents: 10000 },
      plans: [{ id: "p-old", status: "paid_off", unit: "12", member: { id: "m1", name: "Me" }, endedAt: new Date().toISOString(), installments: [] }],
    });
    expect(w.findAll(".plan-card").map((c) => c.text())).toEqual(["p-old false"]);
    const links = w.findAll("[data-testid=payments-ask-plan]");
    expect(links).toHaveLength(1);
    await links[0]!.trigger("click");
    expect(w.find(".ask").text()).toBe("4B");
  });
});
