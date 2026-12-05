import { describe, expect, it } from "vitest";
import { proposeDepositMatches, type DepositFacts } from "#core/shared/bank/deposit-match";
import type { FeedRow } from "#core/shared/bank/pairing";

const row = (id: string, amount: number, date: string, account = "chk", over: Partial<FeedRow> = {}): FeedRow => ({ id, account, amount, date, pending: false, removed_at: null, match_kind: "none", ...over });
const dep = (over: Partial<DepositFacts> = {}): DepositFacts => ({ id: "d1", status: "closed", depositDate: "2026-12-04", bankCents: null, totalCents: 431000, bankAccount: null, ...over });

describe("proposeDepositMatches", () => {
  it("prefers the bank total over the payments total", () => {
    const rows = [row("pay", 4310, "2026-12-05"), row("bank", 4290, "2026-12-06")];
    expect(proposeDepositMatches(rows, [dep({ bankCents: 429000 })])).toEqual([{ transactionId: "bank", depositId: "d1", on: "bank_total", days: 2 }]);
  });

  it("falls back to the payments total when no row has the bank total, or there is none", () => {
    expect(proposeDepositMatches([row("pay", 4310, "2026-12-05")], [dep({ bankCents: 429000 })])).toEqual([{ transactionId: "pay", depositId: "d1", on: "payments_total", days: 1 }]);
    expect(proposeDepositMatches([row("pay", 4310, "2026-12-04")], [dep()])).toEqual([{ transactionId: "pay", depositId: "d1", on: "payments_total", days: 0 }]);
  });

  it("the deposit's account only, when it has one", () => {
    expect(proposeDepositMatches([row("x", 4310, "2026-12-05", "sav")], [dep({ bankAccount: "chk" })])).toEqual([]);
    expect(proposeDepositMatches([row("x", 4310, "2026-12-05", "sav")], [dep()])).toHaveLength(1);
  });

  it("window: 0 to 5 days after the deposit date", () => {
    expect(proposeDepositMatches([row("x", 4310, "2026-12-09")], [dep()])).toHaveLength(1);
    expect(proposeDepositMatches([row("x", 4310, "2026-12-10")], [dep()])).toEqual([]);
    expect(proposeDepositMatches([row("x", 4310, "2026-12-03")], [dep()])).toEqual([]);
  });

  it("open and void deposits are left out; so are outflows, pending, removed and matched rows", () => {
    expect(proposeDepositMatches([row("x", 4310, "2026-12-05")], [dep({ status: "open" }), dep({ id: "d2", status: "void" })])).toEqual([]);
    expect(proposeDepositMatches([row("x", -4310, "2026-12-05")], [dep()])).toEqual([]);
    for (const over of [{ pending: true }, { removed_at: "2026-12-06" }, { match_kind: "deposit" }]) {
      expect(proposeDepositMatches([row("x", 4310, "2026-12-05", "chk", over)], [dep()])).toEqual([]);
    }
  });

  it("ties give no proposal; the nearest wins otherwise; one row per deposit", () => {
    expect(proposeDepositMatches([row("a", 4310, "2026-12-05"), row("b", 4310, "2026-12-05", "sav")], [dep()])).toEqual([]);
    expect(proposeDepositMatches([row("a", 4310, "2026-12-05"), row("b", 4310, "2026-12-07")], [dep()])).toEqual([{ transactionId: "a", depositId: "d1", on: "payments_total", days: 1 }]);
    // Two deposits of the same size the same day both want one row: neither gets it.
    expect(proposeDepositMatches([row("a", 4310, "2026-12-05")], [dep(), dep({ id: "d2" })])).toEqual([]);
    // Two rows, two deposits on different days: each its nearest.
    expect(
      proposeDepositMatches([row("a", 4310, "2026-12-05"), row("b", 4310, "2026-12-08")], [dep(), dep({ id: "d2", depositDate: "2026-12-07" })]),
    ).toEqual(expect.arrayContaining([
      { transactionId: "a", depositId: "d1", on: "payments_total", days: 1 },
      { transactionId: "b", depositId: "d2", on: "payments_total", days: 1 },
    ]));
  });
});
