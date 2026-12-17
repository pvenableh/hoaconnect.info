/**
 * Online payment fees as spending (docs/spec-payout-clarity.md §6, package 2.1):
 * covered(p) per §6.1's table, and §6.3's test — a seeded month's
 * "Bank and processing fees" is the typed bank fee plus Σ covered, the
 * derived line is Σ covered, and a typed month shows only its own figure.
 */
import { describe, expect, it } from "vitest";
import { coveredFeeCents, coveredFeeEntries, type CoveredFeeTransaction } from "#core/shared/reporting/covered-fees";
import { buildFinances, type FinancesInput } from "#core/shared/reporting/finances";

const OP = "f-op";
const FUNDS = [
  { id: OP, name: "Operating", kind: "operating", status: "active", owner_visible: true, opening_balance_date: null, date_created: "2026-01-01" },
  { id: "f-res", name: "Reserve", kind: "reserve", status: "active", owner_visible: true, opening_balance_date: null, date_created: "2026-01-01" },
] as any[];
const TZ = "America/New_York";

let n = 0;
const tx = (amount: number, stripeFee: number | null, over: Partial<CoveredFeeTransaction> = {}): CoveredFeeTransaction => {
  n += 1;
  return {
    id: `tx-${n}`,
    status: "succeeded",
    method: null,
    amount: amount.toFixed(2),
    net_amount: null,
    convenience_fee: "0.00",
    platform_fee: "0.00",
    stripe_fee: stripeFee == null ? null : stripeFee.toFixed(2),
    stripe_payment_intent_id: `pi_${n}`,
    stripe_charge_id: `ch_${n}`,
    date_created: "2027-03-10T15:00:00Z",
    ...over,
  };
};

describe("covered(p), §6.1's table", () => {
  it.each([
    ["$200 by bank, owner pays $3.00", tx(203, 1.62, { platform_fee: "1.38", convenience_fee: "3.00" }), 0],
    ["$500 by bank, owner pays $3.00 (before 2.4)", tx(503, 4.02, { convenience_fee: "3.00" }), 102],
    ["$500 by bank after 2.4", tx(504.03, 4.03, { convenience_fee: "4.03" }), 0],
    ["$253 debit card, no owner fee", tx(253, 7.64), 764],
    ["$100 credit card, owner pays 3%", tx(103, 3.29, { convenience_fee: "3.00" }), 29],
    ["community pays, $300 by card", tx(300, 9), 900],
    ["refunded in full, fee given back", tx(253, 7.64, { status: "refunded", net_amount: "0.00" }), 764],
    ["the owner paid a cent over Stripe's cost: never below zero", tx(103, 2.99, { convenience_fee: "3.00" }), 0],
  ])("%s", (_, t, want) => expect(coveredFeeCents(t)).toBe(want));

  it("leaves out a payment with no Stripe fee yet, one still processing, offline money and a QuickBooks mirror", () => {
    expect(coveredFeeCents(tx(253, null))).toBeNull();
    expect(coveredFeeCents(tx(253, 7.64, { status: "processing" }))).toBeNull();
    expect(coveredFeeCents(tx(253, 7.64, { method: "check" }))).toBeNull();
    expect(coveredFeeCents(tx(253, 7.64, { qbo_id: "77" }))).toBeNull();
    expect(coveredFeeCents(tx(253, 7.64, { stripe_payment_intent_id: "qbo_1_Payment_2" }))).toBeNull();
  });

  it("dates each fee the payment's day in the community's time zone, Operating's, under bank_fees", () => {
    const [e] = coveredFeeEntries([tx(300, 9, { date_created: "2027-03-01T03:00:00Z" })], { operatingFundId: OP, timeZone: TZ });
    expect(e).toMatchObject({ date: "2027-02-28", direction: "out", amount: 9, category: "bank_fees", fund: OP, label: "Online payment fees" });
  });
});

describe("§6.3: no double count", () => {
  // Three card payments, one debit card, one bank payment over $372.62 before 2.4.
  const payments = [
    tx(103, 3.29, { convenience_fee: "3.00" }), // card, owner pays 3%: 0.29
    tx(300, 9), // card, community pays: 9.00
    tx(200, 6.1, { date_created: "2027-03-20T15:00:00Z" }), // card, no owner fee: 6.10
    tx(253, 7.64), // debit card: 7.64
    tx(503, 4.02, { convenience_fee: "3.00" }), // bank, $500 before 2.4: 1.02
    tx(203, 1.62, { platform_fee: "1.38", convenience_fee: "3.00" }), // bank, owner covered all of it: nothing
    tx(400, null), // no Stripe fee yet: left out
  ];
  const sumCovered = 29 + 900 + 610 + 764 + 102;
  const bankFee = { id: "e-bank", status: "paid", title: "Monthly service fee", amount: "15.00", category: "bank_fees", fund: null, paid_date: "2027-03-31", expense_date: "2027-03-31", vendor: "First Bank", vendor_ref: null };
  const coveredFees = coveredFeeEntries(payments, { operatingFundId: OP, timeZone: TZ });
  const build = (over: Partial<FinancesInput> = {}) =>
    buildFinances({ viewer: "board", today: "2027-06-15", startMonth: 1, funds: FUNDS, allocations: [], expenses: [bankFee] as any[], requestTypes: new Map(), coveredFees, month: "2027-03", ...over } as FinancesInput);

  it("the category total is the typed bank fee plus Σ covered", () => {
    const a = build();
    expect(a.byCategory.find((r) => r.category === "bank_fees")?.total).toBe((1500 + sumCovered) / 100);
    expect(a.moneyOut).toBe((1500 + sumCovered) / 100);
    expect(a.byCategory.find((r) => r.category === "bank_fees")?.label).toBe("Bank and processing fees");
  });

  it("the derived line alone is Σ covered, before the typed bank fee", () => {
    const { lines } = build({ category: "bank_fees" });
    expect(lines?.[0]).toEqual({ date: "2027-03-20", title: "Online payment fees · 5 payments", amount: sumCovered / 100, payments: 5 });
    expect(lines?.[1]).toMatchObject({ title: "Monthly service fee", amount: 15, expenseId: "e-bank" });
    expect(lines).toHaveLength(2);
  });

  it("a typed month over the same month shows only its own figure", () => {
    const typed = { month: "2027-03", lines: [{ kind: "expense" as const, category: "bank_fees", fund: null, amount: 22 }], closingBalance: 1000, statement: null };
    const a = build({ typedMonths: [typed], category: "bank_fees" });
    expect(a.byCategory.find((r) => r.category === "bank_fees")?.total).toBe(22);
    expect(a.moneyOut).toBe(22);
    expect(a.lines).toEqual([]);
  });

  it("an owner sees the category total only, and no vendor row comes from a derived fee", () => {
    const a = build({ viewer: "owner", category: "bank_fees", ownersSeeVendors: true });
    expect(a.byCategory.find((r) => r.category === "bank_fees")?.total).toBe((1500 + sumCovered) / 100);
    expect(a.lines?.some((l) => l.title.startsWith("Online payment fees"))).toBe(false);
    expect(a.byVendor?.reduce((s, v) => s + v.total, 0)).toBe(15);
  });

  it("they are Operating's: picking another fund drops them", () => {
    expect(build({ fund: "f-res" }).moneyOut).toBe(0);
  });
});
