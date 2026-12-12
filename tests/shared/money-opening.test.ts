import { describe, it, expect } from "vitest";
import {
  adjustmentOf, adjustmentRefusal, availableToMove, broughtForwardCharges, chargesBeforeStart, fundOpeningNow,
  isFirstOfMonth, openingOf, openingPlan, ownerLineSentence, statementTotal, statementTotalNow, storedStatementLines,
  suggestedStart, underReview, adjustedSince, type AdjustmentRecord, type OpeningRecord,
} from "#core/shared/money/opening";
import { lateFeesToApply } from "#core/shared/billing/engine";
import { chargeKindOf } from "#core/shared/funds/allocate";

// Package 4.11 (docs/spec-payments-desk.md §21): the start date, the opening
// under review, adjustments and a balance brought forward.

const FUNDS = [
  { id: "op", name: "Operating", kind: "operating", status: "active" },
  { id: "res", name: "Reserve", kind: "reserve", status: "active" },
  { id: "old", name: "Old pool", kind: "special", status: "closed" },
];
const LINES = [
  { bankAccountId: null, label: "Operating checking", mask: "1234", endingCents: 2_000_000, unclearedCents: 50_000, inTransitCents: 10_000 },
  { bankAccountId: null, label: "Reserve savings", mask: "9876", endingCents: 4_000_000, unclearedCents: 0, inTransitCents: 0 },
];
const EMPTY = { funds: FUNDS, charges: [], allocations: [], expenses: [], transfers: [] };

const opened = (over: Partial<OpeningRecord> = {}): OpeningRecord => ({
  id: "bo1", state: "open", startDate: "2026-01-01", statementLines: LINES, statementTotalCents: 5_960_000,
  fundLines: [{ fundId: "op", cents: 1_500_000 }, { fundId: "res", cents: 3_000_000 }],
  underReviewOpeningCents: 1_460_000, fileIds: ["f1"], note: null, openedAt: null, openedBy: null, ...over,
});
const adj = (over: Partial<AdjustmentRecord>): AdjustmentRecord => ({
  id: "a", kind: "fund", fundId: "res", amountCents: 0, feesCents: 0, memberId: null, unitId: null, year: null, reason: "Accountant",
  documentId: "d1", status: "posted", approvalId: "ap", requestedBy: "u1", postedAt: "2026-02-03T10:00:00Z", postedRows: null,
  clientKey: null, dateCreated: null, ...over,
});

describe("the opening plan", () => {
  it("totals the statements: ending − uncleared + in transit", () => {
    expect(statementTotal(LINES)).toBe(5_960_000);
  });

  it("opens every active fund on the start, and the rest is under review", () => {
    const p = openingPlan({ startDate: "2026-01-01", statementLines: LINES, fundLines: [{ fundId: "op", cents: 1_500_000 }], fileIds: ["f"] }, EMPTY);
    expect(p.refusals).toEqual([]);
    expect(p.fundOpenings).toEqual([
      { fundId: "op", cents: 1_500_000, date: "2026-01-01" },
      { fundId: "res", cents: 0, date: "2026-01-01" },
    ]);
    expect(p.underReviewCents).toBe(4_460_000);
  });

  it("refuses a mid-month start, no statement, no file, an unknown fund and a closed fund with money", () => {
    const p = openingPlan({ startDate: "2026-01-15", statementLines: [], fundLines: [{ fundId: "zz", cents: 1 }, { fundId: "old", cents: 5 }], fileIds: [] }, EMPTY);
    expect(p.refusals.map((r) => r.reason)).toEqual(["not_first_of_month", "no_statement", "no_file", "unknown_fund", "closed_fund"]);
    expect(isFirstOfMonth("2026-03-01")).toBe(true);
  });

  it("refuses open charges due before the start, but not a balance brought forward (D-75)", () => {
    const charges = [
      { id: "c1", status: "active", due_date: "2025-12-01" },
      { id: "c2", status: "paid", due_date: "2025-12-01" },
      { id: "c3", status: "active", due_date: "2025-12-01", request_type: "balance_forward" },
      { id: "c4", status: "active", due_date: "2026-01-01" },
    ];
    expect(chargesBeforeStart(charges, "2026-01-01")).toEqual(["c1"]);
    const p = openingPlan({ startDate: "2026-01-01", statementLines: LINES, fundLines: [], fileIds: ["f"] }, { ...EMPTY, charges });
    expect(p.refusals).toEqual([{ reason: "charges_before_start", ids: ["c1"] }]);
  });

  it("counts rows inside the opening cash: payments once per transaction", () => {
    const p = openingPlan({ startDate: "2026-01-01", statementLines: LINES, fundLines: [], fileIds: ["f"] }, {
      ...EMPTY,
      allocations: [
        { id: "x1", kind: "payment", date: "2025-12-03", transaction: "t1" },
        { id: "x2", kind: "payment", date: "2025-12-03", transaction: "t1" },
        { id: "x3", kind: "payment", date: "2026-01-03", transaction: "t2" },
      ],
      expenses: [{ status: "paid", paid_date: "2025-11-01" }],
      transfers: [{ status: "done", date: "2025-10-01" }],
    });
    expect(p.inside).toEqual({ payments: 1, expenses: 1, transfers: 1 });
  });

  it("keeps a draft's start date on its statement lines", () => {
    const row = { id: "bo1", state: "draft", statement_lines: storedStatementLines(LINES, "2026-04-01"), fund_lines: [], files: [] };
    expect(openingOf(row)!.startDate).toBe("2026-04-01");
    expect(openingOf({ ...row, state: "open" }, "2026-01-01")!.startDate).toBe("2026-01-01");
  });

  it("suggests the fiscal year's first day nearest", () => {
    expect(suggestedStart("2026-12-12", 1)).toBe("2027-01-01");
    expect(suggestedStart("2026-10-12", 1)).toBe("2026-01-01");
    expect(suggestedStart("2026-10-12", 7)).toBe("2026-07-01");
  });
});

describe("the line under review", () => {
  it("moves with posted fund and statement adjustments only", () => {
    const adjs = [
      adj({ id: "a1", amountCents: 800_000 }),
      adj({ id: "a2", kind: "statement", fundId: null, amountCents: -10_000 }),
      adj({ id: "a3", amountCents: 100_000, status: "proposed" }),
      adj({ id: "a4", amountCents: 999, status: "rejected" }),
    ];
    expect(underReview(opened(), adjs)).toBe(1_460_000 - 800_000 - 10_000);
    expect(availableToMove(opened(), adjs)).toBe(650_000 - 100_000);
    expect(fundOpeningNow("res", opened(), adjs)).toBe(3_800_000);
    expect(statementTotalNow(opened(), adjs)).toBe(5_950_000);
    expect(adjustedSince(adjs)).toEqual([{ id: "a1", fundId: "res", cents: 800_000, postedAt: "2026-02-03T10:00:00Z" }]);
  });

  it("tells owners plainly, and nothing at zero (D-78)", () => {
    expect(ownerLineSentence(0)).toBeNull();
    expect(ownerLineSentence(1_460_000)).toContain("$14,600.00");
  });

  it("reads rows into cents", () => {
    const a = adjustmentOf({ id: "x", kind: "owner", amount: "-25.50", fees_amount: "4.00", member: { id: "m" }, document: "d", status: "posted" });
    expect(a).toMatchObject({ kind: "owner", amountCents: -2550, feesCents: 400, memberId: "m", documentId: "d", status: "posted" });
  });
});

describe("asking for an adjustment", () => {
  const ctx = { opening: opened(), adjustments: [] as AdjustmentRecord[], funds: FUNDS };
  const ask = (over: Record<string, unknown>) => ({ kind: "fund" as const, fundId: "res", amountCents: 100, reason: "Accountant", documentId: "d", ...over });

  it("needs a reason and the accountant's document", () => {
    expect(adjustmentRefusal(ask({ reason: " " }), ctx)?.reason).toBe("no_reason");
    expect(adjustmentRefusal(ask({ documentId: null }), ctx)?.reason).toBe("no_document");
  });
  it("can't move more than is under review, or take more than a fund has", () => {
    expect(adjustmentRefusal(ask({ amountCents: 1_460_001 }), ctx)?.reason).toBe("over_line");
    expect(adjustmentRefusal(ask({ amountCents: 1_460_000 }), ctx)).toBeNull();
    expect(adjustmentRefusal(ask({ amountCents: -3_000_001 }), ctx)?.reason).toBe("over_fund");
  });
  it("refuses a second waiting adjustment to the same fund, and a closed fund", () => {
    const waiting = { ...ctx, adjustments: [adj({ status: "proposed", amountCents: 5 })] };
    expect(adjustmentRefusal(ask({}), waiting)).toMatchObject({ status: 409, reason: "waiting" });
    expect(adjustmentRefusal(ask({ fundId: "old" }), ctx)?.reason).toBe("closed_fund");
  });
  it("an owner balance: household, home, no credit with fees", () => {
    const o = (over: Record<string, unknown>) => ask({ kind: "owner", fundId: null, memberId: "m1", unitId: "u1", ...over });
    expect(adjustmentRefusal(o({ memberId: null }), ctx)?.reason).toBe("no_member");
    expect(adjustmentRefusal(o({ unitId: "u9" }), { ...ctx, memberUnits: ["u1"] })?.reason).toBe("unit");
    expect(adjustmentRefusal(o({ amountCents: -500, feesCents: 100 }), ctx)?.reason).toBe("credit_and_fees");
    expect(adjustmentRefusal(o({ amountCents: 0, feesCents: 0 }), ctx)?.reason).toBe("no_amount");
    expect(adjustmentRefusal(o({ amountCents: 0, feesCents: 100 }), ctx)).toBeNull();
  });
});

describe("a balance brought forward (D-76)", () => {
  const ctx = { orgId: "org", postedDay: "2026-02-03", operatingFundId: "op" };
  it("posts assessments to the fund and fees to Operating, due the day it posts", () => {
    const r = broughtForwardCharges({ id: "a1", amountCents: 120_000, feesCents: 5_000, memberId: "m1", unitId: "u1", fundId: "res", reason: "2025 dues", year: 2025 }, ctx);
    expect(r.credit).toBeNull();
    expect(r.charges.map((c) => [c.fund, c.amount, c.due_date, c.request_type, c.dedupe_key])).toEqual([
      ["res", 1200, "2026-02-03", "balance_forward", "opening:a1:assessments"],
      ["op", 50, "2026-02-03", "balance_forward", "opening:a1:fees"],
    ]);
  });
  it("posts a credit as a credit memo held in Operating", () => {
    const r = broughtForwardCharges({ id: "a2", amountCents: -30_000, feesCents: 0, memberId: "m1", unitId: null, fundId: null, reason: "Paid ahead", year: null }, ctx);
    expect(r.charges).toEqual([]);
    expect(r.credit!.transaction).toMatchObject({ method: "credit_memo", amount: 300, stripe_payment_intent_id: "opening_a2" });
    expect(r.credit!.allocation).toMatchObject({ fund: "op", kind: "credit", amount: 300 });
  });
  it("never earns a late fee, and its fees part ranks with late fees", () => {
    const policy = { enabled: true, amount: 25, grace_days: 0 };
    const base = { id: "c", member: "m", status: "active" as const, due_date: "2026-01-01", amount: 100, amount_remaining: 100 };
    expect(lateFeesToApply([{ ...base, request_type: "balance_forward" }], policy, "2026-06-01")).toEqual([]);
    expect(lateFeesToApply([{ ...base, request_type: "assessment" }], policy, "2026-06-01")).toHaveLength(1);
    expect(chargeKindOf("balance_forward", "fees")).toBe("late_fee");
    expect(chargeKindOf("balance_forward", "assessments")).toBe("charge");
  });
});
