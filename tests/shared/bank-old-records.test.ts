/** Compare with the old treasurer's records (docs/spec-past-books.md §8.2). */
import { describe, expect, it } from "vitest";
import { compareOldRecords, comparisonSentence, matchHomes, parseOldRecords } from "#core/shared/bank/old-records";
import type { PastBankRow, PastLine } from "#core/shared/bank/past-summary";

const units = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `u${n}`, label: `Unit ${n}` }));
const line = (unitId: string, cents: number, extra: Partial<PastLine> = {}): PastLine => ({
  cents, kind: "owner_payment", unitId, fundId: null, category: null, forMonths: null, confirmed: true, ...extra,
});
const row = (id: string, date: string, cents: number, lines: PastLine[] = []): PastBankRow => ({ id, date, cents, name: id, accountId: "a", lines });
const old = (unitId: string, paidCents: number, extra = {}) => ({ home: unitId, unitId, paidCents, duesCents: null, assessmentCents: null, ...extra });

const compare = (rows: PastBankRow[], records: ReturnType<typeof old>[], covers = [2025]) =>
  compareOldRecords({ records: { covers, rows: records }, rows, startMonth: 1, units });
const homeOf = (c: ReturnType<typeof compare>, id: string) => c.homes.find((h) => h.unitId === id)!;

describe("parsing and matching", () => {
  it("reads a pasted spreadsheet with a header, money words and a total line", () => {
    const p = parseOldRecords("Home\tDues\tAssessment\tTotal paid\n4B\t$4,800.00\t$4,800.00\t$9,600.00\nUnit 5A\t100\t20\t\nTotal\t4900\t4820\t9720\n");
    expect(p.problems).toEqual([]);
    expect(p.rows).toEqual([
      { home: "4B", paidCents: 960000, duesCents: 480000, assessmentCents: 480000 },
      { home: "Unit 5A", paidCents: 12000, duesCents: 10000, assessmentCents: 2000 },
    ]);
  });

  it("reads CSV without a header, and names bad and repeated lines", () => {
    const p = parseOldRecords('4B,"1,200.00"\n5A,abc\n#4B,3');
    expect(p.rows).toEqual([{ home: "4B", paidCents: 120000, duesCents: null, assessmentCents: null }]);
    expect(p.problems.map((x) => [x.line, x.problem])).toEqual([[2, "Not an amount."], [3, "#4B is already on line 1."]]);
  });

  it("matches homes by PB.A's key and lists the unmatched", () => {
    const m = matchHomes(parseOldRecords("unit 4b,1\nLot 9,2").rows, [{ id: "x", unitNumber: "4B" }]);
    expect(m.rows.map((r) => r.unitId)).toEqual(["x", null]);
    expect(m.unmatched).toEqual(["Lot 9"]);
  });
});

describe("the reasons (§8.2)", () => {
  it("agrees, with cash counted by the row's date in the covered years", () => {
    const rows = [row("a", "2024-12-30", 100, [line("u1", 100)]), row("b", "2025-01-02", 200, [line("u1", 200, { forMonths: [{ month: "2024-12", cents: 200 }] })])];
    expect(homeOf(compare(rows, [old("u1", 200)]), "u1").reason).toBe("agrees");
    expect(homeOf(compare(rows, [old("u1", 300)], [2024, 2025]), "u1").reason).toBe("agrees");
  });

  it("an unlabelled payment of the shortfall is the clue", () => {
    const c = compare([row("a", "2025-02-01", 100, [line("u1", 100)]), row("free", "2025-03-03", 48000)], [old("u1", 48100)]);
    const h = homeOf(c, "u1");
    expect(h).toMatchObject({ reason: "elsewhere", differenceCents: -48000, clue: { id: "free" } });
    expect(h.words).toBe("One payment may be labelled to another home or not yet labelled ($480.00 on Mar 3)");
    expect(c.notLabelled.cents).toBe(48000);
  });

  it("a payment on a home that shows too much is the clue; one on a home that agrees is not", () => {
    const rows = [row("a", "2025-02-01", 500, [line("u2", 500)]), row("b", "2025-02-02", 500, [line("u2", 500)])];
    expect(homeOf(compare(rows, [old("u1", 500), old("u2", 500)]), "u1").reason).toBe("elsewhere");
    expect(homeOf(compare(rows, [old("u1", 500), old("u2", 1000)]), "u1").reason).toBe("no_deposits");
  });

  it("money the bank does not show, a deposit not in the old records, a home only in the bank", () => {
    const rows = [row("a", "2025-02-01", 100, [line("u1", 100)]), row("b", "2025-02-01", 900, [line("u2", 900)]), row("c", "2025-02-01", 70, [line("u3", 70, { kind: "paid_ahead" })])];
    const c = compare(rows, [old("u1", 300), old("u2", 400), old("u4", 50)]);
    expect(c.homes.map((h) => [h.unitId, h.reason])).toEqual([["u1", "not_shown"], ["u2", "not_in_old"], ["u3", "only_bank"], ["u4", "no_deposits"]]);
    expect(c).toMatchObject({ agree: 0, differ: 4, oldTotalCents: 750 });
    expect(c.labelled.cents).toBe(1070);
  });

  it("a suggestion does not count", () => {
    const c = compare([row("a", "2025-02-01", 100, [line("u1", 100, { confirmed: false })])], [old("u1", 100)]);
    expect(homeOf(c, "u1").bank.cents).toBe(0);
  });

  it("a split that differs is for the accountant, not a difference", () => {
    const rows = [row("a", "2025-02-01", 1000, [line("u1", 800, { category: "dues" }), line("u1", 200, { category: "assessment" })])];
    const c = compare(rows, [old("u1", 1000, { duesCents: 500, assessmentCents: 500 })]);
    expect(homeOf(c, "u1")).toMatchObject({ reason: "agrees", split: { bankDuesCents: 800, bankAssessmentCents: 200, forAccountant: true } });
    expect(c.differ).toBe(0);
    const unsplit = compare([row("a", "2025-02-01", 1000, [line("u1", 1000)])], [old("u1", 1000, { duesCents: 500, assessmentCents: 500 })]);
    expect(homeOf(unsplit, "u1").split).toMatchObject({ bankDuesCents: null, forAccountant: false });
  });

  it("an unmatched home is listed and counted apart", () => {
    const c = compare([], [{ home: "Lot 9", unitId: null as unknown as string, paidCents: 10, duesCents: null, assessmentCents: null }]);
    expect(comparisonSentence(c)).toBe("Compared with the treasurer's records: 0 agree, 0 differ, 1 not matched to a home.");
  });
});
