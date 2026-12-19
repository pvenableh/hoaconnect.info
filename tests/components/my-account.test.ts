/**
 * My account's ledger (docs/spec-payments-owner.md §5.2, §5.6): lines by month
 * newest first, applied filters as chips, the empty and error states.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, resolveComponent } from "vue";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedField from "../../app/components/App/GroupedField.vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";
import type { AccountLine, MyAccount } from "#core/shared/money/my-account";
import { StatusDotStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("navigateTo", vi.fn());
const AccountLedger = (await import("../../app/components/Payment/AccountLedger.vue")).default;

const line = (date: string, over: Partial<AccountLine>): AccountLine => ({
  date, kind: "charge", label: "Dues", fundId: "op", fundName: "Operating", unitLabel: "Unit 4B", amountCents: 40000, balanceCents: 40000, chargeId: "c1", ...over,
});
const account = (lines: AccountLine[], over: Partial<MyAccount> = {}): MyAccount => ({
  year: 2026, years: [2026, 2025], from: "2026-01-01", to: "2026-12-12", subject: "Owen Lee",
  units: [{ id: "u1", label: "Unit 4B" }, { id: "u2", label: "Unit 12" }], funds: [{ id: "op", name: "Operating" }],
  payers: [], payer: null, openingCents: 0, lines, closingCents: lines.at(-1)?.balanceCents ?? 0, creditCents: 0, byFund: [],
  operatingFundId: "op", fundNames: { op: "Operating" }, testMode: true, ...over,
});

const FilterSheet = defineComponent({ props: ["chips"], setup: (p) => () => h("div", { "data-testid": "chips" }, p.chips.map((c: any) => c.label).join(",")) });
const Empty = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("div", [p.title, slots.actions?.()]) });
const stub = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const none = { year: 2026, unitId: "", fundId: "", payer: "" };

const mountIt = (props: Record<string, unknown>) =>
  mount(AccountLedger, {
    props: {
      account: null, filters: none, currentYear: 2026,
      chargePath: (id: string) => `/demo/payments/${id}`,
      receiptHref: (id: string) => `/receipts/${id}.pdf`,
      ...props,
    },
    global: {
      components: { AppGroupedList, AppGroupedRow, AppGroupedField },
      stubs: {
        AppFilterSheet: FilterSheet, AppEmptyState: Empty, AppButton: Button, AppDataTable: stub, AppStatusDot: StatusDotStandIn, Icon: true,
        NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' },
      },
    },
  });

describe("PaymentAccountLedger", () => {
  const lines = [
    line("2026-11-01", { label: "November dues" }),
    line("2026-11-02", { kind: "payment", label: "Payment toward November dues", methodLabel: "Chase ••6789", transactionId: "t1", amountCents: -40000, balanceCents: 0 }),
    line("2026-11-02", { kind: "fee", transactionId: "t1", feeCents: 300, amountCents: 0, balanceCents: 0, chargeId: null }),
    line("2026-12-01", { label: "December dues", chargeId: "c2" }),
  ];

  it("lists months newest first, a payment as one row with its fee, and the balances", () => {
    const w = mountIt({ account: account(lines) });
    expect(w.findAll("[data-testid=account-month]").map((m) => m.text())).toEqual(["December", "November"]);
    const rows = w.findAll("[data-testid=account-row]");
    expect(rows.map((r) => r.text().slice(0, 13))).toEqual(["December dues", "Payment · Cha", "November dues"]);
    expect(rows[1]!.text()).toContain("$3.00 fee");
    expect(rows[1]!.text()).toContain("−$400.00");
    expect(rows[0]!.text()).toContain("+$400.00");
    expect(w.find("[data-testid=account-closing]").text()).toContain("$400.00");
    expect(w.find("[data-testid=account-opening]").text()).toContain("Jan 1, 2026");
  });

  it("says applied filters as chips, and none for this year", () => {
    expect(mountIt({ account: account(lines) }).find("[data-testid=chips]").text()).toBe("");
    const w = mountIt({ account: account([]), filters: { year: 2025, unitId: "u2", fundId: "", payer: "" } });
    expect(w.find("[data-testid=chips]").text()).toBe("2025,Unit 12");
  });

  it("says when a year has nothing, and offers to try again on an error", async () => {
    expect(mountIt({ account: account([]) }).text()).toContain("Nothing in 2026");
    const w = mountIt({ failed: true });
    expect(w.text()).toContain("Your account could not be loaded.");
    await w.find("[data-testid=account-retry]").trigger("click");
    expect(w.emitted("retry")).toBeTruthy();
  });
});
