/**
 * M.1 — the opening entry on a community shaped like 1033 Lenox: a 28-unit Miami Beach condominium (Chapter 718)
 * with an Operating and a Reserve fund, starting mid-year with the year to date from its old books.
 * TEST DATA ONLY: made-up ids and figures, never the real community's rows (docs/plan-fund-ledger.md §3.5, call O4).
 */
import { describe, expect, it } from "vitest";
import { deriveAll } from "#core/shared/ledger/books/derive-more";
import type { DeriveInput } from "#core/shared/ledger/books/derive";
import type { OpeningRows } from "#core/shared/ledger/books/derive-opening";
import { YearToDateError, yearToDateLines } from "#core/shared/ledger/books/year-to-date";
import { trialBalance } from "#core/shared/ledger/books/trial-balance";
import { c, expectBalanced } from "./helpers";

const UNITS = Array.from({ length: 28 }, (_, i) => i + 1);
const input: DeriveInput = {
  operatingFund: "OP",
  today: "2026-09-10",
  mode: "test",
  bankAccounts: [
    { id: "OPB", fund: "OP", receives_payments: true },
    { id: "RSB", fund: "RS" },
  ],
  charges: [],
  transactions: [],
  allocations: [],
  expenses: [],
  transfers: [],
  deposits: [],
};

// Owners 1 to 6 owe something at the start; owner 7 holds credit. Everyone else is square.
const owes: Record<number, number> = { 1: 1250, 2: 480.5, 3: 2100, 4: 310, 5: 975.25, 6: 640 };
const adjustments = [
  ...Object.entries(owes).map(([n, amt]) => ({ id: `oa${n}`, kind: "owner", status: "posted", member: `m${n}`, unit: `u${n}`, amount: amt, fees_amount: 0, posted_at: "2026-06-30T12:00:00Z" })),
  { id: "oa7", kind: "owner", status: "posted", member: "m7", unit: "u7", amount: -325, fees_amount: 0, posted_at: "2026-06-30T12:00:00Z" },
];
const sourceCharges = Object.entries(owes).map(([n, amt]) => ({ id: `ob${n}`, source: "opening", source_id: `oa${n}`, member: `m${n}`, unit: `u${n}`, fund: "OP", amount: amt, due_date: "2026-06-30", request_type: "balance_forward", status: "active" }));

// Cash: Operating's bank holds $182,400 and the Reserve's $1,046,000; funds' openings are those, less what Operating holds for the Reserve (none).
const rows = (yearToDate?: OpeningRows["yearToDate"]): OpeningRows => ({
  booksStartDate: "2026-07-01",
  timezone: "America/New_York",
  opening: {
    id: "bo1033",
    state: "open",
    statement_lines: [
      { bankAccountId: "OPB", label: "Operating", endingCents: c(182400), unclearedCents: 0, inTransitCents: 0 },
      { bankAccountId: "RSB", label: "Reserve", endingCents: c(1046000), unclearedCents: 0, inTransitCents: 0 },
    ],
    fund_lines: [
      { fundId: "OP", cents: c(182400) },
      { fundId: "RS", cents: c(1046000) },
    ],
    under_review_opening: 0,
  },
  funds: ["OP", "RS"].map((id) => ({ id, status: "active", opening_balance_date: "2026-07-01", date_created: "2025-01-01" })),
  adjustments,
  sourceCharges,
  yearToDate,
});

const owedTotal = Object.values(owes).reduce((s, a) => s + Math.round(a * 100), 0);

describe("M.1 — the opening entry of a 28-unit condominium starting 1 July", () => {
  it("every fund balances, the receivable is exactly what owners owe, paid ahead is what they hold", () => {
    const r = deriveAll(input, { opening: rows() });
    expect(r.gaps).toEqual([]);
    const e = r.entries.find((x) => x.rule === "L28")!;
    expect(e).toMatchObject({ kind: "opening", entry_date: "2026-07-01" });
    expectBalanced(e);
    const tb = trialBalance(e.lines);
    expect([...tb.fundTotals.values()].every((v) => v === 0)).toBe(true);
    expect(tb.byFund.get("OP")!.get("1100")).toBe(owedTotal);
    expect(tb.byFund.get("OP")!.get("2100")).toBe(-c(325));
    // The receivable by owner: one line each, member named, equal to what the owner owes.
    const byOwner = new Map<string, number>();
    for (const l of e.lines.filter((x) => x.account === "1100")) byOwner.set(String(l.member), (byOwner.get(String(l.member)) ?? 0) + l.amount_cents);
    for (const n of UNITS.filter((u) => owes[u])) expect(byOwner.get(`m${n}`)).toBe(Math.round(owes[n]! * 100));
    expect(byOwner.size).toBe(Object.keys(owes).length);
    // Cash by fund is the bank by fund; nothing is emailed (this is pure: no I/O at all).
    expect(tb.byFund.get("OP")!.get("1000")).toBe(c(182400));
    expect(tb.byFund.get("RS")!.get("1000")).toBe(c(1046000));
  });

  it("carries the year to date: income, expense by category, and the fund balance takes the rest", () => {
    const ytd = yearToDateLines([
      { fund: "OP", kind: "income", category: "monthly_dues", cents: c(412000) },
      { fund: "OP", kind: "income", category: "late_fee", cents: c(800) },
      { fund: "OP", kind: "expense", category: "insurance", cents: c(143000) },
      { fund: "OP", kind: "expense", category: "utilities", cents: c(51200) },
      { fund: "RS", kind: "income", category: "interest_earned", cents: c(9100) },
      { fund: "RS", kind: "income", category: "assessment", cents: c(150000) },
    ]);
    const r = deriveAll(input, { opening: rows(ytd) });
    expect(r.gaps).toEqual([]);
    const e = r.entries.find((x) => x.rule === "L28")!;
    expectBalanced(e);
    const tb = trialBalance(e.lines);
    const op = tb.byFund.get("OP")!;
    expect(op.get("4000")).toBe(-c(412000));
    expect(op.get("4100")).toBe(-c(800));
    expect(op.get("5000")).toBe(c(143000));
    expect(op.get("5020")).toBe(c(51200));
    // 3000 takes the rest: minus everything else in the fund (debit positive).
    expect(op.get("3000")).toBe(-(c(182400) + owedTotal - c(325) - c(412000) - c(800) + c(143000) + c(51200)));
    expect([...tb.fundTotals.values()].every((v) => v === 0)).toBe(true);
    // Cash is still what the banks hold: the year to date moves no money.
    expect(op.get("1000")).toBe(c(182400));
    expect(tb.byFund.get("RS")!.get("4200")).toBe(-c(9100));
    expect(tb.byFund.get("RS")!.get("4010")).toBe(-c(150000));
  });

  it("refuses what L28 refuses: a balance sheet account or a negative amount", () => {
    expect(() => yearToDateLines([{ fund: "OP", kind: "income", category: "monthly_dues", cents: -5 }])).toThrow(YearToDateError);
    expect(() => yearToDateLines([{ fund: "OP", kind: "income", category: "balance_forward", cents: 5 }])).toThrow(/opening entry/);
  });

  it("an unknown category reads as other, as everywhere else in the ledger", () => {
    expect(yearToDateLines([{ fund: null, kind: "expense", category: "mystery", cents: 100 }, { fund: null, kind: "income", category: "mystery", cents: 50 }])).toEqual([
      { fund: null, account: "4300", cents: -50 },
      { fund: null, account: "5110", cents: 100 },
    ]);
  });

  it("a year-to-date line in a fund the opening does not list is refused, not guessed", () => {
    const r = deriveAll(input, { opening: rows([{ fund: "ZZ", account: "5000", cents: 100 }]) });
    expect(r.entries.some((x) => x.rule === "L28")).toBe(false);
    expect(r.gaps.length).toBe(1);
  });
});

describe("a stored year to date that cannot be read", () => {
  it("is a gap on L28, never an opening entry without it", () => {
    const r = deriveAll(input, { opening: { ...rows(), yearToDateError: "income: an amount must be whole cents, not negative (it is -5)." } });
    expect(r.entries.some((x) => x.rule === "L28")).toBe(false);
    expect(r.gaps).toEqual([expect.objectContaining({ rule: "L28", message: expect.stringContaining("year to date") })]);
  });
});
