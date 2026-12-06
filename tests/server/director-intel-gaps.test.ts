import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query?: unknown) => ({ collection, query }),
}));

const { buildMoneyIntel } = await import("../../core/server/utils/director-intel");

const fake = (tables: Record<string, any[]>) => ({
  request: async (op: any) => tables[op.collection] ?? [],
});
const base = {
  payment_expenses: [{ id: "e1", title: "Pump", category: "maintenance", amount: 100, expense_date: "2026-05-02", fund: "op" }],
};
const op = { id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: 500, opening_balance_date: "2026-01-01" };
const now = new Date("2026-12-06T12:00:00Z");

describe("director intel gaps", () => {
  it("names a missing opening balance on the Reserve fund, not just Operating", async () => {
    const reserve = { id: "r", name: "Reserve", kind: "reserve", status: "active", opening_balance: null, opening_balance_date: null };
    const intel = await buildMoneyIntel(fake({ ...base, finance_funds: [op, reserve] }), "o1", now);
    expect(intel!.gaps).toContain("no opening balance is set on the Reserve fund (Setup → Funds)");
    expect(intel!.gaps.join(";")).not.toContain("Operating fund");
  });

  it("still flags a missing Operating opening balance when the org has no funds at all", async () => {
    const intel = await buildMoneyIntel(fake({ ...base, finance_funds: [] }), "o1", now);
    expect(intel!.gaps).toContain("no opening balance is set on the Operating fund (Setup → Funds)");
  });

  it("names the months with no published bank statement", async () => {
    const intel = await buildMoneyIntel(
      fake({ ...base, finance_funds: [op], hoa_financial_reports: [{ report_type: "bank_statement", status: "published", period_start: "2025-01-01", period_end: "2026-05-31" }] }),
      "o1",
      now
    );
    expect(intel!.gaps).toContain("no bank statements are on record for Jun–Nov 2026 (6 months)");
    expect(intel!.text).toContain("Jun–Nov 2026");
  });

  it("adds no statement gap when none are on file or all months are covered", async () => {
    const none = await buildMoneyIntel(fake({ ...base, finance_funds: [op] }), "o1", now);
    expect(none!.gaps.some((g) => g.includes("bank statements"))).toBe(false);
    const full = await buildMoneyIntel(
      fake({ ...base, finance_funds: [op], hoa_financial_reports: [{ report_type: "bank_statement", status: "published", period_start: "2026-01-01", period_end: "2026-11-30" }] }),
      "o1",
      now
    );
    expect(full!.gaps.some((g) => g.includes("bank statements"))).toBe(false);
  });
});
