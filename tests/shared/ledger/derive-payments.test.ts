import { describe, expect, it } from "vitest";
import { planPosting, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { deriveAll } from "#core/shared/ledger/books/derive-more";
import type { PaymentRows } from "#core/shared/ledger/books/derive-payments";
import type { DraftEntry } from "#core/shared/ledger/books/draft";
import { expectBalanced, expectTable } from "./helpers";

/** Spec example community: OP, RS; OPB (OP, receives payments), RSB (RS). Charges: OP 340 and RS 60, both due. */
const input = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-06-30",
  mode: "test",
  bankAccounts: [
    { id: "OPB", fund: "OP", receives_payments: true },
    { id: "RSB", fund: "RS" },
  ],
  charges: [
    { id: "cOP", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-05-01", request_type: "monthly_dues" },
    { id: "cRS", status: "open", member: "m1", unit: "u1", fund: "RS", amount: 60, due_date: "2026-05-01", request_type: "monthly_dues" },
  ],
  transactions: [],
  allocations: [],
  expenses: [],
  transfers: [],
  deposits: [],
  ...over,
});
const pay = (id: string, kind: "payment" | "credit", amount: number, fund: string, charge: string | null, date: string, tx: string) => ({
  id, kind, amount, date, transaction: tx, payment_request: charge, fund, member: "m1",
});
const refundRow = (id: string, amount: number, fund: string, charge: string | null, date: string, tx: string, ref: string) => ({
  ...pay(id, "payment", -amount, fund, charge, date, tx), kind: "refund", refund_ref: ref,
});

const store = (entries: DraftEntry[]): StoredEntry[] => entries.map((e, i) => ({ id: `s${i}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
const net = (entries: DraftEntry[]): Record<string, number> => {
  const m: Record<string, number> = {};
  for (const e of entries) for (const l of e.lines) m[`${l.fund} ${l.account}`] = (m[`${l.fund} ${l.account}`] ?? 0) + l.amount_cents;
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== 0).map(([k, v]) => [k, v / 100]));
};
const derive = (i: DeriveInput, rows: PaymentRows = {}) => deriveAll(i, { payments: rows });
const entry = (r: ReturnType<typeof derive>, key: string) => r.entries.find((e) => e.source_key === key)!;
/** What posting the change writes (reversals and re-posts), summed; stored is what the earlier state posted. */
function changeNet(before: ReturnType<typeof derive>, after: ReturnType<typeof derive>) {
  const plan = planPosting(after.entries, store(before.entries), { today: "2026-06-30", reverseMissing: true });
  plan.write.forEach((e) => expectBalanced(e));
  return net(plan.write);
}

// A $400 Zelle payment (340 OP + 60 RS) into OPB; an online one with fees; a check in a deposit.
const zelle = (extra = {}) => ({ id: "tz", status: "succeeded", method: "zelle", received_on: "2026-06-10", ...extra });
const zelleAllocs = [pay("az1", "payment", 340, "OP", "cOP", "2026-06-10", "tz"), pay("az2", "payment", 60, "RS", "cRS", "2026-06-10", "tz")];
const online = (extra = {}) => ({ id: "to", status: "succeeded", method: "online", received_on: "2026-06-05", convenience_fee: 3, stripe_fee: 2.3, ...extra });
const onlineAllocs = [pay("ao1", "payment", 340, "OP", "cOP", "2026-06-05", "to"), pay("ao2", "payment", 60, "RS", "cRS", "2026-06-05", "to")];

describe("L9 credit applied", () => {
  it("posts the spec example: $100 held pays the RS charge and part of the OP one", () => {
    const i = input({
      transactions: [{ id: "tc", status: "succeeded", method: "check", received_on: "2026-05-20" }],
      allocations: [
        pay("c1", "credit", 100, "OP", null, "2026-05-20", "tc"),
        { ...pay("u1", "credit_applied", 40, "OP", "cOP", "2026-06-02", "tc"), application_key: "credit_applied:tc:10000" },
        pay("u2", "credit_applied", 60, "RS", "cRS", "2026-06-02", "tc"),
        pay("u3", "credit_applied", -100, "OP", null, "2026-06-02", "tc"),
      ].map((a, n) => ({ ...a, kind: n === 0 ? "credit" : "credit_applied" })),
    });
    const r = derive(i);
    expect(r.gaps).toEqual([]);
    const l9 = entry(r, "L9:payment_allocations:u1");
    expectTable(l9, [
      ["OP", "2100", 100],
      ["OP", "1100", -40],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1100", -60],
    ]);
    expectBalanced(l9);
  });

  it("an application that does not net to zero is a listed gap, not posted", () => {
    const i = input({
      transactions: [{ id: "tc", status: "succeeded", method: "check", received_on: "2026-05-20" }],
      allocations: [pay("c1", "credit", 100, "OP", null, "2026-05-20", "tc"), { ...pay("u1", "credit_applied", 40, "OP", "cOP", "2026-06-02", "tc"), application_key: "k" }],
    });
    const r = derive(i);
    expect(r.gaps.map((g) => g.rule)).toEqual(["L9"]);
    expect(r.entries.some((e) => e.rule === "L9")).toBe(false);
  });
});

describe("L11 refunds", () => {
  it("online payment refunded whole with the owner's fee (spec example)", () => {
    const i = input({
      transactions: [online()],
      allocations: [...onlineAllocs, refundRow("r1", 340, "OP", "cOP", "2026-06-12", "to", "re_1"), refundRow("r2", 60, "RS", "cRS", "2026-06-12", "to", "re_1")],
    });
    const r = derive(i, { transactions: [{ id: "to", fee_refunded: 3 }] });
    expect(r.gaps).toEqual([]);
    expectTable(entry(r, "L11:payment_allocations:r1"), [
      ["OP", "1100", 340],
      ["OP", "4150", 3],
      ["OP", "1060", -343],
      ["RS", "1100", 60],
      ["RS", "1060", -60],
    ]);
  });

  it("a deposited check refunded is paid from the deposit's bank; credit refunded is Dr 2100", () => {
    const i = input({
      transactions: [{ id: "tk", status: "succeeded", method: "check", received_on: "2026-06-01", deposit: "d1" }],
      deposits: [{ id: "d1", status: "closed", closed_at: "2026-06-02", bank_account: "OPB" }],
      allocations: [
        pay("k1", "payment", 100, "OP", "cOP", "2026-06-01", "tk"),
        pay("k2", "credit", 25, "OP", null, "2026-06-01", "tk"),
        refundRow("kr1", 25, "OP", null, "2026-06-15", "tk", "re_k"),
        refundRow("kr2", 40, "OP", "cOP", "2026-06-15", "tk", "re_k"),
      ],
    });
    const r = derive(i);
    expect(r.gaps).toEqual([]);
    expectTable(entry(r, "L11:payment_allocations:kr1"), [
      ["OP", "2100", 25],
      ["OP", "1100", 40],
      ["OP", "1000", -65],
    ]);
  });

  it("an undeposited check refund is a listed gap; fail: and dispute: rows are not refunds", () => {
    const i = input({
      transactions: [{ id: "tk", status: "succeeded", method: "check", received_on: "2026-06-01" }, zelle({ status: "failed" })],
      allocations: [pay("k1", "payment", 100, "OP", "cOP", "2026-06-01", "tk"), refundRow("kr", 40, "OP", "cOP", "2026-06-15", "tk", "re_k"), ...zelleAllocs, refundRow("kf", 340, "OP", "cOP", "2026-06-11", "tz", "fail:pi_1")],
    });
    const r = derive(i);
    expect(r.gaps.map((g) => g.rule)).toEqual(["L11"]);
    expect(r.entries.filter((e) => e.rule === "L11")).toEqual([]);
  });

  it("a partial refund, then the rest with the fee: the fee rides on the last one", () => {
    const i = input({
      transactions: [online()],
      allocations: [...onlineAllocs, refundRow("r1", 100, "OP", "cOP", "2026-06-12", "to", "re_1"), refundRow("r2", 240, "OP", "cOP", "2026-06-20", "to", "re_2"), refundRow("r3", 60, "RS", "cRS", "2026-06-20", "to", "re_2")],
    });
    const r = derive(i, { transactions: [{ id: "to", fee_refunded: 3 }] });
    expect(net(r.entries.filter((e) => e.rule === "L11"))).toEqual({ "OP 1100": 340, "OP 4150": 3, "OP 1060": -343, "RS 1100": 60, "RS 1060": -60 });
    expect(entry(r, "L11:payment_allocations:r1").lines.some((l) => l.account === "4150")).toBe(false);
  });

  it("a refund that is later failed disappears: the plan nets it back out", () => {
    const rows = { transactions: [{ id: "to", fee_refunded: 3 }] };
    const tx = [online()];
    const refunded = derive(input({ transactions: tx, allocations: [...onlineAllocs, refundRow("r1", 340, "OP", "cOP", "2026-06-12", "to", "re_1")] }), rows);
    const failed = derive(input({ transactions: tx, allocations: onlineAllocs }), { transactions: [] });
    expect(changeNet(refunded, failed)).toEqual({ "OP 1100": -340, "OP 1060": 343, "OP 4150": -3 });
  });
});

describe("L13 disputes", () => {
  const taken = [refundRow("d1", 340, "OP", "cOP", "2026-06-25", "to", "dispute:dp_1"), refundRow("d2", 60, "RS", "cRS", "2026-06-25", "to", "dispute:dp_1")];
  const tx = online({ convenience_fee: 0, stripe_fee: 0 });
  const info = { disputes: [{ transaction: "to", opened_on: "2026-06-15", closed_on: "2026-06-25", fee_cents: 1500 }] };

  it("opened: the spec example", () => {
    const r = derive(input({ transactions: [tx], allocations: onlineAllocs }), { transactions: [{ id: "to", disputed: "open" }], ...info });
    expect(r.gaps).toEqual([]);
    expectTable(entry(r, "L13:payment_transactions:to:opened"), [
      ["OP", "1150", 340],
      ["OP", "5080", 15],
      ["OP", "1060", -355],
      ["RS", "1150", 60],
      ["RS", "1060", -60],
    ]);
  });

  it("lost: opened, then the charges open again (not also posted as a refund)", () => {
    const r = derive(input({ transactions: [tx], allocations: [...onlineAllocs, ...taken] }), { transactions: [{ id: "to", disputed: "lost" }], ...info });
    expect(r.gaps).toEqual([]);
    expect(r.entries.some((e) => e.rule === "L11")).toBe(false);
    expectTable(entry(r, "L13:payment_transactions:to:lost"), [
      ["OP", "1100", 340],
      ["OP", "1150", -340],
      ["RS", "1100", 60],
      ["RS", "1150", -60],
    ]);
    expect(net(r.entries.filter((e) => e.rule === "L13"))).toEqual({ "OP 1100": 340, "OP 5080": 15, "OP 1060": -355, "RS 1100": 60, "RS 1060": -60 });
  });

  it("won: a later stage adds only its own entry (open → won)", () => {
    const open = derive(input({ transactions: [tx], allocations: onlineAllocs }), { transactions: [{ id: "to", disputed: "open" }], ...info });
    const won = derive(input({ transactions: [tx], allocations: onlineAllocs }), { transactions: [{ id: "to", disputed: "won" }], ...info });
    expect(changeNet(open, won)).toEqual({ "OP 1060": 340, "OP 1150": -340, "RS 1060": 60, "RS 1150": -60 });
  });

  it("a dispute with no stored fee posts the fee as 0 and says so; a lost one with no rows is a gap", () => {
    const r = derive(input({ transactions: [tx], allocations: onlineAllocs }), { transactions: [{ id: "to", disputed: "lost", date_updated: "2026-06-25T10:00:00Z" }] });
    expect(r.skipped["dispute fee is not stored; posted as 0 (L13)"]).toBe(1);
    expect(r.gaps.map((g) => g.rule)).toEqual(["L13"]);
  });

  it("a payment returned by the bank (status failed) is not a dispute", () => {
    const r = derive(input({ transactions: [{ ...tx, status: "failed" }], allocations: onlineAllocs }), { transactions: [{ id: "to", disputed: "lost" }] });
    expect(r.entries.filter((e) => e.rule === "L13")).toEqual([]);
  });
});

describe("L10 payouts, L31", () => {
  const rows = (status = "paid"): PaymentRows => ({
    transactions: [{ id: "to", payout: "p1" }],
    payouts: [{ id: "p1", status, arrival_date: "2026-06-08", bank_account: "OPB", amount: 400.7, livemode: false }],
  });
  const i = () => input({ transactions: [online()], allocations: onlineAllocs });

  it("one payout of the L4 payment, all to OPB (spec example)", () => {
    const r = derive(i(), rows());
    expect(r.gaps).toEqual([]);
    expectTable(entry(r, "L10:stripe_payouts:p1"), [
      ["OP", "1000", 400.7],
      ["OP", "1060", -340.7],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1060", -60],
    ]);
  });

  it("a routed payout posts its own lines to its own bank", () => {
    const r = derive(i(), { payouts: [{ id: "p2", status: "paid", arrival_date: "2026-06-08", bank_account: "RSB", amount: 60, route_lines: JSON.stringify([{ fund: "RS", cents: 6000 }]) }] });
    expectTable(entry(r, "L10:stripe_payouts:p2"), [
      ["RS", "1000", 60],
      ["RS", "1060", -60],
    ]);
  });

  it("failed or canceled after posting: the entry disappears and the plan posts its reversal (L31)", () => {
    const paid = derive(i(), rows());
    const failed = derive(i(), rows("failed"));
    expect(failed.entries.some((e) => e.rule === "L10")).toBe(false);
    expect(changeNet(paid, failed)).toEqual({ "OP 1060": 340.7, "OP 2200": 60, "OP 1000": -400.7, "RS 1060": 60, "RS 1200": -60 });
    expect(derive(i(), rows("pending")).entries.some((e) => e.rule === "L10")).toBe(false);
  });

  it("a payout whose shares do not add up (items we cannot place) is a listed gap", () => {
    const r = derive(i(), { ...rows(), payouts: [{ ...rows().payouts![0]!, amount: 350 }] });
    expect(r.gaps.map((g) => g.rule)).toEqual(["L10"]);
  });
});

describe("L10 payouts with refunds inside (S10)", () => {
  // t1 ($400) is paid out in p1, then $100 of it is refunded; t2 ($340) comes in p2, less the refund.
  const t = (id: string, on: string) => online({ id, received_on: on, convenience_fee: 0, stripe_fee: 0 });
  const allocs = (ref: string) => [
    pay("a1", "payment", 340, "OP", "cOP", "2026-06-05", "t1"),
    pay("a2", "payment", 60, "RS", "cRS", "2026-06-05", "t1"),
    pay("a3", "payment", 340, "OP", "cOP", "2026-06-10", "t2"),
    refundRow("r1", 40, "OP", "cOP", "2026-06-10", "t1", ref),
    refundRow("r2", 60, "RS", "cRS", "2026-06-10", "t1", ref),
  ];
  const run = (ref: string, p2: Record<string, unknown> = {}) =>
    derive(input({ transactions: [t("t1", "2026-06-05"), t("t2", "2026-06-10")], allocations: allocs(ref) }), {
      transactions: [
        { id: "t1", payout: "p1", stripe_charge_id: "ch_1" },
        { id: "t2", payout: "p2", stripe_charge_id: "ch_2" },
      ],
      payouts: [
        { id: "p1", status: "paid", arrival_date: "2026-06-08", bank_account: "OPB", amount: 400, livemode: false, items: [], items_read_at: "2026-06-08T10:00:00Z" },
        { id: "p2", status: "paid", arrival_date: "2026-06-12", bank_account: "OPB", amount: 240, livemode: false, items_read_at: "2026-06-12T10:00:00Z", items: [{ type: "refund", cents: -10000, ref: "re_1", charge: "ch_1" }], ...p2 },
      ],
    });

  it("a refund taken from a later payout than its payment's posts in that payout, and 1060 clears", () => {
    for (const ref of ["refund:re_1", "ch_1:10000"]) {
      const r = run(ref);
      expect(r.gaps).toEqual([]);
      expectTable(entry(r, "L10:stripe_payouts:p1"), [["OP", "1000", 400], ["OP", "1060", -340], ["OP", "2200", -60], ["RS", "1200", 60], ["RS", "1060", -60]]);
      expectTable(entry(r, "L10:stripe_payouts:p2"), [["OP", "1000", 240], ["OP", "1060", -300], ["OP", "2200", 60], ["RS", "1200", -60], ["RS", "1060", 60]]);
      expect(Object.keys(net(r.entries)).filter((k) => k.endsWith("1060"))).toEqual([]);
      r.entries.forEach((e) => expectBalanced(e));
    }
  });

  it("before the items are read, a refund of the payout's own payment is counted up to its arrival day", () => {
    const i = input({ transactions: [online()], allocations: [...onlineAllocs, refundRow("r1", 40, "OP", "cOP", "2026-06-07", "to", "refund:re_1")] });
    const r = derive(i, { transactions: [{ id: "to", payout: "p1" }], payouts: [{ id: "p1", status: "paid", arrival_date: "2026-06-08", bank_account: "OPB", amount: 360.7, livemode: false }] });
    expect(r.gaps).toEqual([]);
    expect(entry(r, "L10:stripe_payouts:p1").lines.find((l) => l.account === "1060" && l.fund === "OP")!.amount_cents).toBe(-30070);
  });

  it("a refund item no booked refund answers leaves the payout a listed gap", () => {
    const r = run("refund:re_other", { items: [{ type: "refund", cents: -10000, ref: "re_1", charge: "ch_9" }] });
    expect(r.gaps.map((g) => g.source)).toEqual(["stripe_payouts/p2"]);
  });
});

describe("L23 unidentified money", () => {
  const bankRows = [{ id: "br1", account: "OPB", date: "2026-06-03" }];
  const tx = (extra = {}) => ({ id: "tu", status: "succeeded", method: "other", received_on: "2026-06-03", unidentified: true, ...extra });
  const ex = (extra = {}) => ({ id: "tu", amount: 250, dedupe_key: "bank_row:br1", ...extra });

  it("arrives: Dr 1000, Cr 2110", () => {
    const r = derive(input({ transactions: [tx()] }), { transactions: [ex()], bankRows });
    expectTable(entry(r, "L23:payment_transactions:tu"), [
      ["OP", "1000", 250],
      ["OP", "2110", -250],
    ]);
    expect(r.entries.some((e) => e.rule === "L7")).toBe(false);
  });

  it("named a week later: its payment posts from 2110 instead of the bank, and replaces the L7", () => {
    const named = input({
      transactions: [tx({ unidentified: false })],
      charges: [{ id: "c250", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 250, due_date: "2026-05-01", request_type: "monthly_dues" }],
      allocations: [pay("n1", "payment", 250, "OP", "c250", "2026-06-10", "tu")],
    });
    const r = derive(named, { transactions: [ex({ assigned_at: "2026-06-10T14:00:00Z" })], bankRows });
    expect(r.gaps).toEqual([]);
    expect(r.entries.some((e) => e.rule === "L7")).toBe(false);
    expectTable(entry(r, "L23:payment_transactions:tu:named"), [
      ["OP", "2110", 250],
      ["OP", "1100", -250],
    ]);
    // Before and after naming, the bank holds the $250 once.
    // The L7 is gone and the bank was debited once: Dr 1000 (arrival), then 2110 cleared by the naming.
    expect(net(r.entries.filter((e) => e.rule === "L23"))).toEqual({ "OP 1000": 250, "OP 1100": -250 });
  });

  // $250 arrived May 20 and is named June 10; the charge fell due June 1 (named after) or falls due June 15 (named before).
  const lateNamed = (due: string, over: Partial<DeriveInput> = {}, txOver = {}) =>
    derive(
      input({
        transactions: [tx({ unidentified: false, received_on: "2026-05-20", ...txOver })],
        charges: [{ id: "c250", status: "paid", member: "m1", unit: "u1", fund: "OP", amount: 250, due_date: due, request_type: "monthly_dues" }],
        allocations: [pay("n1", "payment", 250, "OP", "c250", "2026-05-20", "tu")],
        ...over,
      }),
      { transactions: [ex({ assigned_at: "2026-06-10T14:00:00Z" })], bankRows: [{ id: "br1", account: "OPB", date: "2026-05-20" }] },
    );

  it("named after the charge's due day, the charge is paid once (S10: G9 no longer counts it as paid ahead too)", () => {
    const r = lateNamed("2026-06-01");
    expect(r.gaps).toEqual([]);
    expect(entry(r, "L1:payment_requests:c250").lines.map((l) => l.account)).toEqual(["1100", "4000"]);
    expect(net(r.entries)).toEqual({ "OP 1000": 250, "OP 4000": -250 });
  });

  it("named before the due day, it is held as paid ahead until then", () => {
    const r = lateNamed("2026-06-15");
    expect(entry(r, "L23:payment_transactions:tu:named").lines.map((l) => l.account).sort()).toEqual(["2100", "2110"]);
    expect(net(r.entries)).toEqual({ "OP 1000": 250, "OP 4000": -250 });
  });

  it("a named check that also sits in the bank row's deposit reaches the bank once", () => {
    const r = lateNamed("2026-06-01", { deposits: [{ id: "d1", status: "closed", closed_at: "2026-05-20", bank_account: "OPB" }] }, { method: "check", deposit: "d1" });
    expect(net(r.entries)).toEqual({ "OP 1000": 250, "OP 4000": -250 });
  });

  it("returned to the sender: Dr 2110, Cr 1000", () => {
    const r = derive(input({ transactions: [tx({ status: "refunded" })] }), { transactions: [ex({ date_updated: "2026-06-12T10:00:00Z" })], bankRows });
    expectTable(entry(r, "L23:payment_transactions:tu:returned"), [
      ["OP", "2110", 250],
      ["OP", "1000", -250],
    ]);
    expect(net(r.entries.filter((e) => e.rule === "L23"))).toEqual({});
  });

  it("with no bank row it is counted as left, not guessed", () => {
    const r = derive(input({ transactions: [tx()] }), { transactions: [ex({ dedupe_key: null })], bankRows });
    expect(r.skipped["unidentified money with no bank row (L23)"]).toBe(1);
  });
});

describe("net effects that come from the current state (G10, L12, L36, L32)", () => {
  it("G10: Stripe's fee learned late is Dr 5080, Cr 1060 for the difference", () => {
    const early = derive(input({ transactions: [online({ stripe_fee: 0 })], allocations: onlineAllocs }));
    const late = derive(input({ transactions: [online({ stripe_fee: 0.8 })], allocations: onlineAllocs }));
    expect(changeNet(early, late)).toEqual({ "OP 5080": 0.8, "OP 1060": -0.8 });
  });

  it("L12: a check that bounces after deposit takes back the L5 and the L6 share (spec example)", () => {
    const base = (status: string) =>
      input({
        transactions: [{ id: "tk", status, method: "check", received_on: "2026-06-08", deposit: "d1" }],
        deposits: [{ id: "d1", status: "closed", closed_at: "2026-06-09", bank_account: "OPB" }],
        allocations: [pay("k1", "payment", 340, "OP", "cOP", "2026-06-08", "tk"), pay("k2", "payment", 60, "RS", "cRS", "2026-06-08", "tk")],
      });
    const good = derive(base("succeeded"));
    const bounced = derive(base("failed"));
    expect(bounced.entries.some((e) => e.rule === "L5" || e.rule === "L6")).toBe(false);
    expect(changeNet(good, bounced)).toEqual({ "OP 1100": 340, "OP 2200": 60, "OP 1000": -400, "RS 1100": 60, "RS 1200": -60 });
  });

  it("L36: a payment edited to another amount nets to the difference", () => {
    const at = (amount: number) =>
      derive(input({ transactions: [zelle()], allocations: [pay("az1", "payment", amount, "OP", "cOP", "2026-06-10", "tz")] }));
    expect(changeNet(at(340), at(300))).toEqual({ "OP 1100": 40, "OP 1000": -40 });
  });

  it("L36: a payment reversed by hand (status refunded with no allocations left counted) nets to its reversal", () => {
    const paid = derive(input({ transactions: [zelle()], allocations: zelleAllocs }));
    const gone = derive(input({ transactions: [zelle({ status: "failed" })], allocations: zelleAllocs }));
    expect(changeNet(paid, gone)).toEqual({ "OP 1100": 340, "OP 2200": 60, "OP 1000": -400, "RS 1100": 60, "RS 1200": -60 });
  });

  it("L32: $60 posted to an OP charge belonged on an RS charge; the correction moves receivable only (spec example)", () => {
    const before = derive(input({ transactions: [zelle()], allocations: [pay("az1", "payment", 340, "OP", "cOP", "2026-06-10", "tz"), pay("az2", "payment", 60, "OP", "cOP", "2026-06-10", "tz")] }));
    const after = derive(
      input({
        transactions: [zelle()],
        allocations: [
          pay("az1", "payment", 340, "OP", "cOP", "2026-06-10", "tz"),
          pay("az2", "payment", 60, "OP", "cOP", "2026-06-10", "tz"),
          pay("az3", "payment", -60, "OP", "cOP", "2026-06-12", "tz"),
          pay("az4", "payment", 60, "RS", "cRS", "2026-06-12", "tz"),
        ],
      }),
    );
    expect(changeNet(before, after)).toEqual({ "OP 1100": 60, "OP 2200": -60, "RS 1200": 60, "RS 1100": -60 });
  });
});
