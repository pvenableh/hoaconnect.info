/**
 * A balance brought forward's fees part ranks and pins like a late fee in the
 * shared pieces that price or show a split (docs/spec-payments-desk.md §19.4).
 */
import { describe, it, expect } from "vitest";
import { autopayQuote, type AutopayChargeRow } from "#core/shared/billing/autopay";
import { billsOf, type BillCharge } from "#core/shared/billing/bills";
import { coversSentence } from "#core/shared/billing/covers";
import { creditFromRows } from "#core/shared/billing/dues-credit";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";

const charge = (id: string, over: Partial<BillCharge>): BillCharge => ({
  id, title: id, requestType: "monthly_dues", fundId: "op", fundName: "Operating", unitId: null, unitLabel: null, dueDate: "2026-01-01",
  remainingCents: 40000, creditCoversCents: 0, status: "active", payable: true, onItsWay: false, counted: true, ...over,
});
const fees = charge("fees", { title: "Balance brought forward, fees and interest", requestType: "balance_forward", balancePart: "fees", dueDate: "2026-12-01", remainingCents: 6000 });

describe("the owner's bills", () => {
  const book = billsOf([charge("dues", { title: "January dues" }), fees], { today: "2026-12-10", payerKey: "self", order: "interest_first", creditCents: 0 });
  const bills = book.groups.flatMap((g) => g.bills);
  const pinned = bills.find((b) => b.pinned)!;

  it("pin the brought-forward fees, as the quote does", () => {
    expect(pinned.lines.map((l) => [l.chargeId, l.kind, l.broughtForward])).toEqual([["fees", "late_fee", true]]);
  });

  it("do not call them the late fee", () => {
    const line = { chargeId: "fees", fundId: "op", title: fees.title, cents: 6000, kind: "late_fee" as const, owesCents: 6000 };
    const { sentence } = coversSentence([line], { bills, order: "interest_first" });
    expect(sentence).toBe("This pays $60.00 of fees and interest brought forward.");
    expect(coversSentence([], { bills, order: "interest_first", untouched: [] }).sentence).not.toContain("late fee");
  });
});

const row = (id: string, over: Record<string, unknown>) => ({ id, member: "m", status: "active", fund: "op", amount: 400, amount_remaining: 400, amount_paid: 0, due_date: "2026-01-01", request_type: "monthly_dues", date_created: "2026-01-01", title: id, ...over });
const FEES_ROW = row("fees", { request_type: "balance_forward", amount: 60, amount_remaining: 60, due_date: "2026-12-01", metadata: { part: "fees" } });

describe("autopay and the dues preview", () => {
  it("autopayQuote pays the fees first", () => {
    const q = autopayQuote([row("dues", {}), FEES_ROW] as unknown as AutopayChargeRow[], "us_bank_account", { communityState: "FL", fee: feeSettingsOf({}), order: "interest_first", operatingFundId: "op" })!;
    expect(q.lines.map((l) => l.chargeId)).toEqual(["fees", "dues"]);
  });

  it("creditFromRows spends held credit on the fees before a new dues charge", () => {
    const out = creditFromRows({
      plan: { periods: [{ key: "2027-01", charges: [{ memberId: "m", fundId: "op", cents: 10000, dueDate: "2027-01-01" }] }] } as any,
      open: [FEES_ROW],
      creditRows: [{ transaction: "t", member: "m", payment_request: null, amount: "100.00", date: "2026-11-01" }],
      waitingRows: [],
      funds: [{ id: "op", kind: "operating", status: "active" }],
      order: "interest_first",
    });
    expect(out.applied).toEqual({ "2027-01:0": 4000 });
  });
});
