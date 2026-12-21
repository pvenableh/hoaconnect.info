import { describe, it, expect } from "vitest";
import { isStale, noticeMatches, noticeWords, validateNotice } from "#core/shared/payments/notices";

const ctx = { today: "2026-12-20", owedCents: 35_000 };

describe("notices", () => {
  it("checks what a member says they sent", () => {
    expect(validateNotice({ amount: "350.00", method: "zelle", sentOn: "2026-12-18" }, ctx)).toMatchObject({ ok: true, amountCents: 35_000, overpays: false });
    expect(validateNotice({ amount: 400, method: "zelle", sentOn: "2026-12-18" }, ctx)).toMatchObject({ overpays: true });
    for (const bad of [
      { amount: 0, method: "zelle", sentOn: "2026-12-18" },
      { amount: 1.234, method: "zelle", sentOn: "2026-12-18" },
      { amount: 5, method: "cash", sentOn: "2026-12-18" },
      { amount: 5, method: "zelle", sentOn: "2026-12-21" },
      { amount: 5, method: "zelle", sentOn: "2026-10-01" },
      // More than payment_notices.amount (decimal 12,2) holds.
      { amount: 10_000_000_000, method: "zelle", sentOn: "2026-12-18" },
    ]) {
      expect(validateNotice(bad, ctx).ok).toBe(false);
    }
  });

  it("is stale at 10 days, not 9", () => {
    expect(isStale({ sent_on: "2026-12-10" }, "2026-12-20")).toBe(true);
    expect(isStale({ sent_on: "2026-12-11" }, "2026-12-20")).toBe(false);
    expect(isStale({ sent_on: "2026-12-01", status: "matched" }, "2026-12-20")).toBe(false);
  });

  it("says it in words and matches within 2 days before to 14 after", () => {
    expect(noticeWords({ amount: "350.00", method: "zelle", sent_on: "2026-12-18" })).toBe("$350.00 by Zelle, sent Dec 18, on its way");
    const n = { member: "m", cents: 35_000, sent_on: "2026-12-10" };
    const pay = (day: string, over = {}) => noticeMatches(n, { memberId: "m", cents: 35_000, day, ...over });
    expect([pay("2026-12-08"), pay("2026-12-07"), pay("2026-12-24"), pay("2026-12-25")]).toEqual([true, false, true, false]);
    expect(pay("2026-12-10", { memberId: "x" })).toBe(false);
    expect(pay("2026-12-10", { cents: 1 })).toBe(false);
  });
});
