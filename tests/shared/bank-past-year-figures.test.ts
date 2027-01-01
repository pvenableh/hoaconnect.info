/**
 * The fund figures and the past year as ledger entries
 * (docs/spec-past-books.md §7.4, §7.5), and the driving case end to end (§16):
 * ten homes paying operating dues and a 40-year special assessment by lump
 * Zelle payments into one checking account, with no memos.
 */
import { describe, expect, it } from "vitest";
import { proposeFundSplits, type BulkPayment } from "#core/shared/bank/fund-split";
import { monthsBetween, owedTable, type PastRate } from "#core/shared/bank/past-rates";
import { fundFigures, pastYearFigures, throughAccountText, throughOtherFund } from "#core/shared/bank/past-year-figures";
import { homeGrid, type PastBankRow } from "#core/shared/bank/past-summary";

const rate = (id: string, patch: Partial<PastRate>): PastRate => ({
  id, fromMonth: "2025-01", scope: "all", unitIds: [], method: "equal", amountCents: 0, unitAmounts: null, frequency: "monthly", dueDate: null,
  title: id, fundLines: [], stream: "dues", basis: "record", ...patch,
});
const RATES = [
  rate("dues25", { amountCents: 38_000, fundLines: [{ fundId: "op", cents: 38_000 }] }),
  rate("sa", { stream: "assessment", amountCents: 12_000, fundLines: [{ fundId: "sa", cents: 12_000 }] }),
  rate("dues26", { fromMonth: "2026-01", amountCents: 40_000, fundLines: [{ fundId: "op", cents: 40_000 }] }),
];
const START = "2027-01-01";
const HOMES = Array.from({ length: 10 }, (_, i) => `u${i + 1}`);
const UNITS = HOMES.map((u) => ({ unitId: u, label: u, duesRateCents: null, weight: null }));
const owed = owedTable(RATES, UNITS, monthsBetween("2025-01", "2027-12"));
const FUNDS = [{ id: "op", name: "Operating", kind: "operating" }, { id: "sa", name: "Special assessment", kind: "special_assessment" }];
const ACCOUNTS = [{ id: "chk", label: "Operating checking ••6789", fundId: "op" }];

/** Four lumps a year per home, no memos: $1,500 in 2025 (three months of $500), $1,560 in 2026 (three of $520). */
function zelle(years: number[]): BulkPayment[] {
  return years.flatMap((y) =>
    HOMES.flatMap((u, h) =>
      ["01", "04", "07", "10"].map((m, q) => ({ rowId: `z${y}-${h}-${q}`, unitId: u, amountCents: y === 2025 ? 150_000 : 156_000, date: `${y}-${m}-0${(h % 8) + 1}` })),
    ),
  );
}

/** Confirmed rows from the proposed splits, as the summary reads them. */
function confirmed(payments: BulkPayment[]): PastBankRow[] {
  const result = proposeFundSplits(payments, { owed, paid: new Map(), applyOrder: "due_date_then_type", startDate: START });
  return payments.map((p) => ({
    id: p.rowId, date: p.date, cents: p.amountCents, name: "ZELLE", accountId: "chk",
    lines: result.get(p.rowId)!.lines.map((l) => ({ cents: l.amountCents, kind: l.kind, unitId: l.unitId ?? null, fundId: l.fundId ?? null, category: l.category ?? null, forMonths: l.forMonths ?? null, confirmed: true })),
  }));
}

const expense = (id: string, date: string, cents: number): PastBankRow => ({
  id, date, cents, name: "LAWN", accountId: "chk", lines: [{ cents, kind: "expense", unitId: null, fundId: "op", category: "landscaping", forMonths: null, confirmed: true }],
});

describe("Split by Fund over 40 Zelle rows for ten homes", () => {
  const payments = zelle([2025]);
  const rows = confirmed(payments);

  it("is one bulk step, every row fully split, and the fund totals equal the grid's", () => {
    expect(payments).toHaveLength(40);
    expect(rows.every((r) => r.lines.reduce((s, l) => s + l.cents, 0) === r.cents && r.lines.every((l) => l.kind === "owner_payment" && l.fundId))).toBe(true);
    const months = monthsBetween("2025-01", "2025-12");
    const grid = homeGrid({ rows, units: HOMES.map((id) => ({ id, label: id })), year: 2025, startMonth: 1, owed }, months);
    const figures = fundFigures({ year: 2025, startMonth: 1, rows, funds: FUNDS, accounts: ACCOUNTS, years: [{ year: 2025, openingFunds: null }], accountClosing: new Map() });
    const collected = figures.funds.reduce((s, f) => s + f.collected.cents, 0);
    expect(collected).toBe(grid.reduce((s, h) => s + h.total.cents, 0));
    expect(collected).toBe(6_000_000);
    expect(figures.funds.map((f) => [f.fundId, f.collected.cents])).toEqual([["op", 4_560_000], ["sa", 1_440_000]]);
    expect(grid.every((h) => h.differenceCents === 0 && h.owedCents === 600_000 && !h.behind.length)).toBe(true);
  });
});

describe("the driving case (§16)", () => {
  const late = { rowId: "late", unitId: "u10", amountCents: 52_000, date: "2026-12-15" };
  const rows = [...confirmed([...zelle([2025, 2026]), late]), expense("lawn25", "2025-06-01", -1_000_000), expense("lawn26", "2026-06-01", -1_200_000)];
  const years = [{ year: 2025, openingFunds: { op: 500_000, sa: 1_250_000 } }, { year: 2026, openingFunds: null }];
  const closing = 1_750_000 + 6_000_000 + 6_240_000 + 52_000 - 2_200_000;
  const figures = fundFigures({ year: 2026, startMonth: 1, rows, funds: FUNDS, accounts: ACCOUNTS, years, accountClosing: new Map([["chk", closing]]) });
  const [op, sa] = figures.funds;

  it("Special assessment should hold $41,300.00 at Dec 31, 2026, and Operating checking holds it", () => {
    expect(sa).toMatchObject({ openingCents: 2_690_000, openingFrom: "carried", shouldHoldCents: 4_130_000, accountIds: [], heldCents: null, heldBy: ["chk"], elsewhereCents: 4_130_000 });
    expect(sa!.collected.cents).toBe(1_440_000);
  });

  it("Operating: carried in, dues at each year's rate, less what was spent; money paid ahead is no fund's", () => {
    expect(op).toMatchObject({ openingCents: 4_060_000, collected: { cents: 4_800_000 }, spent: { cents: -1_200_000 }, shouldHoldCents: 7_660_000, heldCents: closing, elsewhereCents: 0 });
    expect(closing - op!.shouldHoldCents - sa!.shouldHoldCents).toBe(52_000);
    expect(rows.find((r) => r.id === "late")!.lines.map((l) => [l.kind, l.forMonths])).toEqual([["paid_ahead", [{ month: "2027-01", cents: 52_000 }]]]);
  });

  it("the typed first day is used as typed", () => {
    const y25 = fundFigures({ year: 2025, startMonth: 1, rows, funds: FUNDS, accounts: ACCOUNTS, years, accountClosing: new Map() });
    expect(y25.funds.map((f) => [f.openingFrom, f.openingCents, f.shouldHoldCents])).toEqual([["typed", 500_000, 4_060_000], ["typed", 1_250_000, 2_690_000]]);
  });

  it("an owner payment with no fund is not split, and counts for no fund", () => {
    const unsplit: PastBankRow = { id: "x", date: "2026-03-01", cents: 500, name: "x", accountId: "chk", lines: [{ cents: 500, kind: "owner_payment", unitId: "u1", fundId: null, category: null, forMonths: null, confirmed: true }] };
    const f = fundFigures({ year: 2026, startMonth: 1, rows: [unsplit], funds: FUNDS, accounts: ACCOUNTS, years: [], accountClosing: new Map() });
    expect(f.notSplit.cents).toBe(500);
    expect(f.funds.every((x) => x.collected.cents === 0 && x.openingFrom === "none")).toBe(true);
  });

  it("pastYearFigures: owner payments by the month they were for, income by group, expenses by category", () => {
    const entries = pastYearFigures({ year: 2026, startMonth: 1, rows, operatingFundId: "op" });
    const sum = (pick: (e: (typeof entries)[number]) => boolean) => Math.round(entries.filter(pick).reduce((s, e) => s + e.amount, 0) * 100);
    expect(sum((e) => e.category === "dues")).toBe(4_800_000);
    expect(sum((e) => e.category === "assessments" && e.fund === "sa")).toBe(1_440_000);
    expect(entries.find((e) => e.category === "landscaping")).toMatchObject({ direction: "out", amount: 12_000, fund: "op", date: "2026-06-01" });
    expect(entries.some((e) => e.date.startsWith("2027"))).toBe(false);
  });

  it("pastYearFigures: Not explained yet and unlabelled money are one entry per direction", () => {
    const loose: PastBankRow[] = [
      { id: "a", date: "2026-02-01", cents: 1_000, name: "a", accountId: "chk", lines: [{ cents: 1_000, kind: "unexplained", unitId: null, fundId: null, category: null, forMonths: null, confirmed: true }] },
      { id: "b", date: "2026-03-01", cents: 700, name: "b", accountId: "chk", lines: [] },
      { id: "c", date: "2026-03-05", cents: -300, name: "c", accountId: "chk", lines: [] },
    ];
    expect(pastYearFigures({ year: 2026, startMonth: 1, rows: loose })).toEqual([
      { date: "2026-03-01", direction: "in", amount: 17, category: "not_labelled", label: "Not yet labelled", fund: null },
      { date: "2026-03-05", direction: "out", amount: 3, category: "not_labelled", label: "Not yet labelled", fund: null },
    ]);
  });
});

describe("money through another fund's account", () => {
  const line = (over: Partial<{ kind: string; fundId: string | null; confirmed: boolean }> = {}) => ({ kind: "expense", fundId: "sa", confirmed: true, ...over });

  it("marks a labelled line whose fund is not its account's", () => {
    for (const kind of ["expense", "bank_fee", "owner_refund", "owner_payment", "bank_interest", "other_income"]) expect(throughOtherFund(line({ kind }), "op"), kind).toBe(true);
  });

  it("leaves a line of the account's own fund, or with no fund, or not confirmed", () => {
    expect(throughOtherFund(line({ fundId: "op" }), "op")).toBe(false);
    expect(throughOtherFund(line({ fundId: null }), "op")).toBe(false);
    expect(throughOtherFund(line({ confirmed: false }), "op")).toBe(false);
    expect(throughOtherFund(line(), null)).toBe(false);
  });

  it("leaves transfers between the community's own accounts, and money that counts for no fund", () => {
    for (const kind of ["transfer", "paid_ahead", "not_ours", "unexplained"]) expect(throughOtherFund(line({ kind }), "op"), kind).toBe(false);
  });

  // docs/plan-loan-tracking.md §4.1: a loan line is in the loan's fund, not the account's.
  it("marks a loan draw and a principal payment through another fund's account", () => {
    for (const kind of ["loan_draw", "loan_principal"]) {
      expect(throughOtherFund(line({ kind }), "op", "op"), kind).toBe(true);
      expect(throughOtherFund(line({ kind, fundId: "op" }), "op", "op"), kind).toBe(false);
    }
  });

  it("counts a loan line with no fund for Operating, as the fund figures do", () => {
    for (const kind of ["loan_draw", "loan_principal"]) {
      expect(throughOtherFund(line({ kind, fundId: null }), "sa", "op"), kind).toBe(true);
      expect(throughOtherFund(line({ kind, fundId: null }), "op", "op"), kind).toBe(false);
    }
    expect(throughOtherFund(line({ fundId: null }), "sa", "op")).toBe(false);
  });

  it("says which way the money went", () => {
    expect(throughAccountText(-12_000, "Checking ••1234")).toBe("Paid from Checking ••1234");
    expect(throughAccountText(12_000, "Checking ••1234")).toBe("Received in Checking ••1234");
  });
});
