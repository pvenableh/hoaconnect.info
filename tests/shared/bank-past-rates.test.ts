/** Past rates and what each home owed (docs/spec-past-books.md §6.1, §6.3). */
import { describe, expect, it } from "vitest";
import { fundShares } from "#core/shared/billing/split";
import { monthTotal, monthsBetween, owedTable, pastRateOf, rateRefusal, suggestRates, type PastRate } from "#core/shared/bank/past-rates";

const unit = (id: string, extra: { duesRateCents?: number | null; weight?: number | null } = {}) => ({ unitId: id, label: id, duesRateCents: extra.duesRateCents ?? null, weight: extra.weight ?? null });
const UNITS = [unit("3A", { weight: 30 }), unit("3B", { weight: 30 }), unit("7", { weight: 40 })];

const rate = (id: string, patch: Partial<PastRate> = {}): PastRate => ({
  id, fromMonth: "2026-01", scope: "all", unitIds: [], method: "equal", amountCents: 40_000, unitAmounts: null, frequency: "monthly", dueDate: null,
  title: id, fundLines: [{ fundId: "op", cents: 40_000 }], stream: "dues", basis: "record", ...patch,
});
const YEAR = monthsBetween("2026-01", "2026-12");
const totals = (t: ReturnType<typeof owedTable>, u: string) => t.get(u)!.map(monthTotal);

describe("owedTable", () => {
  it("a July rate for three homes changes July on, and only for them", () => {
    const t = owedTable(
      [rate("base"), rate("large", { fromMonth: "2026-07", scope: "group", unitIds: ["3A", "3B"], amountCents: 46_000, fundLines: [{ fundId: "op", cents: 36_800 }, { fundId: "res", cents: 9_200 }] })],
      UNITS,
      YEAR,
    );
    expect(totals(t, "3A")).toEqual([...Array(6).fill(40_000), ...Array(6).fill(46_000)]);
    expect(totals(t, "7")).toEqual(Array(12).fill(40_000));
    expect(t.get("3A")![6]!.lines.map((l) => [l.fundId, l.cents])).toEqual([["op", 36_800], ["res", 9_200]]);
    expect(t.get("3A")![5]!.lines.map((l) => l.rateId)).toEqual(["base"]);
  });

  it("dues and an assessment stream run side by side; a later dues rate replaces dues only", () => {
    const t = owedTable(
      [
        rate("dues25", { fromMonth: "2025-01", amountCents: 38_000, fundLines: [{ fundId: "op", cents: 38_000 }] }),
        rate("sa", { fromMonth: "2025-01", stream: "assessment", amountCents: 12_000, fundLines: [{ fundId: "sa", cents: 12_000 }] }),
        rate("dues26", { fromMonth: "2026-01" }),
      ],
      UNITS,
      ["2025-12", "2026-01"],
    );
    expect(t.get("7")!.map((m) => m.lines.map((l) => `${l.rateId}:${l.cents}`))).toEqual([["dues25:38000", "sa:12000"], ["sa:12000", "dues26:40000"]]);
  });

  it("two assessments run side by side; a once-only one bills its month at its due date", () => {
    const t = owedTable(
      [
        rate("dues"),
        rate("a1", { stream: "assessment", amountCents: 5_000, fundLines: [] }),
        rate("roof", { fromMonth: "2026-03", stream: "assessment", frequency: "once", dueDate: "2026-03-15", amountCents: 120_000, fundLines: [{ fundId: "roof", bps: 10_000 }] }),
      ],
      UNITS,
      ["2026-02", "2026-03", "2026-04"],
    );
    expect(totals(t, "7")).toEqual([45_000, 165_000, 45_000]);
    expect(t.get("7")![1]!.lines.find((l) => l.rateId === "roof")).toMatchObject({ due: "2026-03-15", fundId: "roof" });
    expect(t.get("7")![0]!.lines.find((l) => l.rateId === "a1")!.fundId).toBeNull();
  });

  it("quarterly bills its month and every third; yearly each anniversary", () => {
    const t = owedTable([rate("q", { frequency: "quarterly", fromMonth: "2026-02" }), rate("y", { stream: "assessment", frequency: "yearly", fromMonth: "2025-06", amountCents: 100, fundLines: [] })], [unit("7")], YEAR);
    expect(totals(t, "7")).toEqual([0, 40_000, 0, 0, 40_000, 100, 0, 40_000, 0, 0, 40_000, 0]);
  });

  it("unit_rate reads today's dues rate × the period; percent_interest shares the total by weight", () => {
    const units = [unit("a", { duesRateCents: 30_000, weight: 1 }), unit("b", { duesRateCents: 45_000, weight: 2 })];
    const t = owedTable([rate("r", { method: "unit_rate", fundLines: [] }), rate("p", { stream: "assessment", method: "percent_interest", amountCents: 1_000, fundLines: [] })], units, ["2026-01"]);
    expect(t.get("a")![0]!.lines.map((l) => l.cents)).toEqual([30_000, 333]);
    expect(t.get("b")![0]!.lines.map((l) => l.cents)).toEqual([45_000, 667]);
  });

  it("basis-point fund lines split by fundShares, the remainder by the live engine's rule", () => {
    const shares = [{ fundId: "a", bps: 3_333 }, { fundId: "b", bps: 3_333 }, { fundId: "c", bps: 3_334 }];
    const t = owedTable([rate("r", { amountCents: 100, fundLines: shares })], [unit("7")], ["2026-01"]);
    const cents = t.get("7")![0]!.lines.map((l) => l.cents);
    expect(cents).toEqual(fundShares(100, shares));
    expect(cents).toEqual([33, 33, 34]);
  });

  it("a home's own amount under unitAmounts; fixed-cent fund lines scale to it", () => {
    const t = owedTable([rate("r", { unitAmounts: { "7": 50_000 }, fundLines: [{ fundId: "op", cents: 32_000 }, { fundId: "res", cents: 8_000 }] })], UNITS, ["2026-01"]);
    expect(t.get("7")![0]!.lines.map((l) => l.cents)).toEqual([40_000, 10_000]);
    expect(totals(t, "3A")).toEqual([40_000]);
  });

  it("an override replaces the month's total, scaled by the rate's shares; null owes nothing", () => {
    const t = owedTable([rate("r", { fundLines: [{ fundId: "op", cents: 32_000 }, { fundId: "res", cents: 8_000 }] })], UNITS, ["2026-01", "2026-02"], {
      "7": { "2026-01": 20_000, "2026-02": null },
    });
    expect(t.get("7")![0]).toMatchObject({ overridden: true, lines: [{ fundId: "op", cents: 16_000 }, { fundId: "res", cents: 4_000 }] });
    expect(t.get("7")![1]).toMatchObject({ overridden: true, lines: [] });
  });
});

describe("rateRefusal", () => {
  const ctx = { units: new Set(["3A", "3B", "7"]), funds: new Set(["op", "res"]) };
  it("takes a good rate, and one with no fund lines yet", () => {
    expect(rateRefusal(rate("r"), ctx)).toBeNull();
    expect(rateRefusal(rate("r", { fundLines: [], basis: "from_payments" }), ctx)).toBeNull();
  });
  it.each([
    [{ fromMonth: "2026-13" }, "bad_month"],
    [{ scope: "group" as const, unitIds: [] }, "no_homes"],
    [{ scope: "unit" as const, unitIds: ["3A", "3B"] }, "no_homes"],
    [{ amountCents: 0 }, "bad_amount"],
    [{ dueDate: "2026-01-15" }, "bad_due_date"],
    [{ title: " " }, "no_title"],
    [{ fundLines: [{ fundId: "op", cents: 30_000 }] }, "fund_lines_do_not_add_up"],
    [{ fundLines: [{ fundId: "op", bps: 9_000 }] }, "fund_lines_do_not_add_up"],
    [{ fundLines: [{ fundId: "op", cents: 20_000 }, { fundId: "res", bps: 5_000 }] }, "bad_fund_lines"],
    [{ fundLines: [{ fundId: "nope", cents: 40_000 }] }, "bad_fund_lines"],
  ])("refuses %o as %s", (patch, reason) => {
    expect(rateRefusal(rate("r", patch as Partial<PastRate>), ctx)).toBe(reason);
  });
});

describe("pastRateOf", () => {
  it("reads a past_rates row in dollars", () => {
    expect(pastRateOf({ id: 1, from_month: "2026-01", stream: "assessment", amount: "120.00", unit_amounts: { u: 130 }, fund_lines: [{ fundId: "sa", cents: 12000 }], units: null })).toMatchObject({
      id: "1", stream: "assessment", amountCents: 12_000, unitAmounts: { u: 13_000 }, fundLines: [{ fundId: "sa", cents: 12_000 }], scope: "all", frequency: "monthly", basis: "record",
    });
  });
});

describe("suggestRates", () => {
  it("groups homes by the amount they settled on and the month it changed", () => {
    const paid = new Map<string, Map<string, number>>();
    for (let n = 1; n <= 36; n++) {
      const m = new Map<string, number>();
      for (const month of YEAR) m.set(month, n <= 5 && month >= "2026-07" ? 46_000 : 40_000);
      paid.set(`u${n}`, m);
    }
    paid.get("u9")!.set("2026-03", 80_000); // one double payment is not a new rate
    const s = suggestRates(paid, 36);
    expect(s.map((x) => [x.fromMonth, x.amountCents, x.unitIds.length])).toEqual([["2026-01", 40_000, 36], ["2026-07", 46_000, 5]]);
    expect(s[1]!.text).toBe("5 of 36 homes paid $460.00 a month from July 2026");
  });
});
