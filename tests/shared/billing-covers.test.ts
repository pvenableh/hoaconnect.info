// "This pays …" (docs/spec-payments-owner.md §2.8.3): the quote's lines, in
// the order given, in words.
import { afterEach, describe, expect, it } from "vitest";
import { allBills, billsOf, tickedChargeIds, type BillCharge } from "#core/shared/billing/bills";
import { coversSentence } from "#core/shared/billing/covers";
import { quote, type QuoteCharge } from "#core/shared/billing/quote";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";
import { ORDER_RULES, type ApplyOrder } from "#core/shared/funds/allocate";

type Row = { id: string; cents: number; due: string; title: string; type?: string; parent?: string };

function say(rows: Row[], order: ApplyOrder, amountCents: number) {
  const charges: BillCharge[] = rows.map((r) => ({
    id: r.id, title: r.title, requestType: r.type ?? "monthly_dues", fundId: null, fundName: "Operating",
    unitId: null, unitLabel: null, dueDate: r.due, remainingCents: r.cents, creditCoversCents: 0,
    status: "active", payable: true, onItsWay: false, parentId: r.parent ?? null,
  }));
  const book = billsOf(charges, { today: "2026-12-13", payerKey: "self", order, creditCents: 0 });
  const bills = allBills(book);
  const open: QuoteCharge[] = rows.map((r) => ({
    id: r.id, fundId: null, remainingCents: r.cents, dueDate: r.due, requestType: r.type ?? "monthly_dues",
    createdAt: null, title: r.title, source: null,
  }));
  const chargeIds = tickedChargeIds(book, bills.map((b) => b.key));
  const q = quote({ charges: open, chargeIds, amountCents, heldCreditCents: 0, method: "us_bank_account", fee: DEFAULT_FEE_SETTINGS, order });
  const reached = new Set(q.lines.map((l) => l.chargeId));
  return coversSentence(q.lines, { bills, order, untouched: bills.filter((b) => !b.lines.some((l) => reached.has(l.chargeId))).map((b) => b.key) });
}

const DEC: Row = { id: "dec", cents: 40000, due: "2026-12-01", title: "December dues" };
const LATE: Row = { id: "late", cents: 2500, due: "2026-12-11", title: "Late fee", type: "late_fee", parent: "dec" };
const JAN: Row = { id: "jan", cents: 40000, due: "2027-01-01", title: "January dues" };
const ROOF: Row = { id: "roof", cents: 25000, due: "2026-12-13", title: "Roof assessment", type: "assessment" };

describe("coversSentence", () => {
  afterEach(() => {
    ORDER_RULES.fees_last.pinned = [];
  });

  it("in full, then part of the next", () => {
    expect(say([DEC, ROOF], "due_date_then_type", 45000)).toEqual({
      sentence: "This pays December dues in full and $50.00 of the roof assessment.",
      orderNote: null,
    });
  });

  it("says what stays unpaid under fees last", () => {
    expect(say([DEC, LATE, JAN], "fees_last", 50000).sentence).toBe(
      "This pays December dues in full and $100.00 of January dues. The $25.00 late fee stays unpaid.",
    );
  });

  it("names fees by kind, with the note only under a pinning order", () => {
    ORDER_RULES.fees_last.pinned = ["interest", "late_fee"];
    const interest: Row = { id: "int", cents: 1240, due: "2026-11-01", title: "Interest", type: "interest" };
    const fee: Row = { id: "late", cents: 2500, due: "2026-11-02", title: "Late fee", type: "late_fee" };
    const out = say([interest, fee, DEC], "due_date_only", 10000);
    expect(out.sentence).toBe("This pays $12.40 of interest, the $25.00 late fee and $62.60 of December dues.");
    expect(out.orderNote).toBeNull();
    expect(say([interest, fee, DEC], "fees_last", 10000).orderNote).toContain("interest and fees first");
  });

  it("a bill split over funds is named once; more than three are counted", () => {
    const reserve: Row = { id: "res", cents: 8000, due: "2026-12-01", title: "December dues" };
    expect(say([DEC, reserve], "due_date_then_type", 48000).sentence).toBe("This pays December dues in full.");
    const many = [1, 2, 3, 4, 5].map((m): Row => ({ id: `m${m}`, cents: 100, due: `2026-0${m}-01`, title: "dues" }));
    expect(say(many, "due_date_then_type", 500).sentence).toBe(
      "This pays January dues in full, February dues in full, March dues in full and 2 more bills.",
    );
  });

  it("an untouched bill stays unpaid", () => {
    expect(say([DEC, JAN], "due_date_then_type", 10000).sentence).toBe("This pays $100.00 of December dues. January dues stay unpaid.");
  });
});
