/** The Transfers screen (docs/plan-payment-options.md §3.4): one line each, one button, loans, and who may act. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";

const answer: { value: any } = { value: null };
const proposed: any[] = [];

vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org") }));
vi.stubGlobal("useAsyncData", async () => ({ data: ref(answer.value), status: ref("success"), error: ref(null), refresh: async () => {} }));

vi.mock("~/components/Funds/FundTransfers.vue", () => ({
  default: defineComponent({
    props: ["orgId", "funds", "canMove", "loansOn"],
    setup(_, { expose }) {
      expose({ startPropose: (p: any) => proposed.push(p) });
      return () => h("div", { "data-testid": "transfer-list" });
    },
  }),
}));

const Screen = (await import("../../app/components/Funds/TransfersScreen.vue")).default;

const Pass = defineComponent({ setup: (_, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) });
const Button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const global = { components: { PageContainer: Pass, AppPageHeader: Pass, AppEmptyState: Pass, AppButton: Button } };

const line = { from: "op", to: "res", fromName: "Operating", toName: "Reserve", fromAccount: null, toAccount: null, amountCents: 15000, coveredCents: 5000, uncoveredCents: 10000 };
const loan = { id: "l1", lender: "res", borrower: "op", lenderName: "Reserve", borrowerName: "Operating", reason: "Roof", amountCents: 50000, outstandingCents: 50000, pendingCents: 10000, repayBy: "2026-01-31", overdue: true };

async function open(over: Record<string, unknown> = {}) {
  answer.value = { lines: [line], loans: [loan], loansOn: true, funds: [], canMove: true, demo: false, ...over };
  const w = mount({ render: () => h(Suspense, null, { default: () => h(Screen, { backTo: "/", backLabel: "Money" }) }) }, { global });
  await flushPromises();
  return w;
}

beforeEach(() => {
  proposed.length = 0;
});

describe("FundsTransfersScreen", () => {
  it("says what each account holds and proposes only the uncovered part as a bank move", async () => {
    const w = await open();
    expect(w.text()).toContain("Operating holds $150.00 that belongs to Reserve.");
    expect(w.text()).toContain("$50.00 already in a transfer below.");
    await w.find('[data-testid="move-line"]').trigger("click");
    expect(proposed[0]).toMatchObject({ from: "op", to: "res", amount: 100, kind: "bank_move" });
  });

  it("shows an overdue loan and proposes the rest of it, borrower to lender", async () => {
    const w = await open();
    expect(w.text()).toContain("Operating owes Reserve $500.00.");
    expect(w.text()).toContain("Overdue.");
    await w.find('[data-testid="repay-loan"]').trigger("click");
    expect(proposed[0]).toMatchObject({ from: "op", to: "res", amount: 400, repays: "l1" });
  });

  it("warns when the shared account holds less than its reserves", async () => {
    const w = await open({ floor: { accountCents: 10000, reserveCents: 25000, account: "Checking ••1" } });
    expect(w.find('[data-testid="shared-floor"]').text()).toContain("Checking ••1 holds $100.00, less than the $250.00");
  });

  it("a reader who cannot enter money gets no buttons, and nothing owed says so", async () => {
    const w = await open({ canMove: false });
    expect(w.find('[data-testid="move-line"]').exists()).toBe(false);
    expect(w.find('[data-testid="repay-loan"]').exists()).toBe(false);
    const none = await open({ lines: [], loans: [] });
    expect(none.text()).toContain("Each account holds its own fund's money.");
    expect(none.find('[data-testid="fund-loans"]').exists()).toBe(false);
  });
});
