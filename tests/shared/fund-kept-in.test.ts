/**
 * Where an owner is told a fund's money is kept (docs/spec-fund-routing.md §7).
 * The route and the card are tested in funds-routes and resident-payments.
 */
import { describe, expect, it } from "vitest";
import { keptIn, type KeptInRouted } from "#core/shared/funds/kept-in";

const OP = "op";
const reserve = { id: "res", kind: "reserve" };
const routed = (over: Partial<KeptInRouted> = {}): KeptInRouted => ({
  funds: [{ id: "res", payout_account: "a-res" }, { id: "roof" }],
  accounts: [
    { id: "a-op", status: "active", is_default: true },
    { id: "a-res", status: "active", is_default: false, bank_account: { subtype: "savings" } },
  ],
  payouts: [],
  ...over,
});
const say = (input: KeptInRouted, fund = reserve) => keptIn(fund, { operatingFundId: OP, transfers: [], routed: input }).text;

describe("keptIn, routed", () => {
  it("says the account's kind, or just bank when it isn't linked to the feed", () => {
    expect(say(routed())).toBe("Kept in its own savings account");
    expect(say(routed({ accounts: [{ id: "a-res", status: "active", bank_account: null }] }))).toBe("Kept in its own bank account");
  });

  it("does not call a shared account the fund's own", () => {
    const shared = routed({ funds: [{ id: "res", payout_account: "a-res" }, { id: "roof", payout_account: "a-res" }] });
    expect(say(shared)).toBe("Kept in a separate savings account");
  });

  it("is kept with Operating when the account is Operating's, the default, or not payable", () => {
    const WITH = "Kept with the operating account";
    expect(say(routed({ funds: [{ id: "res" }] }))).toBe(WITH);
    expect(say(routed({ funds: [{ id: "res", payout_account: "a-op" }] }))).toBe(WITH);
    expect(say(routed({ funds: [{ id: OP, payout_account: "a-res" }, { id: "res", payout_account: "a-res" }] }))).toBe(WITH);
    for (const status of ["failing", "pending", "removed"]) {
      expect(say(routed({ accounts: [{ id: "a-res", status }] }))).toBe(WITH);
    }
  });

  it("dates only by a paid payout that carried the fund", () => {
    const line = (cents: number) => [{ fund: "res", cents }];
    const answer = keptIn(reserve, {
      operatingFundId: OP,
      transfers: [],
      routed: routed({
        payouts: [
          { status: "paid", arrival_date: "2026-12-03T00:00:00.000Z", route_lines: line(5) },
          { status: "paid", arrival_date: "2026-12-09", route_lines: line(0) },
          { status: "pending", arrival_date: "2026-12-10", route_lines: line(5) },
        ],
      }),
    });
    expect(answer).toEqual({ text: "Kept in its own savings account", dateLabel: "last arrived", date: "2026-12-03" });
  });
});

describe("keptIn, sweep", () => {
  const move = (from: string, to: string, date: string, status = "done") => ({ from_fund: from, to_fund: to, date, status });

  it("dates by the last done move from Operating into the fund", () => {
    const transfers = [move(OP, "res", "2026-11-02"), move(OP, "res", "2026-12-09"), move(OP, "res", "2026-12-12", "approved"), move("roof", "res", "2026-12-13")];
    expect(keptIn(reserve, { operatingFundId: OP, transfers })).toEqual({
      text: "Kept in the operating account until the board moves it",
      dateLabel: "last moved",
      date: "2026-12-09",
    });
  });

  it("any other fund is kept with Operating until money has been moved into it", () => {
    const pool = { id: "pool", kind: "other" };
    expect(keptIn(pool, { operatingFundId: OP, transfers: [] }).text).toBe("Kept with the operating account");
    expect(keptIn(pool, { operatingFundId: OP, transfers: [move(OP, "pool", "2026-12-01")] }).dateLabel).toBe("last moved");
  });
});
