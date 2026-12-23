import { describe, expect, it } from "vitest";
import { addDays, reportReminders } from "../../../core/shared/ledger/rules/reminders";
import type { JurisdictionRuleRow } from "../../../core/shared/ledger/rules/jurisdiction";

// Fixture rows with their own made-up numbers: the code must follow whatever the table says.
const row = (rule: string, kind: string, data: Record<string, unknown>, extra: Partial<JurisdictionRuleRow> = {}): JurisdictionRuleRow => ({
  jurisdiction: "US-FL", community_kind: kind, rule, effective_from: "2020-01-01", effective_to: null, data, citation: `cite ${rule}`, confirmed: "confirm_with_counsel", ...extra,
});
const tiers = (cuts: [number, number]) => ({
  tiers: [
    { code: "a", name: "Tier A", from: 0, to: cuts[0], basis: "cash" },
    { code: "b", name: "Tier B", from: cuts[0], to: cuts[1], basis: "accrual_fund" },
    { code: "c", name: "Tier C", from: cuts[1], basis: "accrual_fund" },
  ],
});
const rows: JurisdictionRuleRow[] = [
  row("report_tiers", "condominium", tiers([1000_00, 5000_00])),
  row("report_deadlines", "condominium", { prepare_days: 10, deliver_after_complete_days: 3, deliver_latest_days: 40 }),
  row("website_posting", "condominium", { min_units: 5, days: 7 }),
  row("tax_return", "any", { forms: ["F1"], due: "a day" }, { jurisdiction: "US" }),
  // another state, same rule names, different numbers
  row("report_tiers", "condominium", tiers([200_00, 300_00]), { jurisdiction: "US-TX" }),
];

describe("report reminders", () => {
  it("reads tier, next tier, dates, website and tax from rows", () => {
    const r = reportReminders({ rows, governingLaw: "fl_718", yearEnd: "2026-12-31", revenueCents: 900_00, units: 10 });
    expect(r.tier?.code).toBe("a");
    expect(r.nextTier).toMatchObject({ name: "Tier B", gap_cents: 100_00, per_unit_month_cents: Math.round(100_00 / 10 / 12) });
    expect(r.deadlines).toMatchObject({ prepare_by: "2027-01-10", give_owners_by: "2027-02-09", after_complete_days: 3 });
    expect(r.website).toMatchObject({ threshold: 5, unit: "units", applies: true, days: 7 });
    expect(r.tax).toMatchObject({ forms: ["F1"], due: "a day" });
  });
  it("tier changes at the boundary", () => {
    const at = (c: number) => reportReminders({ rows, governingLaw: "fl_718", yearEnd: "2026-12-31", revenueCents: c, units: 3 });
    expect(at(999_99).tier?.code).toBe("a");
    expect(at(1000_00).tier?.code).toBe("b");
    expect(at(5000_00).tier?.code).toBe("c");
    expect(at(5000_00).nextTier).toBeNull();
    expect(at(1).website?.applies).toBe(false);
  });
  it("a row for another state changes the tier with no code change", () => {
    const tx = rows.map((r) => (r.jurisdiction === "US-TX" ? { ...r, jurisdiction: "US-FL" } : r)).filter((r) => !(r.jurisdiction === "US-FL" && r.rule === "report_tiers" && r.data?.tiers && (r.data.tiers as any[])[0].to === 1000_00));
    expect(reportReminders({ rows: tx, governingLaw: "fl_718", yearEnd: "2026-12-31", revenueCents: 900_00 }).tier?.code).toBe("c");
  });
  it("a newer row replaces the old from its date", () => {
    const withNew = [...rows, row("report_tiers", "condominium", tiers([100_00, 200_00]), { effective_from: "2027-01-01" })];
    expect(reportReminders({ rows: withNew, governingLaw: "fl_718", yearEnd: "2026-12-31", revenueCents: 900_00 }).tier?.code).toBe("a");
    expect(reportReminders({ rows: withNew, governingLaw: "fl_718", yearEnd: "2027-12-31", revenueCents: 900_00 }).tier?.code).toBe("c");
  });
  it("says not covered without rows", () => {
    const r = reportReminders({ rows: [], governingLaw: "fl_718", yearEnd: "2026-12-31", revenueCents: 1 });
    expect(r.covered).toBe(false);
    expect(r.tier).toBeNull();
    expect(reportReminders({ rows, governingLaw: null, yearEnd: "2026-12-31", revenueCents: 1 }).covered).toBe(false);
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("code holds no threshold numbers", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("core/shared/ledger/rules/reminders.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).not.toMatch(/\b(150000|300000|500000|90|120|180|21|1000|100|25)\b/);
  });
});

describe("tax return day (walk #12)", () => {
  it("works the day out from the words", async () => {
    const { dueDayFromWords } = await import("#core/shared/ledger/rules/reminders");
    expect(dueDayFromWords("2026-12-31", "15th day of the 4th month after the year ends")).toBe("2027-04-15");
    expect(dueDayFromWords("2026-06-30", "15th day of the 4th month")).toBe("2026-10-15");
    expect(dueDayFromWords("2026-12-31", "a day")).toBeNull();
  });
});
