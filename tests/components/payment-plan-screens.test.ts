/**
 * Payment plan screens (docs/spec-payment-plans.md §8, package 7.2): the ask
 * sheet's schedule and refusals, the plan card, the approval's change of
 * payments, the ask from the pay sheet's overdue bill, and the collections
 * desk's chip, filter and ask, at a desk and on a phone. The routes are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, ref, resolveComponent, shallowRef } from "vue";
import { planInstallments } from "#core/shared/billing/payment-plan";
import type { PlanView } from "#core/shared/billing/payment-plan-run";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("#core/app/composables/useShortcuts", () => ({ useShortcuts: () => {} }));
const phone = ref(false);
vi.mock("#core/app/composables/usePhoneLayout", () => ({ usePhoneLayout: () => phone }));

const confirmMock = vi.fn(async (_o: unknown) => true);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("shallowRef", shallowRef);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const installmentsOfTotal = (total: number, count: number, firstDue = "2027-01-01") => {
  const s = planInstallments({ totalCents: total, count, firstDue });
  return "installments" in s ? s.installments : null;
};

let previewOver: Record<string, unknown> = {};
let desk: any;
const calls: Array<{ url: string; method: string; query?: any; body?: any }> = [];
let refuseSend: string | null = null;

const preview = (query: any) => {
  const count = Number(query.count ?? 6);
  return {
    unit: "Unit 12",
    household: "Bob Diaz",
    today: "2026-12-14",
    rules: { ownersMayAsk: true, maxInstallments: 12, minInstallmentCents: 2500, minTotalCents: 10000 },
    firstDue: { chosen: query.firstDue ?? "2027-01-01", default: "2027-01-01", from: "2026-12-24", to: "2027-01-28" },
    count,
    maxCount: 12,
    totalCents: 123640,
    covered: [
      { id: "c1", title: "October dues", dueDate: "2026-10-01", amountCents: 53333 },
      { id: "c2", title: "Interest", dueDate: "2026-12-14", amountCents: 70307 },
    ],
    installments: installmentsOfTotal(123640, count),
    refused: null,
    scheduleRefused: null,
    existing: null,
    autopay: { hasMethod: false, ceilingCents: null, nextDuesCents: 53333 },
    ...previewOver,
  };
};

vi.stubGlobal(
  "$fetch",
  vi.fn(async (url: string, o: any = {}) => {
    calls.push({ url, method: o.method ?? "GET", query: o.query, body: o.body });
    if (url === "/api/org/money/payment-plans/preview") return preview(o.query);
    if (url === "/api/org/money/desk") return desk;
    if (url === "/api/org/money/will-post") return { rows: [], canSkip: false };
    if (refuseSend) throw Object.assign(new Error("no"), { data: { message: refuseSend } });
    if (url === "/api/org/money/payment-plans") return { plan: { id: "p9" }, approval: null, replayed: false };
    if (url.startsWith("/api/org/money/payment-plans/")) return { status: "withdrawn" };
    throw new Error(`unexpected ${url}`);
  }),
);

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description", "persistent", "detents", "closeButton", "confirmDiscard"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-title": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const AppSwitch = defineComponent({
  props: ["modelValue", "disabled"],
  emits: ["update:modelValue"],
  inheritAttrs: false,
  setup: (p, { emit, attrs }) => () => h("button", { type: "button", role: "switch", ...attrs, disabled: p.disabled, "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const field = (tag: string) =>
  defineComponent({
    props: ["modelValue"],
    emits: ["update:modelValue"],
    inheritAttrs: false,
    setup: (p, { emit, attrs }) => () => h(tag, { ...attrs, value: p.modelValue ?? "", onInput: (e: any) => emit("update:modelValue", e.target.value) }),
  });
const AppGroupedRow = defineComponent({
  props: ["title", "meta", "trailing", "status", "statusLabel", "to", "button"],
  setup: (p, { slots }) => () => h("div", { class: "row" }, [[p.title, p.meta, p.trailing].filter(Boolean).join(" | "), slots.trailing?.()]),
});
const AppStatusDot = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { "data-tone": p.tone }, p.label) });
const AppSegmentedControl = defineComponent({
  props: ["modelValue", "items"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("div", (p.items as any[]).map((i) => h("button", { type: "button", "data-seg": i.value, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});
const AppTabLine = defineComponent({
  props: ["modelValue", "items"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("div", (p.items as any[]).map((i) => h("button", { type: "button", "data-tab": i.value, onClick: () => emit("update:modelValue", i.value) }, `${i.label} ${i.count}`))),
});
const Autopay = defineComponent({
  props: ["open", "orgId"],
  emits: ["close", "saved"],
  setup: (p, { emit }) => () => (p.open ? h("div", { "data-testid": "autopay-stub" }, [h("button", { type: "button", "data-testid": "autopay-sign", onClick: () => { emit("saved"); emit("close"); } }, "sign")]) : null),
});

const { default: PlanSchedule } = await import("../../app/components/Payment/PlanSchedule.vue");
const { default: PlanAskSheet } = await import("../../app/components/Payment/PlanAskSheet.vue");
const { default: PlanCard } = await import("../../app/components/Payment/PlanCard.vue");
const { default: ApprovalPlan } = await import("../../app/components/Finance/ApprovalPlan.vue");
const { default: CollectionsDesk } = await import("../../app/components/Payment/CollectionsDesk.vue");
const { default: WhoPaid } = await import("../../app/components/Payment/WhoPaid.vue");

const components = {
  AppButton, AppBottomSheet, AppSwitch, AppGroupedRow, AppGroupedList: pass("ul"), AppStatusDot, Icon: pass("i"), DateInput: field("input"), AppInput: field("input"),
  AppTextarea: field("textarea"), PaymentPlanSchedule: PlanSchedule, PaymentPlanCard: PlanCard, PaymentPlanAskSheet: PlanAskSheet, PaymentAutopaySheet: Autopay,
  AppSegmentedControl, AppTabLine, AppEmptyState: EmptyStandIn, Checkbox: pass("input"), DropdownMenu: pass(), DropdownMenuTrigger: pass(), DropdownMenuItem: AppButton,
  AppDropdownMenuContent: pass(), Dialog: pass(), DialogContent: pass(), DialogHeader: pass(), DialogTitle: pass(), DialogDescription: pass(), Label: pass("label"),
  PaymentWhoPaid: WhoPaid, AppSelectionBar: pass(), PaymentWillPost: pass(), PaymentHouseholdPayLink: pass(), PaymentRemindSheet: pass(), PaymentCreditSheet: pass(),
  PaymentDeskStatementSheet: pass(), PaymentDeskAskSheet: pass(), ReceivablesRecordPaymentSheet: pass(),
  AppDataTable: defineComponent({
    props: ["columns", "rows", "rowKey", "emptyTitle", "sort"],
    emits: ["row-click", "update:sort"],
    setup: (p, { slots, emit }) => () =>
      h("table", (p.rows as any[]).map((row) => h("tr", { "data-testid": "desk-row", onClick: () => emit("row-click", row) }, (p.columns as any[]).map((c) => h("td", slots[`cell-${c.key}`]?.({ row }) ?? String(row[c.key] ?? "")))))),
  }),
};
const at = (c: any, props: Record<string, unknown>) => mount(c, { props, global: { components, stubs: { NuxtLink: pass("a"), Icon: pass("i") } } });
const settle = async () => {
  for (let i = 0; i < 3; i++) await flushPromises();
};
const id = (w: any, t: string) => w.find(`[data-testid="${t}"]`);

beforeEach(() => {
  calls.length = 0;
  previewOver = {};
  refuseSend = null;
  confirmMock.mockClear();
  phone.value = false;
});

describe("the ask sheet", () => {
  const open = async (props: Record<string, unknown> = {}) => {
    const w = at(PlanAskSheet, { open: true, orgId: "org1", unitId: "u12", ownHome: true, ...props });
    await settle();
    return w;
  };

  it("says what is past due and prices six payments, the extra cents on the last", async () => {
    const w = await open();
    expect(id(w, "plan-total").text()).toBe("$1,236.40 is past due.");
    expect(id(w, "plan-sentence").text()).toBe("6 payments: $206.06 on the 1st, Jan–May, $206.10 on Jun 1");
    expect(w.findAll('[data-testid="plan-installment"]')).toHaveLength(6);
    expect(w.findAll('[data-testid="plan-covered"]')).toHaveLength(0);
    await id(w, "plan-lines-toggle").trigger("click");
    expect(w.findAll('[data-testid="plan-covered"]')).toHaveLength(2);
    expect(w.text()).toContain("Your regular dues are billed as usual.");
  });

  it("re-prices when the number of payments changes", async () => {
    const w = await open();
    await id(w, "plan-fewer").trigger("click");
    await settle();
    expect(calls.at(-1)!.query).toMatchObject({ count: 5, firstDue: "2027-01-01" });
    expect(id(w, "plan-count").text()).toBe("5");
    expect(w.findAll('[data-testid="plan-installment"]')).toHaveLength(5);
  });

  it("says why nothing can be asked, with no Send", async () => {
    previewOver = { refused: "Nothing on this home is past due.", installments: null };
    const w = await open();
    expect(id(w, "plan-ask-refused").text()).toBe("Nothing on this home is past due.");
    expect(id(w, "plan-send").exists()).toBe(false);
  });

  it("says why a count or date cannot be had, and holds Send", async () => {
    previewOver = { scheduleRefused: "At most 4 payments for this amount.", installments: null };
    const w = await open();
    expect(id(w, "plan-schedule-refused").text()).toBe("At most 4 payments for this amount.");
    expect(id(w, "plan-send").attributes("disabled")).toBeDefined();
  });

  it("sends the ask, then offers Withdraw", async () => {
    const w = await open();
    await id(w, "plan-note").setValue("Paid in spring");
    await id(w, "plan-send").trigger("click");
    await settle();
    const sent = calls.find((c) => c.url === "/api/org/money/payment-plans" && c.method === "POST")!;
    expect(sent.body).toMatchObject({ orgId: "org1", unitId: "u12", count: 6, firstDue: "2027-01-01", autopay: false, note: "Paid in spring" });
    expect(sent.body.clientKey.length).toBeGreaterThanOrEqual(8);
    expect(sent.body.memberId).toBeUndefined();
    expect(id(w, "plan-ask-sent").text()).toContain("Asked on Dec 14. The board will answer.");
    expect(w.emitted("asked")).toHaveLength(1);
    await id(w, "plan-withdraw").trigger("click");
    await settle();
    expect(calls.at(-1)!.url).toBe("/api/org/money/payment-plans/p9/withdraw");
  });

  it("shows the server's refusal of the ask", async () => {
    const w = await open();
    refuseSend = "A payment plan is already running on this home.";
    await id(w, "plan-send").trigger("click");
    await settle();
    expect(id(w, "plan-error").text()).toBe("A payment plan is already running on this home.");
  });

  it("turning autopay on without it opens the authorization, then warns of a low limit", async () => {
    const w = await open();
    await id(w, "plan-autopay").trigger("click");
    expect(id(w, "autopay-stub").exists()).toBe(true);
    previewOver = { autopay: { hasMethod: true, ceilingCents: 50000, nextDuesCents: 53333 } };
    await id(w, "autopay-sign").trigger("click");
    await settle();
    expect(id(w, "plan-autopay").attributes("aria-checked")).toBe("true");
    expect(id(w, "plan-over-ceiling").text()).toContain("$500.00");
  });

  it("asked by staff: names the household, sends it for them and offers no autopay", async () => {
    const w = await open({ ownHome: false, staff: true, memberId: "m1" });
    expect(w.find("section").attributes("data-title")).toBe("Payment plan for Bob Diaz");
    expect(id(w, "plan-autopay").exists()).toBe(false);
    await id(w, "plan-send").trigger("click");
    await settle();
    expect(calls.find((c) => c.method === "POST")!.body.memberId).toBe("m1");
  });

  it("in the demo it reads and does not send", async () => {
    const w = await open({ demo: true });
    expect(id(w, "plan-demo").exists()).toBe(true);
    expect(id(w, "plan-send").attributes("disabled")).toBeDefined();
  });
});

const view = (over: Partial<PlanView> = {}): PlanView => ({
  id: "p1", status: "active", member: { id: "m1", name: "Bob Diaz" }, unit: "u12", totalCents: 123640, installments: installmentsOfTotal(123640, 6)!,
  autopay: false, note: null, askedAt: "2026-12-14T10:00:00Z", approvedAt: "2026-12-15T10:00:00Z", endedAt: null, endReason: null, lateSince: null, covered: [], approvalId: "a1", notices: [],
  state: {
    state: "late", of: 6, paidCount: 1, paidThrough: 1, next: { n: 2, due: "2027-02-01", cents: 20606 }, late: [{ n: 2, due: "2027-02-01", cents: 20606 }],
    installments: [
      { n: 1, due: "2027-01-01", cents: 20606, leftCents: 0, state: "paid" },
      { n: 2, due: "2027-02-01", cents: 20606, leftCents: 20606, state: "late" },
    ],
  },
  ...over,
});

describe("the plan card", () => {
  const card = (props: Record<string, unknown> = {}) => at(PlanCard, { plan: view(), orgId: "org1", today: "2027-03-01", ...props });

  it("says how far along it is, opens the schedule on a tap, and pays it off", async () => {
    const w = card({ payable: true, ownPlan: true });
    expect(id(w, "plan-card-detail").text()).toBe("1 of 6 paid · Next $206.06 on Feb 1");
    expect(w.text()).toContain("Payment 2 is late");
    expect(w.findAll('[data-testid="plan-installment"]')).toHaveLength(0);
    await id(w, "plan-card-toggle").trigger("click");
    const rows = w.findAll('[data-testid="plan-installment"]');
    expect(rows[0]!.text()).toContain("Paid");
    expect(rows[1]!.text()).toContain("Late");
    await id(w, "plan-pay-off").trigger("click");
    expect(w.emitted("pay-off")).toEqual([["p1"]]);
  });

  it("asked: says so and withdraws after a confirm", async () => {
    const w = card({ plan: view({ status: "asked", state: null }), canWithdraw: true });
    expect(id(w, "plan-card-asked").text()).toContain("The board will answer.");
    await id(w, "plan-card-withdraw").trigger("click");
    await settle();
    expect(confirmMock).toHaveBeenCalled();
    expect(calls.at(-1)).toMatchObject({ url: "/api/org/money/payment-plans/p1/withdraw", body: { orgId: "org1" } });
    expect(w.emitted("changed")).toHaveLength(1);
  });

  it("autopay: signs first without it, then carries the plan", async () => {
    const w = card({ ownPlan: true, autopayOn: false });
    await id(w, "plan-card-autopay").trigger("click");
    expect(calls).toHaveLength(0);
    await id(w, "autopay-sign").trigger("click");
    await settle();
    expect(calls.at(-1)).toMatchObject({ url: "/api/org/money/payment-plans/p1/autopay", body: { orgId: "org1", autopay: true } });
  });

  it("at the desk: the schedule open, what was said, and End Plan as a board ask with a reason", async () => {
    const w = card({ staff: true, canEnd: true, plan: view({ notices: [{ kind: "late", n: 2, at: "2027-02-20T12:00:00Z" }] }) });
    expect(w.findAll('[data-testid="plan-installment"]')).toHaveLength(6);
    expect(id(w, "plan-notices").text()).toContain("Feb 20: said payment 2 was late");
    expect(id(w, "plan-pay-off").exists()).toBe(false);
    await id(w, "plan-end").trigger("click");
    expect(id(w, "plan-end-send").attributes("disabled")).toBeDefined();
    await id(w, "plan-end-reason").setValue("Second missed payment");
    await id(w, "plan-end-send").trigger("click");
    await settle();
    expect(calls.at(-1)).toMatchObject({ url: "/api/org/money/payment-plans/p1/end", body: { orgId: "org1", reason: "Second missed payment" } });
  });
});

describe("the approval", () => {
  const subject = {
    type: "plan", action: "ask", id: "p1", unit: "Unit 12", household: "Bob Diaz", amount: 1236.4, status: "asked", installments: installmentsOfTotal(123640, 6)!,
    autopay: true, maxCount: 12, covered: [{ id: "c1", title: "October dues", amount: 533.33 }],
    past: [{ id: "p0", status: "paid_off", totalCents: 30000, askedAt: "2026-03-02T12:00:00Z", endedAt: null, endReason: null }],
  };

  it("shows what it covers, the schedule and the home's earlier plans", () => {
    const w = at(ApprovalPlan, { subject, orgId: "org1", canChange: false });
    expect(w.findAll('[data-testid="approval-plan-covered"]')).toHaveLength(1);
    expect(id(w, "approval-plan-schedule").text()).toContain("6 payments: $206.06");
    expect(id(w, "approval-plan-past").text()).toContain("Asked Mar 2 · Paid off · $300.00");
    expect(id(w, "approval-plan-change").exists()).toBe(false);
  });

  it("the board changes the count, never the total", async () => {
    const w = at(ApprovalPlan, { subject, orgId: "org1", canChange: true });
    await id(w, "approval-plan-change").trigger("click");
    await id(w, "approval-plan-count").setValue("4");
    await id(w, "approval-plan-form").trigger("submit");
    await settle();
    expect(calls.at(-1)).toMatchObject({ url: "/api/org/money/payment-plans/p1/schedule", body: { orgId: "org1", count: 4, firstDue: "2027-01-01" } });
    expect(w.emitted("changed")).toHaveLength(1);
  });
});

describe("the collections desk", () => {
  const home = (key: string, name: string, over: Record<string, unknown> = {}) => ({
    key, memberId: key, name, unitLabels: ["Unit 1"], homes: [{ id: `u-${key}`, label: "Unit 1" }], owedCents: 12000, oldestDue: "2026-10-01", daysLate: 70, stage: "sixty",
    lastReminder: null, onItsWayCents: 0, heldCents: 0, autopay: false, email: null, chargeIds: [], ...over,
  });
  beforeEach(() => {
    desk = {
      month: { key: "2026-12", start: "2026-12-01", end: "2026-12-31" },
      figures: { billedCents: 0, collectedCents: 0, ratePercent: 0, rateCollectedCents: 0, outstandingCents: 36000, byFund: [] },
      ids: { billed: [], collected: [], rate: [], outstanding: [] },
      stages: [{ stage: "sixty", households: 3, cents: 36000 }],
      households: [home("m1", "Ava Home"), home("m2", "Ben Home"), home("m3", "Cy Home")],
      paid: { billed: 3, paid: 0 }, lines: [], chargeRows: [], graceDays: 15, booksStart: null, quickbooksLeads: false,
      access: { canRecord: true, canRemind: true, canStatements: true, canBill: true, canCredit: true },
      plans: [view({ id: "p1", member: { id: "m1", name: "Ava Home" }, unit: "u-m1" }), view({ id: "p2", member: { id: "m2", name: "Ben Home" }, unit: "u-m2", status: "asked", state: null })],
    };
  });
  const mountDesk = async () => {
    const w = at(CollectionsDesk, { orgId: "org1" });
    await settle();
    return w;
  };

  it("chips the households on a plan and filters them", async () => {
    const w = await mountDesk();
    expect(w.findAll('[data-testid="desk-plan-chip"]').map((c: any) => c.text())).toEqual(["Plan behind", "Plan asked"]);
    await w.find('[data-tab="plans"]').trigger("click");
    expect(w.find('[data-tab="plans"]').text()).toBe("Plans 2");
    expect(w.findAll('[data-testid="desk-row"]')).toHaveLength(2);
    await w.find('[data-seg="asked"]').trigger("click");
    expect(w.findAll('[data-testid="desk-row"]').map((r: any) => r.text())).toEqual([expect.stringContaining("Ben Home")]);
    // Behind is still a running plan.
    await w.find('[data-seg="active"]').trigger("click");
    expect(w.findAll('[data-testid="desk-row"]').map((r: any) => r.text())).toEqual([expect.stringContaining("Ava Home")]);
  });

  it("shows the plan on the household, and asks for one only where there is none", async () => {
    const w = await mountDesk();
    await w.findAll('[data-testid="desk-row"]')[0]!.trigger("click");
    expect(id(w, "household-plan").exists()).toBe(true);
    expect(id(w, "plan-end").exists()).toBe(true);
    expect(id(w, "household-ask-plan").exists()).toBe(false);
    await w.findAll('[data-testid="desk-row"]')[2]!.trigger("click");
    await id(w, "household-ask-plan").trigger("click");
    await settle();
    expect(calls.find((c) => c.url.endsWith("/preview"))!.query).toMatchObject({ orgId: "org1", memberId: "m3", unitId: "u-m3" });
  });

  it("offers no ask to a manager", async () => {
    desk.access.canCredit = false;
    const w = await mountDesk();
    await w.findAll('[data-testid="desk-row"]')[2]!.trigger("click");
    expect(id(w, "household-ask-plan").exists()).toBe(false);
    expect(id(w, "desk-row-ask-plan").exists()).toBe(false);
  });

  it("on a phone the row says it in its line", async () => {
    phone.value = true;
    const w = await mountDesk();
    const rows = w.findAll('[data-testid="who-paid-list"] li').map((l: any) => l.text());
    expect(rows[0]).toContain("Plan behind · Unit 1");
    expect(rows[2]).not.toContain("Plan");
  });
});
