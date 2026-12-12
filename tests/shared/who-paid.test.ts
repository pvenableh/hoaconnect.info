/**
 * Who has paid (docs/plan-ux-rollout.md W10.1): households from the summary's
 * charge rows, paid this month when none of their billed charges remain, the
 * unpaid longest late first. It sums only the summary's own `remaining`.
 */
import { describe, it, expect } from "vitest";
import { daysPast, lateWords, paidSentence, remindConfirm, whoPaid, type WhoPaidCharge } from "#core/shared/money/who-paid";

const c = (id: string, memberId: string | null, who: string, due: string, amount: number, remaining: number | null): WhoPaidCharge => ({
  id, title: `Charge ${id}`, who, unit: memberId ? `Unit ${memberId}` : "", memberId, due, amount, remaining,
});

const rows = [
  c("a", "m1", "Ava", "2026-12-01", 300, 0),
  c("b", "m2", "Ben", "2026-12-01", 300, 300),
  c("c", "m3", "Cy", "2026-12-01", 300, 0),
  c("d", "m3", "Cy", "2026-12-05", 50, 50), // a second charge this month, unpaid
  c("e", "m4", "Dee", "2026-10-01", 120, 120), // an old one, not this month
  c("f", null, "Eve", "2026-12-01", 300, 100),
];

describe("whoPaid", () => {
  const w = whoPaid({ chargeRows: rows, billedIds: ["a", "b", "c", "d", "f"], outstandingIds: ["b", "d", "e", "f"], today: "2026-12-12" });

  it("counts households billed this month and those fully paid", () => {
    expect(w.billed).toBe(4); // m1, m2, m3, Eve
    expect(w.paid).toBe(1); // only m1: m3 still owes its second charge
    expect(paidSentence(w)).toBe("1 of 4 households paid");
  });

  it("lists every household that owes, the longest late first, summing the summary's remaining", () => {
    expect(w.unpaid.map((h) => h.name)).toEqual(["Dee", "Ben", "Eve", "Cy"]);
    const dee = w.unpaid[0]!;
    expect(dee.daysLate).toBe(72);
    expect(dee.owed).toBe(120);
    const eve = w.unpaid.find((h) => h.name === "Eve")!;
    expect(eve.memberId).toBeNull();
    expect(eve.owed).toBe(100);
  });

  it("says nothing about the month when nothing was billed", () => {
    expect(paidSentence({ billed: 0, paid: 0 })).toBeNull();
  });
});

describe("words", () => {
  it("days late, due today, due later", () => {
    const fmt = (d: string) => d;
    expect(daysPast("2026-12-01", "2026-12-12")).toBe(11);
    expect(daysPast("2026-12-20", "2026-12-12")).toBe(0);
    expect(lateWords({ daysLate: 1, oldestDue: "2026-12-11" }, "2026-12-12", fmt)).toBe("1 day late");
    expect(lateWords({ daysLate: 0, oldestDue: "2026-12-12" }, "2026-12-12", fmt)).toBe("Due today");
    expect(lateWords({ daysLate: 0, oldestDue: "2026-12-20" }, "2026-12-12", fmt)).toBe("Due 2026-12-20");
  });

  it("the Remind confirm always names the household count", () => {
    expect(remindConfirm(1).title).toBe("Remind 1 household?");
    expect(remindConfirm(3).title).toBe("Remind 3 households?");
  });
});
