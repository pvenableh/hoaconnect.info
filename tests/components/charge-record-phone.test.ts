/**
 * The charge record (docs/plan-ux-rollout.md W10.2), the panel the page
 * `/admin/payments/charges/:id` renders: its fields as grouped rows; who paid
 * and who has not for the same billing (title and due day), from the rows the
 * Charges resource already holds; the corrections (Edit, Ask to Waive, Move,
 * Withdraw) in the record's ⋯, each opening its sheet. Mark Paid stays the one
 * verb, opening Record a payment.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  canAskToWaive, canEditCharge, canMoveCharge, canWithdrawCharge, chargeStatusClass, chargeStatusLabel, chargeStatusTone,
  chargeMemberName, chargeCurrency, isOpenCharge, pendingLabel, CHARGE_TYPE_LABEL,
} from "#core/app/composables/useChargesResource";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);
// The composable's pure helpers are auto-imported in the app; here they are globals.
for (const [k, v] of Object.entries({ canAskToWaive, canEditCharge, canMoveCharge, canWithdrawCharge, isOpenCharge, chargeMemberName, chargeCurrency, CHARGE_TYPE_LABEL })) vi.stubGlobal(k, v);

const member = (id: string, first: string) => ({ id, first_name: first, last_name: "Home" });
const row = (id: string, m: ReturnType<typeof member>, status: string, remaining: number, extra: Record<string, unknown> = {}) => ({
  id, title: "December dues", due_date: "2026-12-01", status, amount: 300, amount_paid: 300 - remaining, amount_remaining: remaining,
  request_type: "monthly_dues", member: m, unit: { unit_number: id.toUpperCase() }, date_created: "2026-11-20", ...extra,
});
const rows = [
  row("c1", member("m1", "Ava"), "overdue", 300, { withdrawable: true, movable: true }),
  row("c2", member("m2", "Ben"), "paid", 0),
  row("c3", member("m3", "Cy"), "partially_paid", 120),
  row("c4", member("m4", "Dee"), "paid", 0),
  row("c5", member("m5", "Eve"), "active", 300, { withdrawn_at: "2026-11-21" }),
  { ...row("c6", member("m6", "Fay"), "active", 50), title: "Late fee" },
];
const withdraw = vi.fn();
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useChargesResource", () => ({
  resource: { rows, pending: false, find: (id: string) => rows.find((r) => r.id === id), refresh: vi.fn() },
  markingId: ref(null), withdraw, waivingId: ref(null), canAsk: ref(true), canCorrect: ref(true),
}));

const { default: ChargePanel } = await import("../../app/components/panels/ChargePanel.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: AppGroupedField } = await import("../../app/components/App/GroupedField.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Shell = defineComponent({
  props: ["title", "subtitle", "page", "verb", "more"],
  setup: (p, { slots }) => () =>
    h("div", [
      p.verb ? h("button", { "data-testid": p.verb.testid, onClick: p.verb.onSelect }, p.verb.label) : null,
      ...((p.more ?? []) as any[]).map((m) => h("button", { "data-testid": m.testid, "data-danger": m.danger ? "1" : undefined, onClick: m.onSelect }, m.label)),
      slots.default?.(),
    ]),
});
const Sheet = (testid: string) =>
  defineComponent({ props: ["open", "mode", "charge", "orgId", "prefill"], setup: (p) => () => (p.open ? h("div", { "data-testid": testid, "data-mode": p.mode }) : null) });

async function mountPanel(id = "c1") {
  const App = defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(ChargePanel, { id }) }) });
  const w = mount(App, {
    attachTo: document.body,
    global: {
      config: { globalProperties: { chargeStatusClass, chargeStatusLabel, chargeStatusTone, pendingLabel, chargeMemberName, chargeCurrency } as any },
      components: {
        AppSlideOverShell: Shell, AppGroupedList: pass("div"), AppGroupedRow, AppGroupedField, AppButton: pass("button"), AppEmptyState: EmptyStandIn, Icon: pass("i"),
        ReceivablesRecordPaymentSheet: Sheet("record-sheet"), PaymentChargeCorrectionSheet: Sheet("correction-sheet"),
      },
      stubs: { NuxtLink: pass("a") },
    },
  });
  await flushPromises();
  return w;
}

describe("the charge record", () => {
  it("shows its fields as grouped rows", async () => {
    const w = await mountPanel();
    const facts = w.find("[data-testid=charge-facts]").text();
    expect(facts).toContain("Remaining");
    expect(facts).toContain("$300.00");
  });

  it("says who paid this billing and who has not, the withdrawn and other charges left out", async () => {
    const w = await mountPanel();
    expect(w.find("[data-testid=charge-run-facts]").text()).toBe("2 of 4 households paid");
    const unpaid = w.find("[data-testid=charge-run-unpaid]").text();
    expect(unpaid).toContain("Ava Home");
    expect(unpaid).toContain("Cy Home");
    expect(unpaid).not.toContain("Eve");
    expect(unpaid).not.toContain("Fay");
    expect(w.find("[data-testid=charge-run-paid]").text()).toContain("Ben Home");
  });

  it("leaves the section out for a charge billed to one household", async () => {
    const w = await mountPanel("c6");
    expect(w.find("[data-testid=charge-run]").exists()).toBe(false);
  });

  it("puts the corrections in the ⋯, each opening its sheet; Mark Paid opens Record a payment", async () => {
    const w = await mountPanel();
    await w.find("[data-testid=charge-edit]").trigger("click");
    expect(w.find("[data-testid=correction-sheet]").attributes("data-mode")).toBe("edit");
    await w.find("[data-testid=charge-waive]").trigger("click");
    expect(w.find("[data-testid=correction-sheet]").attributes("data-mode")).toBe("waive");
    await w.find("[data-testid=charge-move]").trigger("click");
    expect(w.find("[data-testid=correction-sheet]").attributes("data-mode")).toBe("move");
    expect(w.find("[data-testid=charge-withdraw]").attributes("data-danger")).toBe("1");
    await w.find("[data-testid=charge-withdraw]").trigger("click");
    expect(withdraw).toHaveBeenCalledTimes(1);
    await w.find("[data-testid=charge-mark-paid]").trigger("click");
    expect(w.find("[data-testid=record-sheet]").exists()).toBe(true);
  });

  it("the page is the panel as a record route", () => {
    const page = readFileSync(resolve(__dirname, "../../app/pages/[slug]/admin/payments/charges/[id].vue"), "utf8");
    expect(page).toMatch(/<AppResourceRecordPage type="charge"/);
  });
});
