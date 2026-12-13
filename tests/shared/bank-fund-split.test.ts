/** Splitting an owner payment by fund (docs/spec-past-books.md §6.2; plan §2.4a). */
import { describe, expect, it } from "vitest";
import { proposeFundSplit, proposeFundSplits, paidLinesOf, type PaidLine } from "#core/shared/bank/fund-split";
import { monthsBetween, owedTable, type PastRate } from "#core/shared/bank/past-rates";

const rate = (id: string, patch: Partial<PastRate> = {}): PastRate => ({
  id, fromMonth: "2025-01", scope: "all", unitIds: [], method: "equal", amountCents: 38_000, unitAmounts: null, frequency: "monthly", dueDate: null,
  title: id, fundLines: [{ fundId: "op", cents: 38_000 }], stream: "dues", basis: "record", ...patch,
});
/** The driving case's rates: dues $380 (then $400 from 2026) to Operating, a $120 assessment to Special assessment. */
const RATES = [
  rate("dues25"),
  rate("sa", { stream: "assessment", amountCents: 12_000, fundLines: [{ fundId: "sa", cents: 12_000 }] }),
  rate("dues26", { fromMonth: "2026-01", amountCents: 40_000, fundLines: [{ fundId: "op", cents: 40_000 }] }),
];
const START = "2027-01-01";
const MONTHS = monthsBetween("2025-01", "2027-12");
const owedFor = (rates = RATES, units = ["4B"]) => owedTable(rates, units.map((u) => ({ unitId: u, label: u, duesRateCents: null, weight: null })), MONTHS);
const split = (amountCents: number, date: string, opts: { paid?: PaidLine[]; months?: string[]; rates?: PastRate[]; order?: "due_date_then_type" | "due_date_only" } = {}) =>
  proposeFundSplit({
    payment: { amountCents, date, unitId: "4B", months: opts.months },
    owed: owedFor(opts.rates).get("4B")!,
    paid: opts.paid ?? [],
    applyOrder: opts.order ?? "due_date_then_type",
    startDate: START,
  });
/** Every month before `month` paid in full. */
const paidThrough = (month: string): PaidLine[] =>
  monthsBetween("2025-01", month).flatMap((m) => [
    { month: m, stream: "dues" as const, fundId: "op", cents: m < "2026-01" ? 38_000 : 40_000 },
    { month: m, stream: "assessment" as const, fundId: "sa", cents: 12_000 },
  ]);
const brief = (r: ReturnType<typeof split>) => r.lines.map((l) => [l.kind, l.fundId ?? null, l.category ?? null, l.amountCents, l.forMonths?.map((m) => `${m.month}:${m.cents}`) ?? null]);

describe("proposeFundSplit", () => {
  it("§16: a lump $1,500 from 4B on Mar 3 is Mar, Apr and May, dues before the assessment", () => {
    const r = split(150_000, "2025-03-03", { paid: paidThrough("2025-02") });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 114_000, ["2025-03:38000", "2025-04:38000", "2025-05:38000"]],
      ["owner_payment", "sa", "assessment", 36_000, ["2025-03:12000", "2025-04:12000", "2025-05:12000"]],
    ]);
    expect(r.lines.every((l) => l.suggestedFrom === "split_rule" && l.monthsBy === "rule" && l.unitId === "4B")).toBe(true);
    expect(r.why).toContain("Mar 2025: dues $380.00, assessment $120.00.");
  });

  it("rule 1: open months oldest first, then the next unpaid", () => {
    const r = split(100_000, "2025-03-20", { paid: paidThrough("2024-12") });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 76_000, ["2025-01:38000", "2025-02:38000"]],
      ["owner_payment", "sa", "assessment", 24_000, ["2025-01:12000", "2025-02:12000"]],
    ]);
  });

  it("rule 1: months typed by a person win, and the lines say so", () => {
    const r = split(50_000, "2025-03-20", { months: ["2025-06"] });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 38_000, ["2025-06:38000"]],
      ["owner_payment", "sa", "assessment", 12_000, ["2025-06:12000"]],
    ]);
    expect(r.lines[0]!.monthsBy).toBe("person");
  });

  it("rule 1: an amount equal to next month's and not this month's is for next month, with the reason", () => {
    const r = split(52_000, "2025-12-20", { paid: paidThrough("2025-11") });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 40_000, ["2026-01:40000"]],
      ["owner_payment", "sa", "assessment", 12_000, ["2026-01:12000"]],
    ]);
    expect(r.why[0]).toBe("$520.00 is Jan 2026's amount, not Dec 2025's, so it is for Jan 2026.");
  });

  it("rule 5: a payment made in January for December is split at December's rate", () => {
    const r = split(50_000, "2026-01-04", { paid: paidThrough("2025-11") });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 38_000, ["2025-12:38000"]],
      ["owner_payment", "sa", "assessment", 12_000, ["2025-12:12000"]],
    ]);
  });

  it("rule 2: dues before an assessment due the same day; due_date_only keeps the rates' order", () => {
    const first = [RATES[1]!, RATES[0]!];
    expect(brief(split(40_000, "2025-01-05", { rates: first }))).toEqual([
      ["owner_payment", "op", "dues", 38_000, ["2025-01:38000"]],
      ["owner_payment", "sa", "assessment", 2_000, ["2025-01:2000"]],
    ]);
    expect(brief(split(40_000, "2025-01-05", { rates: first, order: "due_date_only" }))).toEqual([
      ["owner_payment", "sa", "assessment", 12_000, ["2025-01:12000"]],
      ["owner_payment", "op", "dues", 28_000, ["2025-01:28000"]],
    ]);
  });

  it("rule 2: an assessment due later in the month comes after dues due on the 1st, whatever the order", () => {
    const roof = rate("roof", { fromMonth: "2025-03", stream: "assessment", frequency: "once", dueDate: "2025-03-15", amountCents: 120_000, fundLines: [{ fundId: "roof", cents: 120_000 }] });
    const r = split(60_000, "2025-03-02", { rates: [roof, RATES[0]!], paid: paidThrough("2025-02"), order: "due_date_only" });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 38_000, ["2025-03:38000"]],
      ["owner_payment", "roof", "assessment", 22_000, ["2025-03:22000"]],
    ]);
  });

  it("rule 3: short, the last line taken gets the rest and the month shows short", () => {
    const r = split(45_000, "2025-01-05");
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 38_000, ["2025-01:38000"]],
      ["owner_payment", "sa", "assessment", 7_000, ["2025-01:7000"]],
    ]);
    expect(r.why).toContain("Jan 2025: dues $380.00, assessment $70.00; short $50.00.");
  });

  it("rule 3: what is already paid counts, by stream and fund", () => {
    const r = split(12_000, "2025-01-20", { paid: [{ month: "2025-01", stream: "dues", fundId: "op", cents: 38_000 }] });
    expect(brief(r)).toEqual([["owner_payment", "sa", "assessment", 12_000, ["2025-01:12000"]]]);
  });

  it("rule 4: over runs on to the next months, paid ahead from the start, then Not explained yet", () => {
    const r = proposeFundSplit({
      payment: { amountCents: 160_000, date: "2026-11-02", unitId: "4B" },
      owed: owedFor().get("4B")!.filter((m) => m.month <= "2027-01"),
      paid: paidThrough("2026-10"),
      applyOrder: "due_date_then_type",
      startDate: START,
    });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 80_000, ["2026-11:40000", "2026-12:40000"]],
      ["owner_payment", "sa", "assessment", 24_000, ["2026-11:12000", "2026-12:12000"]],
      ["paid_ahead", null, null, 52_000, ["2027-01:52000"]],
      ["unexplained", null, null, 4_000, null],
    ]);
    expect(r.why.at(-1)).toBe("Not explained yet: $40.00.");
    expect(r.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(160_000);
  });

  it("rule 6: basis-point fund lines are paid as fundShares made them, to the cent", () => {
    const bps = rate("b", { amountCents: 10_001, fundLines: [{ fundId: "op", bps: 6_667 }, { fundId: "res", bps: 3_333 }] });
    const r = split(10_001, "2025-01-03", { rates: [bps] });
    expect(brief(r)).toEqual([
      ["owner_payment", "op", "dues", 6_668, ["2025-01:6668"]],
      ["owner_payment", "res", "dues", 3_333, ["2025-01:3333"]],
    ]);
  });

  it("splits nothing out of money that went out", () => {
    expect(split(-500, "2025-01-03").lines).toEqual([]);
  });
});

describe("proposeFundSplits", () => {
  it("fills each home's months in date order across its payments", () => {
    const owed = owedFor(RATES, ["1", "2"]);
    const result = proposeFundSplits(
      [
        { rowId: "b", unitId: "1", amountCents: 50_000, date: "2025-02-01" },
        { rowId: "a", unitId: "1", amountCents: 50_000, date: "2025-01-01" },
        { rowId: "c", unitId: "2", amountCents: 100_000, date: "2025-01-01" },
      ],
      { owed, paid: new Map(), applyOrder: "due_date_then_type", startDate: START },
    );
    expect(result.get("a")!.lines[0]!.forMonths).toEqual([{ month: "2025-01", cents: 38_000 }]);
    expect(result.get("b")!.lines[0]!.forMonths).toEqual([{ month: "2025-02", cents: 38_000 }]);
    expect(result.get("c")!.lines[0]!.forMonths).toEqual([{ month: "2025-01", cents: 38_000 }, { month: "2025-02", cents: 38_000 }]);
  });

  it("reads confirmed lines as paid months", () => {
    expect(
      paidLinesOf([
        { kind: "owner_payment", fundId: "op", category: "dues", forMonths: [{ month: "2025-01", cents: 38_000 }] },
        { kind: "owner_payment", fundId: null, category: null, forMonths: null },
        { kind: "paid_ahead", fundId: null, category: null, forMonths: [{ month: "2027-01", cents: 100 }] },
      ]),
    ).toEqual([{ month: "2025-01", stream: "dues", fundId: "op", cents: 38_000 }, { month: "2027-01", stream: null, fundId: null, cents: 100 }]);
  });
});
