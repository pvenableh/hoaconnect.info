/**
 * The unit is the account (docs/spec-payments-desk.md §17): a home's open
 * charges grouped by who they are billed to, a seller flagged by their
 * `end_date`, held credit by home, and aging by home holding the same money as
 * aging by household.
 */
import { describe, it, expect } from "vitest";
import { heldCreditByUnit, oneUnit, responsibleUnit, soleHome, unitMoney, type UnitLink } from "#core/shared/money/unit-money";
import { agingByUnit, delinquencyAging } from "#core/shared/reporting/ledger";

const links: UnitLink[] = [
  { member_id: "jane", unit_id: "u4", member_type: "owner", start_date: "2020-01-01", end_date: "2026-11-14", is_primary_unit: true },
  { member_id: "sam", unit_id: "u4", member_type: "owner", start_date: "2026-11-15", end_date: null },
  { member_id: "tess", unit_id: "u4", member_type: "tenant", end_date: null },
];
const charges = [
  { id: "c1", title: "October dues", member: "jane", unit: "u4", status: "overdue", amount: 406, amount_paid: 0, due_date: "2026-10-01" },
  { id: "c2", title: "November dues", member: "jane", unit: "u4", status: "partially_paid", amount: 406, amount_paid: 6, amount_remaining: 400, due_date: "2026-11-01" },
  { id: "c3", title: "Paid", member: "sam", unit: "u4", status: "paid", amount: 406, amount_paid: 406 },
  { id: "c4", title: "Elsewhere", member: "sam", unit: "u9", status: "active", amount: 50, amount_paid: 0 },
];
const names = (id: string) => ({ jane: "Jane Smith", sam: "Sam Ortiz" })[id] ?? id;

describe("unitMoney", () => {
  const out = unitMoney({ id: "u4", label: "Unit 4B" }, charges, links, [], [], { today: "2026-12-12", names });

  it("groups what is owed by who is billed, the former owner first and flagged by their last day", () => {
    expect(out.open.map((r) => [r.name, r.current, r.ownerUntil, r.owedCents])).toEqual([
      ["Jane Smith", false, "2026-11-14", 80600],
      ["Sam Ortiz", true, null, 0],
    ]);
    expect(out.totalCents).toBe(80600);
    expect(out.open[0]!.oldestDue).toBe("2026-10-01");
    expect(out.open[0]!.charges.map((c) => [c.id, c.remainingCents, c.movable])).toEqual([["c1", 40600, true], ["c2", 40000, false]]);
  });

  it("puts held credit on its payment's home, else the household's, and the parts add up", () => {
    const credit = heldCreditByUnit(
      [
        { member: "sam", payment_request: null, transaction: "t1", amount: 100 },
        { member: "sam", payment_request: null, transaction: { id: "t2" }, amount: 20 },
        { member: "sam", payment_request: null, transaction: "t3", amount: -30 },
        { member: "sam", payment_request: "c3", transaction: "t1", amount: 406 },
        { member: "jane", payment_request: null, transaction: "t4", amount: -5 },
      ],
      new Map([["t1", "u4"], ["t3", "u9"]]),
      links,
      "2026-12-12",
    );
    expect([...credit]).toEqual([["u4", 9000]]);
  });
});

describe("which home", () => {
  it("one home, or none when the rows span several", () => {
    expect(oneUnit(["u4", null, { id: "u4" }])).toBe("u4");
    expect(oneUnit(["u4", "u9"])).toBeNull();
    expect(oneUnit([null])).toBeNull();
  });

  it("a seller answers for no home after their last day", () => {
    expect(soleHome(links, "jane", "2026-11-14")).toBe("u4");
    expect(soleHome(links, "jane", "2026-11-15")).toBeNull();
    expect(responsibleUnit(links, "sam", "2026-12-12")).toBe("u4");
    expect(responsibleUnit(links, "tess", "2026-12-12")).toBeNull();
  });
});

describe("agingByUnit", () => {
  it("holds the same money as aging by household, a charge with no home under No home", () => {
    const rows = [...charges, { id: "c5", member: "sam", unit: null, status: "active", amount: 12.5, amount_paid: 0 }];
    const byHome = agingByUnit(rows, "2026-12-12");
    const byHousehold = delinquencyAging(rows, "2026-12-12", (m) => ({ id: String(m), name: String(m) }));
    expect(byHome.totals).toEqual(byHousehold.totals);
    expect(byHome.rows.find((r) => r.memberName === "No home")?.outstanding).toBe(12.5);
  });
});
