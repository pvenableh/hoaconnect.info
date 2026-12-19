/**
 * Balances brought forward, split by fund (docs/spec-past-books.md §15 PB.7b).
 * A home's owed amount at the start goes to the funds it is behind in, from
 * the past rates (dues → Operating and the dues' fund lines, an assessment →
 * its fund), with `fundShares`' remainder rule; a home with no rate goes to
 * Operating and says so. Posted, each part is a charge in its fund, so a later
 * payment against it fills that fund.
 */
import { describe, expect, it } from "vitest";
import { broughtForwardFunds, broughtForwardSnapshot, fallbackWords } from "#core/shared/bank/into-books";
import { owedTable, type PastRate } from "#core/shared/bank/past-rates";
import type { PastBankRow } from "#core/shared/bank/past-summary";
import { fundShares } from "#core/shared/billing/split";
import { adjustmentRefusal, broughtForwardCharges, openingDocumentLabel, openingOf, openingPhraseOf, type AdjustmentRecord } from "#core/shared/money/opening";
import { batchHomes, batchPhrase, openingBatchOf, paidAheadBatchOf } from "#core/shared/money/paid-ahead";
import { allocatePayment, creditChargeOf } from "#core/shared/funds/allocate";

const OP = "f-op";
const SA = "f-sa";
const RES = "f-res";
const FUNDS = [{ id: OP }, { id: SA }, { id: RES }];
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

const rate = (r: Partial<PastRate> & Pick<PastRate, "id" | "stream" | "amountCents" | "fundLines">): PastRate => ({
  fromMonth: "2026-01", scope: "all", unitIds: [], method: "equal", unitAmounts: null, frequency: "monthly", dueDate: null, title: r.stream === "dues" ? "Dues" : "Special assessment", basis: "record", ...r,
});
const DUES = rate({ id: "dues", stream: "dues", amountCents: 38_000, fundLines: [{ fundId: OP, cents: 38_000 }] });
const ASSESSMENT = rate({ id: "sa", stream: "assessment", amountCents: 12_000, fundLines: [{ fundId: SA, cents: 12_000 }] });
const units = [{ unitId: "u1", label: "1" }] as any[];

/** One confirmed owner payment row, its months by fund. */
function paid(id: string, fundId: string | null, months: Array<[string, number]>, date = "2026-06-01"): PastBankRow {
  const cents = months.reduce((s, [, c]) => s + c, 0);
  return { id, date, cents, name: "ZELLE", accountId: "chk", lines: [{ cents, kind: "owner_payment", unitId: "u1", fundId, category: null, forMonths: months.map(([month, c]) => ({ month, cents: c })), confirmed: true }] };
}

const adj = (a: Partial<AdjustmentRecord>): AdjustmentRecord => ({
  id: "x", kind: "owner", status: "posted", fundId: null, amountCents: 0, feesCents: 0, memberId: "m1", unitId: "u1", year: 2026, reason: "Owed", documentId: "d",
  approvalId: null, requestedBy: "u", postedAt: null, postedRows: null, clientKey: null, dateCreated: null, ...a,
} as AdjustmentRecord);

const split = (cents: number, rows: PastBankRow[], extra: Partial<Parameters<typeof broughtForwardFunds>[0]> = {}) =>
  broughtForwardFunds({ unitId: "u1", cents, owed: owedTable([DUES, ASSESSMENT], units, MONTHS).get("u1"), rows, adjustments: [], operatingFundId: OP, funds: FUNDS, ...extra });

describe("broughtForwardFunds", () => {
  // Dues paid for every month but Oct–Dec, and $60.00 short in Sep: $1,200.00 behind.
  const dues = paid("d", OP, MONTHS.map((m, i) => [m, i >= 9 ? 0 : i === 8 ? 32_000 : 38_000] as [string, number]).filter(([, c]) => c));

  it("a home behind $1,200.00 of dues and $800.00 of the assessment brings forward two lines in two funds", () => {
    // Assessment: $1,440.00 owed, $640.00 paid → $800.00 behind.
    const sa = paid("s2", SA, MONTHS.slice(0, 5).map((m) => [m, 12_000] as [string, number]).concat([[MONTHS[5]!, 4_000]]));
    const r = split(200_000, [dues, sa]);
    expect(r).toEqual({ parts: [{ fundId: OP, cents: 120_000 }, { fundId: SA, cents: 80_000 }], fallback: null });
  });

  it("shares a different amount by the funds' figures with fundShares, to the cent", () => {
    const sa = paid("s2", SA, MONTHS.slice(0, 5).map((m) => [m, 12_000] as [string, number]).concat([[MONTHS[5]!, 4_000]]));
    // $1,000.01 typed as owed (a first-day balance not by fund): shared 120,000 : 80,000.
    const r = split(100_001, [dues, sa]);
    const want = fundShares(100_001, [{ fundId: OP, bps: 120_000 }, { fundId: SA, bps: 80_000 }]);
    expect(r.parts).toEqual([{ fundId: OP, cents: want[0] }, { fundId: SA, cents: want[1] }]);
    expect(r.parts.reduce((s, p) => s + p.cents, 0)).toBe(100_001);
  });

  it("dues with basis-point fund lines bring forward to Operating and the reserve by the dues' shares", () => {
    const shared = rate({ id: "d2", stream: "dues", amountCents: 10_001, fundLines: [{ fundId: OP, bps: 6_667 }, { fundId: RES, bps: 3_333 }] });
    const owed = owedTable([shared], units, ["2026-01", "2026-02", "2026-03"]).get("u1");
    const r = broughtForwardFunds({ unitId: "u1", cents: 30_003, owed, rows: [], adjustments: [], operatingFundId: OP, funds: FUNDS });
    const month = fundShares(10_001, [{ fundId: OP, bps: 6_667 }, { fundId: RES, bps: 3_333 }]);
    expect(r.parts).toEqual([{ fundId: OP, cents: 3 * month[0]! }, { fundId: RES, cents: 3 * month[1]! }]);
    expect(r.parts.reduce((s, p) => s + p.cents, 0)).toBe(30_003);
  });

  it("a home with no rate falls back to Operating and is named", () => {
    const r = broughtForwardFunds({ unitId: "u1", cents: 12_000, owed: owedTable([], units, MONTHS).get("u1"), rows: [], adjustments: [], operatingFundId: OP, funds: FUNDS });
    expect(r).toEqual({ parts: [{ fundId: OP, cents: 12_000 }], fallback: "no_rate" });
    expect(fallbackWords("Unit 10", 12_000, "no_rate")).toBe("Unit 10 has no past rate: its $120.00 is brought forward to Operating.");
  });

  it("owing nothing by fund (a typed first-day balance) goes to Operating, named", () => {
    const all = paid("all", OP, MONTHS.map((m) => [m, 38_000] as [string, number]));
    const sa = paid("sa", SA, MONTHS.map((m) => [m, 12_000] as [string, number]));
    expect(split(5_000, [all, sa])).toEqual({ parts: [{ fundId: OP, cents: 5_000 }], fallback: "not_by_fund" });
  });

  it("takes off what is brought forward already in each fund, and puts a closed fund's part in Operating", () => {
    const sa = paid("s2", SA, MONTHS.slice(0, 5).map((m) => [m, 12_000] as [string, number]).concat([[MONTHS[5]!, 4_000]]));
    const r = split(120_000, [dues, sa], { adjustments: [adj({ fundId: SA, amountCents: 80_000 })] });
    expect(r).toEqual({ parts: [{ fundId: OP, cents: 120_000 }], fallback: null });
    const closed = split(200_000, [dues, sa], { funds: [{ id: OP }, { id: SA, status: "closed" } as any] });
    expect(closed.parts).toEqual([{ fundId: OP, cents: 200_000 }]);
  });

  it("a payment with no fund yet (not split) does not move a fund's figure", () => {
    const unsplit = paid("u", null, MONTHS.map((m) => [m, 50_000] as [string, number]));
    expect(split(10_000, [unsplit]).parts.map((p) => p.fundId)).toEqual([OP, SA]);
  });

  it("each part's snapshot carries its own amount (books rule 23) and the home's", () => {
    const g = { unitId: "u1", label: "Unit 1", openingOwedCents: 0, owedCents: 600_000, total: { cents: 400_000, rows: [] }, differenceCents: 200_000, behind: ["2026-12"] } as any;
    const p = { proposedCents: 200_000, alreadyCents: 0 } as any;
    expect(broughtForwardSnapshot(2026, g, p, { fundId: SA, cents: 80_000 })).toMatchObject({ fundId: SA, homeCents: 200_000, amountCents: 80_000 });
    expect(broughtForwardSnapshot(2026, g, p)).toMatchObject({ amountCents: 200_000 });
    expect(broughtForwardSnapshot(2026, g, p)).not.toHaveProperty("fundId");
  });
});

describe("posted, collected", () => {
  it("the assessment part posts as a charge in the assessment fund, and a later payment allocates there", () => {
    const plan = broughtForwardCharges({ id: "a2", amountCents: 80_000, feesCents: 0, memberId: "m1", unitId: "u1", fundId: SA, reason: "Owed before Jan 1, 2027", year: 2026 }, { orgId: "o", postedDay: "2027-01-05", operatingFundId: OP });
    expect(plan.charges).toEqual([expect.objectContaining({ fund: SA, amount: 800, request_type: "balance_forward", dedupe_key: "opening:a2:assessments" })]);
    const charge = creditChargeOf({ id: "c2", ...plan.charges[0]! });
    const pay = allocatePayment({ amountCents: 30_000, charges: [charge], operatingFundId: OP });
    expect(pay.lines).toEqual([expect.objectContaining({ kind: "payment", chargeId: "c2", fundId: SA, amountCents: 30_000 })]);
    // Operating's part, with no fund on the line, posts to Operating as 4.11's single balance does.
    expect(broughtForwardCharges({ id: "a1", amountCents: 120_000, feesCents: 0, memberId: "m1", unitId: "u1", fundId: null, reason: "x", year: 2026 }, { orgId: "o", postedDay: "2027-01-05", operatingFundId: OP }).charges[0]!.fund).toBe(OP);
  });

  it("4.11's single balance reads the same with a fund, and names it; a credit takes no fund", () => {
    const a = { kind: "owner" as const, amountCents: 80_000, feesCents: 0, year: 2026 };
    expect(openingPhraseOf(a, { household: "Owner 1" })).toBe("Bring forward $800.00 owed by Owner 1 (2026, confirmed by the accountant)");
    expect(openingPhraseOf(a, { household: "Owner 1", fund: "Special assessment" })).toBe("Bring forward $800.00 owed by Owner 1 to Special assessment (2026, confirmed by the accountant)");
    // From the past-books worksheet (W1): its own words and the year summary; an accountant's keeps them (above).
    const ws = { ...a, pastYearId: "py26" };
    expect(openingPhraseOf(ws, { household: "Owner 1" })).toBe("Bring forward $800.00 owed by Owner 1 (2026, from the past-books worksheet)");
    expect(openingDocumentLabel(ws)).toBe("The 2026 year summary");
    expect(openingDocumentLabel(a)).toBe("The accountant's document");
    // From Balances on your first day (5.2): no accountant confirmed it, and its document is the list.
    const listed = { ...a, year: 2025, clientKey: "bal:k1:bf:1" };
    expect(openingPhraseOf({ ...listed, feesCents: 1_500 }, { household: "Olive Owner" })).toBe("Bring forward $815.00 owed by Olive Owner ($15.00 of it fees and interest) (from the first-day balances list)");
    expect(openingDocumentLabel(listed)).toBe("The balances list");
    // A paid-ahead credit is dated the start's year; its statements are the year before's.
    const credit = { ...ws, amountCents: -38_000, year: 2027 };
    expect(openingPhraseOf(credit, { household: "Owner 1" })).toBe("Bring forward a $380.00 credit for Owner 1 (2026, from the past-books worksheet)");
    expect(openingDocumentLabel(credit)).toBe("The 2026 year summary");
    const opening = openingOf({ id: "o1", state: "open", statement_lines: [], fund_lines: [], files: [], under_review_opening: "0.00", statement_total: "0.00" }, "2027-01-01")!;
    const ctx = { opening, adjustments: [], funds: [{ id: SA, name: "Special assessment", status: "active" }] as any };
    expect(adjustmentRefusal({ kind: "owner", fundId: SA, amountCents: 80_000, memberId: "m1", unitId: "u1", documentId: "d", reason: "Owed" }, ctx)).toBeNull();
    expect(adjustmentRefusal({ kind: "owner", fundId: SA, amountCents: -80_000, memberId: "m1", unitId: "u1", documentId: "d", reason: "Paid ahead" }, ctx)).toMatchObject({ reason: "credit_fund" });
  });
});

describe("the batch", () => {
  it("one home in two funds is two items and one home; PB.A's and PB.7's lists still read", () => {
    const b = openingBatchOf({ batch: "brought_forward", items: [
      { adjustmentId: "a1", memberId: "m1", unitId: "u1", cents: 120_000 },
      { adjustmentId: "a2", memberId: "m1", unitId: "u1", cents: 80_000, fundId: SA },
      { adjustmentId: "a3", memberId: "m2", unitId: "u2", cents: 10_000 },
    ] })!;
    expect(b.items.map((i) => i.fundId ?? null)).toEqual([null, SA, null]);
    expect(batchHomes(b)).toBe(2);
    expect(batchPhrase(b, "2027-01-01")).toBe("Bring forward balances for 2 homes, $2,100.00 (owed before Jan 1, 2027)");
    // PB.7's list as it was written, and PB.A's.
    const pb7 = openingBatchOf({ batch: "brought_forward", items: [{ adjustmentId: "a", memberId: "m", unitId: "u", cents: 100 }] })!;
    expect(pb7.items[0]).toEqual({ adjustmentId: "a", memberId: "m", unitId: "u", cents: 100 });
    expect(paidAheadBatchOf({ paidAhead: true, hold: true, items: [{ adjustmentId: "p", memberId: "m", unitId: "u", cents: 400 }] })).toEqual({ paidAhead: true, hold: true, items: [{ adjustmentId: "p", memberId: "m", unitId: "u", cents: 400 }] });
  });
});
