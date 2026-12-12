/**
 * "New bill" notices (docs/spec-payments-owner.md §6.3, D-13, D-65, D-95): one
 * per bill, the lines and words, and what is never told.
 */
import { describe, expect, it } from "vitest";
import { chargePostedNotices, noticeDay, receiptBillLines, type PostedCharge } from "#core/shared/billing/posted-notices";

const FUNDS = { op: "Operating", res: "Reserve savings" };
const TODAY = "2026-11-20";
const dues = (over: Partial<PostedCharge> = {}): PostedCharge => ({
  id: "c1", member: "m1", unit: "u1", title: "December dues", request_type: "monthly_dues",
  amount: 320, amount_remaining: 320, due_date: "2026-12-01", fund: "op", status: "active", source: "schedule", ...over,
});
const reserve = () => dues({ id: "c2", amount: 80, amount_remaining: 80, fund: "res" });
const run = (charges: PostedCharge[], autopay: Record<string, unknown> | null = null) =>
  chargePostedNotices(charges, [{ id: "m1", autopay }], TODAY, FUNDS);

describe("chargePostedNotices", () => {
  it("two funds of one bill make one notice with both lines", () => {
    const [n, ...rest] = run([dues(), reserve()]);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({
      memberId: "m1",
      chargeIds: ["c1", "c2"],
      totalCents: 40000,
      subject: "New bill: December dues, $400.00 due Dec 1",
      lineText: "Operating $320.00, Reserve savings $80.00",
      message: "Operating $320.00, Reserve savings $80.00. Due Dec 1.",
      cta: { label: "Pay $400.00", path: "/payments" },
    });
  });

  it("two units, or two due days, are two notices", () => {
    expect(run([dues(), dues({ id: "c3", unit: "u2" })])).toHaveLength(2);
    expect(run([dues(), dues({ id: "c3", due_date: "2027-01-01" })]).map((n) => n.subject)).toEqual([
      "New bill: December dues, $320.00 due Dec 1",
      "New bill: January dues, $320.00 due Jan 1, 2027",
    ]);
  });

  it("never tells a draft, a QuickBooks copy, a pay-ahead month, a paid or already told charge, or a stranger's", () => {
    const skipped = [
      dues({ id: "a", status: "draft" }),
      dues({ id: "b", source: "quickbooks" }),
      dues({ id: "c", status: "paid", amount_remaining: 0, metadata: { paid_ahead: "pi_1" } }),
      dues({ id: "d", metadata: { paid_ahead: "pi_1" } }),
      dues({ id: "e", metadata: { posted_notice_at: "2026-11-19T00:00:00Z" } }),
      dues({ id: "f", member: "nobody" }),
      dues({ id: "g", amount_remaining: 0 }),
    ];
    expect(run(skipped)).toEqual([]);
  });

  it("a run posting only interest sends nothing; interest with dues joins the dues notice (D-65)", () => {
    const interest = dues({ id: "i", request_type: "interest", title: "Interest on December dues", amount: 3, amount_remaining: 3, due_date: "2026-11-20", source_id: "c1" });
    expect(run([interest])).toEqual([]);
    const [n, ...rest] = run([dues(), interest]);
    expect(rest).toEqual([]);
    expect(n!.totalCents).toBe(32300);
  });

  it("says autopay will pay only when it will", () => {
    const will = (charges: PostedCharge[], m: Record<string, unknown> | null) => run(charges, m)[0]!.autopayNote;
    expect(will([dues()], { autopay_scope: "dues" })).toBe("Autopay will pay this on Dec 1.");
    expect(will([dues()], null)).toBeNull();
    expect(will([dues()], { autopay_scope: "dues", autopay_ceiling: 100 })).toBeNull();
    expect(will([dues({ request_type: "assessment", title: "Roof" })], { autopay_scope: "dues" })).toBeNull();
    expect(will([dues({ request_type: "assessment", title: "Roof" })], { autopay_scope: "all" })).toBe("Autopay will pay this on Dec 1.");
    expect(will([dues({ due_date: "2026-11-01" })], { autopay_scope: "all" })).toBeNull();
  });
});

describe("receiptBillLines", () => {
  it("lists each bill on its own line with its split, then credit held", () => {
    const roof = dues({ id: "r", title: "Roof assessment", request_type: "assessment", due_date: "2026-12-15", fund: "res" });
    expect(
      receiptBillLines(
        [
          { chargeId: "c1", fundId: "op", amountCents: 32000 },
          { chargeId: "c2", fundId: "res", amountCents: 8000 },
          { chargeId: "r", fundId: "res", amountCents: 25000 },
          { chargeId: null, fundId: "op", amountCents: 1000 },
        ],
        [dues(), reserve(), roof],
        FUNDS,
      ),
    ).toEqual([
      "December dues: $400.00 (Operating $320.00, Reserve savings $80.00)",
      "Roof assessment: $250.00 (Reserve savings $250.00)",
      "Credit on your account: $10.00",
    ]);
  });
});

it("noticeDay leaves this year off", () => {
  expect(noticeDay("2026-12-01", TODAY)).toBe("Dec 1");
  expect(noticeDay("2027-12-01", TODAY)).toBe("Dec 1, 2027");
});
