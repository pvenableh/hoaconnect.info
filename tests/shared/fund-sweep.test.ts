/**
 * The guided sweep's arithmetic (docs/spec-fund-routing.md §6, package 6.3):
 * only money already in the bank counts, the payments behind each number, the
 * one direction it ever proposes, §4.6's returned payment (sweep and routed),
 * and which recorded move a confirmed bank pair is.
 */
import { describe, expect, it } from "vitest";
import { likelyPairKind, moneyInBank, openTransferForPair, sweepSuggestions, type SweepAllocation, type SweepInput, type SweepTransfer } from "#core/shared/funds/sweep";

const funds = [
  { id: "op", name: "Operating", kind: "operating", status: "active" },
  { id: "res", name: "Reserve", kind: "reserve", status: "active" },
  { id: "roof", name: "Roof assessment", kind: "special_assessment", status: "active" },
  { id: "pool", name: "Pool", kind: "other", status: "active" },
];
const accounts = [
  { id: "chk", fund: null, status: "active", receives_payments: true },
  { id: "sav", fund: "res", status: "active" },
];

const paid = (id: string) => ({ id, method: "online", payout: { status: "paid" } });
let n = 0;
const alloc = (fund: string, amount: number, extra: Partial<SweepAllocation> = {}): SweepAllocation => ({
  id: `a${++n}`, fund, kind: "payment", amount, date: "2026-12-01", account: "chk", transaction: paid(`t${n}`), ...extra,
});
const transfer = (from: string, to: string, amount: number, extra: Partial<SweepTransfer> = {}): SweepTransfer => ({
  id: `x${++n}`, from_fund: from, to_fund: to, amount, status: "done", date: "2026-12-02", source: "manual", kind: "bank_move", ...extra,
});
const run = (over: Partial<SweepInput>) =>
  sweepSuggestions({ loans: [], operatingFundId: "op", funds, accounts, allocations: [], transfers: [], deposits: true, ...over });

describe("moneyInBank: only money already in the bank", () => {
  it("an online payment counts once its payout is paid; a check once its deposit is closed", () => {
    const of = (transaction: SweepAllocation["transaction"], deposits = true) => moneyInBank(alloc("res", 1, { transaction }), deposits);
    expect(of(paid("p"))).toBe(true);
    for (const payout of [null, undefined, "po-1", { status: "in_transit" }, { status: "pending" }, { status: "failed" }]) {
      expect(of({ id: "p", method: "online", payout })).toBe(false);
      // As the webhook stores it: no method at all.
      expect(of({ id: "p", method: null, payout })).toBe(false);
    }
    expect(of({ id: "p", method: null, payout: { status: "paid" } })).toBe(true);
    // An offline row from before the method field still reads as by hand.
    expect(of({ id: "o", method: null, stripe_payment_intent_id: "offline_x" }, false)).toBe(true);
    expect(of({ id: "c", method: "check", deposit: { status: "closed" } })).toBe(true);
    expect(of({ id: "c", method: "check", deposit: { status: "open" } })).toBe(false);
    expect(of({ id: "c", method: "check" })).toBe(false);
    // Where deposits are not tracked, everything by hand is in Operating (Phase 1).
    expect(of({ id: "c", method: "check" }, false)).toBe(true);
    expect(of({ id: "m", method: "credit_memo" })).toBe(false);
    expect(of(null)).toBe(true);
  });
});

describe("sweepSuggestions", () => {
  it("each restricted fund's share of the paid-out payments, with the payments behind it; other funds never", () => {
    const items = run({
      allocations: [
        alloc("op", 426.66),
        alloc("res", 106.67, { date: "2026-11-30", member: { first_name: "Ann", last_name: "Lee" } }),
        alloc("res", 80, { date: "2026-12-04" }),
        alloc("res", 500, { transaction: { id: "in-stripe", method: "online", payout: { status: "in_transit" } } }),
        alloc("roof", 230),
        alloc("pool", 40),
      ],
    });
    expect(items.map((i) => [i.fundId, i.fromFundId, i.toFundId, i.reason, i.moveCents])).toEqual([
      ["res", "op", "res", "share_of_payments", 18667],
      ["roof", "op", "roof", "share_of_payments", 23000],
    ]);
    expect(items[0]).toMatchObject({ since: "2026-11-30", otherCents: 0, waiting: null });
    expect(items[0]!.payments.map((p) => [p.name, p.cents])).toEqual([["Ann Lee", 10667], [null, 8000]]);
  });

  it("earlier moves settle the oldest payments; money landing in the fund's own account is not owed", () => {
    const [item] = run({
      allocations: [
        alloc("res", 100, { date: "2026-11-01" }),
        alloc("res", 100, { date: "2026-12-01" }),
        alloc("res", 75, { account: "sav" }),
      ],
      transfers: [transfer("op", "res", 140)],
    });
    expect(item).toMatchObject({ owedCents: 6000, since: "2026-12-01" });
    expect(item!.payments.map((p) => p.cents)).toEqual([6000]);
  });

  it("never proposes Reserve → Operating: a refund after the move waits for the next collections", () => {
    const refunded = { allocations: [alloc("res", 100), alloc("res", -100, { kind: "refund" })], transfers: [transfer("op", "res", 100)] };
    expect(run(refunded)).toEqual([]);
    expect(run({ ...refunded, allocations: [...refunded.allocations, alloc("res", 160)] }).map((i) => [i.fromFundId, i.toFundId, i.moveCents])).toEqual([["op", "res", 6000]]);
    // A closed fund that holds Operating's money for any other reason is left alone too.
    const closed = funds.map((f) => (f.id === "roof" ? { ...f, status: "closed" } : f));
    expect(run({ funds: closed, allocations: [], transfers: [transfer("op", "roof", 50)] })).toEqual([]);
  });

  it("§4.6: a closed fund's returned payment goes back to Operating, never more than was returned", () => {
    const closed = funds.map((f) => (f.id === "roof" ? { ...f, status: "closed" } : f));
    const [item, ...rest] = run({
      funds: closed,
      allocations: [alloc("roof", 230), alloc("roof", -230, { kind: "refund", date: "2026-12-08", member: { first_name: "Bob" } })],
      transfers: [transfer("op", "roof", 230)],
    });
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ fundId: "roof", fromFundId: "roof", toFundId: "op", reason: "returned_payment", moveCents: 23000 });
    expect(item!.payments).toEqual([expect.objectContaining({ name: "Bob", cents: 23000, date: "2026-12-08" })]);
  });

  it("any open bank move asks nothing more, whoever recorded it; an open fund move does not count", () => {
    const allocations = [alloc("res", 100)];
    const open = (extra: Partial<SweepTransfer>) => run({ allocations, transfers: [transfer("op", "res", 100, { status: "proposed", ...extra })] })[0]!;
    expect(open({ date: "2026-12-09", from_account: "chk", to_account: "sav" })).toMatchObject({ moveCents: 0, waiting: { amountCents: 10000, movedOn: "2026-12-09", stage: "bank" } });
    expect(open({ date: "2026-12-09", from_account: "chk", to_account: null }).waiting!.stage).toBe("approval");
    expect(open({ date: null, date_created: "2026-12-09T10:00:00Z", source: "bank_pair" }).waiting!.stage).toBe("approval");
    expect(open({ date: null })).toMatchObject({ moveCents: 0, waiting: { movedOn: null, stage: "approval" } });
    expect(open({ kind: "fund_move", date: "2026-12-09" })).toMatchObject({ moveCents: 10000, waiting: null });
  });

  it("a routed community gets planRoutes' returned-payment items only, settled by the done transfer", () => {
    const routed = {
      operatingFundId: "op",
      funds: [
        { id: "op", kind: "operating", status: "active", payoutAccountId: "A" },
        { id: "roof", kind: "special_assessment", status: "closed", payoutAccountId: "B" },
      ],
      accounts: [{ id: "A", isDefault: true, status: "active" }, { id: "B", isDefault: false, status: "active" }],
      payments: [],
      allocations: [{ paymentId: "p", fundId: "roof", kind: "refund", cents: -23000, date: "2026-12-05" }],
      availableCents: Infinity,
      today: "2026-12-10",
    };
    const items = run({ routed, allocations: [alloc("res", 999), alloc("roof", -230, { kind: "refund" })] });
    expect(items.map((i) => [i.fromFundId, i.toFundId, i.reason, i.moveCents])).toEqual([["roof", "op", "returned_payment", 23000]]);
    expect(run({ routed, transfers: [transfer("roof", "op", 230)] })).toEqual([]);
  });
});

describe("openTransferForPair: which recorded move the bank's rows are", () => {
  const pair = { outAccountId: "chk", inAccountId: "sav", fromFundId: "op", toFundId: "res", amountCents: 10000, outDate: "2026-12-10", inDate: "2026-12-11" };
  const move = (extra: Partial<SweepTransfer> = {}) =>
    transfer("op", "res", 100, { status: "proposed", date: "2026-12-09", from_account: "chk", to_account: "sav", ...extra });

  it("same accounts, amount and within five days of either row", () => {
    const t = move();
    expect(openTransferForPair([t], pair)).toBe(t);
    expect(openTransferForPair([move({ date: "2026-12-05" })], pair)).not.toBeNull();
    expect(openTransferForPair([move({ date: "2026-12-16" })], pair)).not.toBeNull();
    for (const no of [
      { date: "2026-12-04" }, { amount: 100.01 }, { to_account: "other" }, { from_account: null },
      { source: "bank_pair" }, { status: "rejected" }, { status: "void" }, { to_fund: "roof" },
    ]) {
      expect(openTransferForPair([move(no)], pair)).toBeNull();
    }
    expect(openTransferForPair([t], { ...pair, linkedTransferIds: [t.id] })).toBeNull();
  });

  it("one proposed by hand has no accounts: the same funds and amount are enough, from the day it was proposed", () => {
    const hand = (extra: Partial<SweepTransfer> = {}) => move({ kind: "fund_move", from_account: null, to_account: null, date: null, date_created: "2026-11-01T10:00:00Z", ...extra });
    const t = hand();
    expect(openTransferForPair([t], pair)).toBe(t);
    expect(openTransferForPair([hand({ date_created: "2026-12-12T10:00:00Z" })], pair)).toBeNull();
    expect(openTransferForPair([hand({ amount: 99 })], pair)).toBeNull();
    // Recorded done, its own day counts.
    expect(openTransferForPair([hand({ status: "done", date: "2026-12-10" })], pair)).not.toBeNull();
    expect(openTransferForPair([hand({ status: "done", date: "2026-12-01" })], pair)).toBeNull();
    // One that names the accounts is the better match.
    const named = move();
    expect(openTransferForPair([t, named], pair)).toBe(named);
  });

  it("an open one before one already recorded done by hand, then the nearest day", () => {
    const done = move({ status: "done", date: "2026-12-10" });
    const far = move({ date: "2026-12-06" });
    const near = move({ date: "2026-12-10" });
    expect(openTransferForPair([done, far, near], pair)).toBe(near);
    expect(openTransferForPair([done], pair)).toBe(done);
  });
});

describe("likelyPairKind: what an unrecorded pair probably was (K-1)", () => {
  const input = (over: Partial<SweepInput> = {}): SweepInput => ({ loans: [], operatingFundId: "op", funds, accounts, allocations: [alloc("res", 640)], transfers: [], deposits: true, ...over });
  const pair = (amountCents: number, fromFundId = "op", toFundId = "res") => ({ fromFundId, toFundId, amountCents });

  it("Reserve's own money while Operating holds that much for it, else new money", () => {
    expect(likelyPairKind(input(), pair(64000))).toBe("bank_move");
    expect(likelyPairKind(input(), pair(20000))).toBe("bank_move");
    expect(likelyPairKind(input(), pair(64001))).toBe("fund_move");
    expect(likelyPairKind(input(), pair(64000, "res", "op"))).toBe("fund_move");
    expect(likelyPairKind(input({ transfers: [transfer("op", "res", 640)] }), pair(64000))).toBe("fund_move");
  });

  it("a pair already confirmed and waiting for the board is settling it", () => {
    const waiting = transfer("op", "res", 640, { status: "proposed", source: "bank_pair", date: null });
    expect(likelyPairKind(input({ transfers: [waiting], linkedTransferIds: [waiting.id] }), pair(64000))).toBe("fund_move");
  });
});
