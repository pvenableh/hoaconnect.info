/**
 * Assessments are recognised (docs/spec-past-books.md §6.4): two one-time
 * assessments, $8,200.00 (March 2025) then $2,634.61 (September 2025), beside
 * monthly dues of $400.00.
 */
import { describe, expect, it } from "vitest";
import { chargesByHome, matchCharge } from "#core/shared/bank/past-charges";
import { monthsBetween, owedTable, type PastRate } from "#core/shared/bank/past-rates";
import { proposeFundSplit } from "#core/shared/bank/fund-split";
import { suggestLines } from "#core/shared/bank/row-lines";

const rate = (id: string, patch: Partial<PastRate>): PastRate => ({
  id, fromMonth: "2025-01", scope: "all", unitIds: [], method: "equal", amountCents: 40_000, unitAmounts: null,
  frequency: "monthly", dueDate: null, title: "Dues", fundLines: [{ fundId: "op", bps: 10_000 }], stream: "dues", basis: "record", ...patch,
});
const RATES = [
  rate("dues", {}),
  rate("roof", { fromMonth: "2025-03", frequency: "once", amountCents: 820_000, title: "Roof", stream: "assessment", fundLines: [{ fundId: "roof", bps: 10_000 }] }),
  rate("paint", { fromMonth: "2025-09", frequency: "once", amountCents: 263_461, title: "Paint", stream: "assessment", fundLines: [{ fundId: "paint", bps: 10_000 }] }),
];
const HOMES = ["a", "b", "c"].map((unitId) => ({ unitId, label: unitId }));
const START = "2026-01-01";
const owed = owedTable(RATES, HOMES as never, monthsBetween("2025-01", "2026-12"));
const charges = chargesByHome(owed, "2026-01");

const suggest = (amountCents: number, date: string, unitId: string | null = "a") =>
  suggestLines({ amountCents, date }, { rowUnitId: unitId, charges })[0];
const shape = (lines: Array<{ category?: string | null; amountCents: number }>) => lines.map((l) => [l.category, l.amountCents]);

describe("matching an amount", () => {
  it("every exact payment is an assessment, in its own month, even one paid early", () => {
    for (const unit of ["a", "b", "c"]) {
      expect(suggest(820_000, "2025-01-10", unit)).toMatchObject({ category: "assessment", unitId: unit, fundId: "roof", forMonths: [{ month: "2025-03", cents: 820_000 }] });
      expect(suggest(263_461, "2025-09-02", unit)).toMatchObject({ category: "assessment", fundId: "paint", forMonths: [{ month: "2025-09", cents: 263_461 }] });
    }
    expect(suggest(820_000, "2025-11-30")!.suggestedReason).toContain('the assessment "Roof"');
  });

  it("not one billed more than six months after the money arrived", () => {
    expect(matchCharge(charges.get("a"), 263_461, "2025-02-01")).toEqual({ type: "neither" });
    expect(matchCharge(charges.get("a"), 263_461, "2025-03-01")?.type).toBe("assessment");
  });

  it("an assessment and a month's dues are two lines that add to the cent", () => {
    const s = suggest(303_461, "2025-09-03")!;
    expect(s.amountCents).toBe(303_461);
    expect(shape(s.parts!)).toEqual([["assessment", 263_461], ["dues", 40_000]]);
    expect(s.parts!.reduce((t, l) => t + l.amountCents, 0)).toBe(303_461);
    expect(s.parts![1]).toMatchObject({ fundId: "op", forMonths: [{ month: "2025-09", cents: 40_000 }] });
  });

  it("dues and several months of dues stay as they were", () => {
    for (const cents of [40_000, 120_000]) {
      const s = suggest(cents, "2025-05-03")!;
      expect(s.misfit).toBeUndefined();
      expect(s.category).toBeUndefined();
      expect(s.parts).toBeUndefined();
    }
  });

  it("an amount that is neither is marked, and never offered as dues", () => {
    for (const cents of [50_000, 263_460, 820_001]) {
      const s = suggest(cents, "2025-09-03")!;
      expect(s).toMatchObject({ misfit: true, unitId: "a" });
      expect(s.category).not.toBe("dues");
      expect(s.suggestedReason).toContain("is not this home's dues or an assessment");
    }
  });

  it("with no home known, an assessment's amount is suggested with none; anything else is not", () => {
    expect(suggest(820_000, "2025-04-01", null)).toMatchObject({ category: "assessment", unitId: null, kind: "owner_payment" });
    expect(suggest(303_461, "2025-09-03", null)).toBeUndefined();
  });

  it("an amount only one home owes names that home", () => {
    const own = chargesByHome(owedTable([rate("one", { frequency: "once", fromMonth: "2025-04", title: "Window", stream: "assessment", amountCents: 100_000, unitAmounts: { b: 123_456 } })], HOMES as never, monthsBetween("2025-01", "2025-12")), "2026-01");
    expect(suggestLines({ amountCents: 123_456, date: "2025-04-02" }, { charges: own })[0]).toMatchObject({ unitId: "b", category: "assessment" });
  });
});

describe("Split by Fund and an assessment", () => {
  const split = (amountCents: number, date: string, paid: Parameters<typeof proposeFundSplit>[0]["paid"] = []) =>
    proposeFundSplit({ payment: { amountCents, date, unitId: "a" }, owed: owed.get("a")!, paid, applyOrder: "due_date_then_type", startDate: START });

  it("covers the assessment first, though dues are open and it is billed later", () => {
    const r = split(820_000, "2025-01-10");
    expect(shape(r.lines)).toEqual([["assessment", 820_000]]);
    expect(r.lines[0]!.forMonths).toEqual([{ month: "2025-03", cents: 820_000 }]);
    expect(r.why[0]).toContain('the assessment "Roof"');
  });

  it("splits an assessment and a month's dues to the cent", () => {
    const r = split(303_461, "2025-09-03", [{ month: "2025-03", stream: "assessment", fundId: "roof", cents: 820_000 }]);
    expect(shape(r.lines)).toEqual([["assessment", 263_461], ["dues", 40_000]]);
    // Dues go to the earliest month still open.
    expect(r.lines[1]!.forMonths).toEqual([{ month: "2025-01", cents: 40_000 }]);
  });

  it("an assessment billed every month follows the usual order", () => {
    const monthly = owedTable([RATES[0]!, rate("m", { title: "Reserve", stream: "assessment", amountCents: 12_000 })], HOMES as never, monthsBetween("2025-01", "2026-12"));
    const r = proposeFundSplit({ payment: { amountCents: 52_000, date: "2025-03-03", unitId: "a" }, owed: monthly.get("a")!, paid: [], applyOrder: "due_date_then_type", startDate: START });
    expect(r.lines.map((l) => l.forMonths![0]!.month)).toEqual(["2025-01", "2025-01"]);
  });

  it("a month's dues, and an assessment already paid, follow the usual order", () => {
    expect(shape(split(40_000, "2025-03-03").lines)).toEqual([["dues", 40_000]]);
    const again = split(820_000, "2025-05-01", [{ month: "2025-03", stream: "assessment", fundId: "roof", cents: 820_000 }]);
    expect(again.lines.some((l) => l.category === "dues")).toBe(true);
  });
});
