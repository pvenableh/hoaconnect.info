/**
 * One test per row of the posting table (docs/spec-fund-ledger.md §4, L1–L37),
 * each reproducing that row's worked example, and every entry balanced per fund.
 */
import { describe, expect, it } from "vitest";
import {
  postChargeDue,
  postG10LateStripeFee,
  postL1ChargeDue,
  postL2AssessmentDue,
  postL3FeeDue,
  postL4OnlinePayment,
  postL5OfflinePayment,
  postL6Deposit,
  postL7BankPayment,
  postL8PaidAhead,
  postL9CreditApplied,
  postL10Payout,
  postL11Refund,
  postL12Returned,
  postL13DisputeLost,
  postL13DisputeOpened,
  postL13DisputeWon,
  postL14CreditMemo,
  postL15Waive,
  postL16Cancel,
  postL17Correct,
  postL18ExpensePaid,
  postL19Edit,
  postL19VendorRefund,
  postL19Void,
  postL20FundMove,
  postL20Void,
  postL21BankMove,
  postL22Loan,
  postL23Named,
  postL23Returned,
  postL23Unidentified,
  postL24Interest,
  postL25OtherIncome,
  postL26BankSpending,
  postL27PaymentPlan,
  postL28Opening,
  postL29OpeningCorrection,
  postL30CloseOutCash,
  postL31Undo,
  postL32Correction,
  postL33Adjusting,
  postL34Closing,
  postL35InterestTakenBack,
  postL36Edit,
  postL36Reverse,
  postL37UnpaidBills,
  postNextYearReversal,
  type ChargeRow,
  type OwnerAllocation,
  type ReceivedPayment,
} from "#core/shared/ledger/rules";
import { c, ctx, expectBalanced, expectTable, OPB, RSB } from "./helpers";

const dues = (over: Partial<ChargeRow> = {}): ChargeRow => ({
  id: "ch-op",
  fund: "OP",
  member: "m1",
  unit: "u1",
  request_type: "monthly_dues",
  amount_cents: c(340),
  due_date: "2026-05-01",
  status: "unpaid",
  origin: "app",
  source: null,
  ...over,
});
const chOP = dues();
const chRS = dues({ id: "ch-rs", fund: "RS", amount_cents: c(60) });

/** The $400 paid on the L1 charges. */
const onL1: OwnerAllocation[] = [
  { kind: "payment", fund: "OP", amount_cents: c(340), member: "m1", charge: "ch-op", unit: "u1" },
  { kind: "payment", fund: "RS", amount_cents: c(60), member: "m1", charge: "ch-rs", unit: "u1" },
];
const tx = (over: Partial<ReceivedPayment>): ReceivedPayment => ({ id: "tx1", method: "zelle", received_on: "2026-05-03", ...over });

const zelle = () => postL7BankPayment(tx({}), onL1, ctx, { landedBank: OPB });
const check = () => postL5OfflinePayment(tx({ method: "check" }), onL1, ctx);
const online = () => postL4OnlinePayment(tx({ method: "online", convenience_fee_cents: 300, stripe_fee_cents: 80, platform_fee_cents: 150 }), onL1, ctx);

describe("posting table", () => {
  it("L1 — May dues billed as two charges, $340 OP and $60 RS", () => {
    const op = postL1ChargeDue(chOP, ctx)!;
    const rs = postL1ChargeDue(chRS, ctx)!;
    expectBalanced(op, rs);
    expectTable([op, rs], [
      ["OP", "1100", 340],
      ["OP", "4000", -340],
      ["RS", "1100", 60],
      ["RS", "4000", -60],
    ]);
    expect(op).toMatchObject({ rule: "L1", kind: "event", entry_date: "2026-05-01", period: "2026-05", source_key: "L1:payment_requests:ch-op" });
    expect(op.lines[0]).toMatchObject({ charge: "ch-op", member: "m1", unit: "u1" });
  });

  it("L1 — draft, canceled, QuickBooks, opening, plan and balance-forward charges post nothing (§5)", () => {
    expect(postChargeDue(dues({ status: "draft" }), ctx)).toBeNull();
    expect(postChargeDue(dues({ status: "canceled" }), ctx)).toBeNull();
    expect(postChargeDue(dues({ origin: "quickbooks" }), ctx)).toBeNull();
    expect(postChargeDue(dues({ source: "opening" }), ctx)).toBeNull();
    expect(postChargeDue(dues({ source: "plan" }), ctx)).toBeNull();
    expect(postChargeDue(dues({ request_type: "balance_forward" }), ctx)).toBeNull();
  });

  it("L2 — a $1,000 special assessment in SA", () => {
    const e = postL2AssessmentDue(dues({ id: "ch-sa", fund: "SA", request_type: "assessment", amount_cents: c(1000) }), ctx)!;
    expectBalanced(e);
    expectTable(e, [
      ["SA", "1100", 1000],
      ["SA", "4010", -1000],
    ]);
    expect(e.rule).toBe("L2");
  });

  it("L3 — a $25 late fee, and each fee type's income account", () => {
    const e = postL3FeeDue(dues({ id: "ch-fee", fund: null, request_type: "late_fee", amount_cents: c(25) }), ctx)!;
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1100", 25],
      ["OP", "4100", -25],
    ]);
    const income = (t: ChargeRow["request_type"]) => postL3FeeDue(dues({ request_type: t }), ctx)!.lines[1]!.account;
    expect([income("interest"), income("fine"), income("collection_cost"), income("other")]).toEqual(["4110", "4120", "4130", "4300"]);
    expect(() => postL3FeeDue(dues(), ctx)).toThrow();
  });

  it("L4 — $400 by bank debit, owner pays $3, Stripe keeps $0.80, platform $1.50", () => {
    const e = online();
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1060", 340.7],
      ["OP", "5080", 2.3],
      ["OP", "1100", -340],
      ["OP", "4150", -3],
      ["RS", "1060", 60],
      ["RS", "1100", -60],
    ]);
    const net = e.lines.filter((l) => l.account === "1060").reduce((s, l) => s + l.amount_cents, 0);
    expect(net).toBe(c(400.7));
  });

  it("L4 — community absorbs the fee: no 4150 line, OP 1060 is 337.70", () => {
    const e = postL4OnlinePayment(tx({ method: "online", stripe_fee_cents: 80, platform_fee_cents: 150 }), onL1, ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1060", 337.7],
      ["OP", "5080", 2.3],
      ["OP", "1100", -340],
      ["RS", "1060", 60],
      ["RS", "1100", -60],
    ]);
  });

  it("L5 — a $400 check on the L1 charges", () => {
    const e = check();
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1050", 340],
      ["OP", "1100", -340],
      ["RS", "1050", 60],
      ["RS", "1100", -60],
    ]);
    expect(e.rule).toBe("L5");
  });

  it("L6 — the L5 check deposited to OPB (G3 for RS)", () => {
    const e = postL6Deposit({ id: "dep1", closed_on: "2026-05-04", bank: OPB }, [
      { fund: "OP", amount_cents: c(340) },
      { fund: "RS", amount_cents: c(60) },
    ], ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1000", 400],
      ["OP", "1050", -340],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1050", -60],
    ]);
    expect(e.lines.find((l) => l.account === "2200")!.counter_fund).toBe("RS");
    expect(e.lines.find((l) => l.account === "1000")!.bank_account).toBe("OPB");
  });

  it("L7 — $400 by Zelle into OPB", () => {
    const e = zelle();
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1000", 400],
      ["OP", "1100", -340],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1100", -60],
    ]);
    expect(e.source_key).toBe("L7:payment_transactions:tx1");
  });

  it("L8 — $500 by Zelle on $400 of charges; $100 held", () => {
    const e = postL8PaidAhead(tx({}), [...onL1, { kind: "credit", fund: "OP", amount_cents: c(100), member: "m1" }], ctx, { landedBank: OPB });
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1000", 500],
      ["OP", "1100", -340],
      ["OP", "2100", -100],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1100", -60],
    ]);
    const held = e.lines.find((l) => l.account === "2100")!;
    expect(held).toMatchObject({ member: "m1" });
    expect(held.charge).toBeUndefined();
  });

  it("L9 — $100 held pays the $60 RS charge and $40 of the OP charge", () => {
    const e = postL9CreditApplied({ id: "app1", applied_on: "2026-06-01", member: "m1" }, [
      { charge: "ch-rs2", fund: "RS", amount_cents: c(60) },
      { charge: "ch-op2", fund: "OP", amount_cents: c(40) },
    ], ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "2100", 100],
      ["OP", "1100", -40],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1100", -60],
    ]);
  });

  it("L10 — one payout of the L4 payment, all to OPB; routed: two entries", () => {
    const e = postL10Payout({ id: "po1", arrival_date: "2026-05-06", bank: OPB }, [
      { fund: "OP", amount_cents: c(340.7) },
      { fund: "RS", amount_cents: c(60) },
    ], ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1000", 400.7],
      ["OP", "1060", -340.7],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1060", -60],
    ]);
    const a = postL10Payout({ id: "po-op", arrival_date: "2026-05-06", bank: OPB }, [{ fund: "OP", amount_cents: c(340.7) }], ctx);
    const b = postL10Payout({ id: "po-rs", arrival_date: "2026-05-06", bank: RSB }, [{ fund: "RS", amount_cents: c(60) }], ctx);
    expectBalanced(a, b);
    expectTable(a, [["OP", "1000", 340.7], ["OP", "1060", -340.7]]);
    expectTable(b, [["RS", "1000", 60], ["RS", "1060", -60]]);
  });

  it("L11 — the whole L4 payment refunded, owner's fee included; Stripe keeps its fee", () => {
    const e = postL11Refund(
      { id: "rf1", refunded_on: "2026-05-10" },
      { account: "1060" },
      [
        { refunded_kind: "payment", fund: "OP", amount_cents: c(340), member: "m1", charge: "ch-op" },
        { refunded_kind: "payment", fund: "RS", amount_cents: c(60), member: "m1", charge: "ch-rs" },
      ],
      { owner_fee_refunded_cents: 300 },
      ctx,
    );
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1100", 340],
      ["OP", "4150", 3],
      ["OP", "1060", -343],
      ["RS", "1100", 60],
      ["RS", "1060", -60],
    ]);
  });

  it("L11 — credit refunded from a bank, and a platform fee Stripe returns", () => {
    const fromBank = postL11Refund({ id: "rf2", refunded_on: "2026-05-10" }, { account: "1000", bank: OPB }, [
      { refunded_kind: "credit", fund: "OP", amount_cents: c(100), member: "m1" },
    ], {}, ctx);
    expectBalanced(fromBank);
    expectTable(fromBank, [["OP", "2100", 100], ["OP", "1000", -100]]);
    const platform = postL11Refund({ id: "rf3", refunded_on: "2026-05-10" }, { account: "1060" }, [], { platform_fee_returned_cents: 150 }, ctx);
    expectTable(platform, [["OP", "1060", 1.5], ["OP", "5080", -1.5]]);
  });

  it("L12 — the L5 check, deposited in L6, bounces; OPB is debited $400", () => {
    const e = postL12Returned(check(), "2026-05-12", 1, ctx, { bank: OPB });
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1100", 340],
      ["OP", "2200", 60],
      ["OP", "1000", -400],
      ["RS", "1100", 60],
      ["RS", "1200", -60],
    ]);
    expect(e).toMatchObject({ kind: "reversal", rule: "L12", reverses_key: "L5:payment_transactions:tx1", entry_date: "2026-05-12" });
  });

  it("L13 — a $400 card payment disputed with a $15 fee, then lost; and won", () => {
    const parts = [
      { fund: "OP", amount_cents: c(340) },
      { fund: "RS", amount_cents: c(60) },
    ];
    const opened = postL13DisputeOpened({ id: "tx9" }, "2026-05-20", parts, c(15), ctx);
    const lost = postL13DisputeLost({ id: "tx9" }, "2026-06-20", onL1, ctx);
    expectBalanced(opened, lost);
    expectTable(opened, [
      ["OP", "1150", 340],
      ["OP", "5080", 15],
      ["OP", "1060", -355],
      ["RS", "1150", 60],
      ["RS", "1060", -60],
    ]);
    expectTable(lost, [
      ["OP", "1100", 340],
      ["OP", "1150", -340],
      ["RS", "1100", 60],
      ["RS", "1150", -60],
    ]);
    const won = postL13DisputeWon({ id: "tx9" }, "2026-06-20", parts, c(15), ctx);
    expectBalanced(won);
    expectTable(won, [
      ["OP", "1060", 355],
      ["OP", "1150", -340],
      ["OP", "5080", -15],
      ["RS", "1060", 60],
      ["RS", "1150", -60],
    ]);
    expect(new Set([opened.source_key, lost.source_key, won.source_key]).size).toBe(3);
  });

  it("L14 — a $50 credit memo", () => {
    const e = postL14CreditMemo({ id: "cm1", decided_on: "2026-05-15", approval: "ap1" }, [
      { kind: "payment", fund: "OP", amount_cents: c(50), member: "m1", charge: "ch-op" },
    ], ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "4900", 50], ["OP", "1100", -50]]);
  });

  it("L15 — the L3 late fee waived; before it falls due it is dated with its L1", () => {
    const fee = dues({ id: "ch-fee", request_type: "late_fee", amount_cents: 0, waived_cents: c(25), due_date: "2026-05-16" });
    const e = postL15Waive({ id: "ap2", decided_on: "2026-05-20" }, fee, c(25), ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "4900", 25], ["OP", "1100", -25]]);
    expect(e.entry_date).toBe("2026-05-20");
    expect(postL15Waive({ id: "ap3", decided_on: "2026-05-01" }, fee, c(25), ctx).entry_date).toBe("2026-05-16");
    // L1 of a waived charge posts amount + waived.
    expectTable(postL3FeeDue(fee, ctx)!, [["OP", "1100", 25], ["OP", "4100", -25]]);
  });

  it("L16 — the L2 assessment canceled after it fell due; nothing before", () => {
    const l2 = postL2AssessmentDue(dues({ id: "ch-sa", fund: "SA", request_type: "assessment", amount_cents: c(1000) }), ctx)!;
    const e = postL16Cancel(l2, "2026-07-01")!;
    expectBalanced(e);
    expectTable(e, [["SA", "4010", 1000], ["SA", "1100", -1000]]);
    expect(e).toMatchObject({ kind: "reversal", rule: "L16", source_key: "rev:L2:payment_requests:ch-sa:1", entry_date: "2026-07-01" });
    expect(postL16Cancel(null, "2026-07-01")).toBeNull();
  });

  it("L17 — a $340 OP dues charge moved to RS", () => {
    const entries = postL17Correct(postL1ChargeDue(chOP, ctx), dues({ fund: "RS" }), "2026-05-09", 1, ctx, "ap4");
    expect(entries).toHaveLength(2);
    expectBalanced(...entries);
    expectTable(entries, [
      ["OP", "4000", 340],
      ["OP", "1100", -340],
      ["RS", "1100", 340],
      ["RS", "4000", -340],
    ]);
    expect(entries.every((e) => e.entry_date === "2026-05-09")).toBe(true);
    expect(postL17Correct(null, chOP, "2026-04-20", 1, ctx)).toEqual([]);
  });

  it("L18 — $1,200 insurance from OPB; a $5,000 RS roof repair also from OPB", () => {
    const ins = postL18ExpensePaid({ id: "ex1", paid_date: "2026-05-05", category: "insurance", fund: "OP", amount_cents: c(1200) }, OPB, ctx);
    const roof = postL18ExpensePaid({ id: "ex2", paid_date: "2026-05-05", category: "reserve_projects", fund: "RS", amount_cents: c(5000) }, OPB, ctx);
    expectBalanced(ins, roof);
    expectTable(ins, [["OP", "5000", 1200], ["OP", "1000", -1200]]);
    expectTable(roof, [
      ["RS", "5090", 5000],
      ["RS", "1200", -5000],
      ["OP", "2200", 5000],
      ["OP", "1000", -5000],
    ]);
  });

  it("L19 — $200 back from the insurer into OPB; a void; an edit", () => {
    const back = postL19VendorRefund({ id: "row1", date: "2026-06-02" }, { category: "insurance", fund: "OP" }, OPB, c(200), ctx);
    expectBalanced(back);
    expectTable(back, [["OP", "1000", 200], ["OP", "5000", -200]]);
    const paid = postL18ExpensePaid({ id: "ex1", paid_date: "2026-05-05", category: "insurance", fund: "OP", amount_cents: c(1200) }, OPB, ctx);
    const voided = postL19Void(paid, "2026-05-07");
    expectBalanced(voided);
    expectTable(voided, [["OP", "5000", -1200], ["OP", "1000", 1200]]);
    const edited = postL19Edit(paid, { id: "ex1", paid_date: "2026-05-05", category: "insurance", fund: "OP", amount_cents: c(1100) }, OPB, "2026-05-08", 1, ctx);
    expectBalanced(...edited);
    expectTable(edited, [
      ["OP", "5000", -1200],
      ["OP", "1000", 1200],
      ["OP", "5000", 1100],
      ["OP", "1000", -1100],
    ]);
    expect(edited[1]!.entry_date).toBe("2026-05-08");
  });

  it("L20 — the $1,000 reserve contribution OPB → RSB; without a bank move; voided", () => {
    const moved = postL20FundMove({ id: "tr1", done_on: "2026-05-31", from_fund: "OP", to_fund: "RS", amount_cents: c(1000), from_bank: OPB, to_bank: RSB, money_moved: true }, ctx);
    const kept = postL20FundMove({ id: "tr2", done_on: "2026-05-31", from_fund: "OP", to_fund: "RS", amount_cents: c(1000), money_moved: false }, ctx);
    expectBalanced(moved, kept, postL20Void(moved, "2026-06-02"));
    expectTable(moved, [
      ["OP", "3100", 1000],
      ["OP", "1000", -1000],
      ["RS", "1000", 1000],
      ["RS", "3100", -1000],
    ]);
    expectTable(kept, [
      ["OP", "3100", 1000],
      ["OP", "2200", -1000],
      ["RS", "1200", 1000],
      ["RS", "3100", -1000],
    ]);
  });

  it("L21 — RS's $60 that sat in OPB moved to RSB", () => {
    const e = postL21BankMove({ id: "tr3", done_on: "2026-05-31", fund: "RS", amount_cents: c(60), from_bank: OPB, to_bank: RSB }, ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "2200", 60],
      ["OP", "1000", -60],
      ["RS", "1000", 60],
      ["RS", "1200", -60],
    ]);
    const sameFund = postL21BankMove({ id: "tr4", done_on: "2026-05-31", fund: "OP", amount_cents: c(60), from_bank: OPB, to_bank: { id: "OPB2", fund: "OP" } }, ctx);
    expectBalanced(sameFund);
    expectTable(sameFund, [["OP", "1000", 60], ["OP", "1000", -60]]);
  });

  it("L22 — RS lends OP $2,000, RSB → OPB; and the repayment", () => {
    const loan = { id: "ln1", done_on: "2026-05-31", lender: "RS", borrower: "OP", amount_cents: c(2000), money_in_borrowers_bank: false, lender_bank: RSB, borrower_bank: OPB };
    const e = postL22Loan({ ...loan, is_repayment: false }, ctx);
    const back = postL22Loan({ ...loan, id: "ln2", is_repayment: true }, ctx);
    expectBalanced(e, back);
    expectTable(e, [
      ["RS", "1210", 2000],
      ["RS", "1000", -2000],
      ["OP", "1000", 2000],
      ["OP", "2210", -2000],
    ]);
    expectTable(back, [
      ["RS", "1210", -2000],
      ["RS", "1000", 2000],
      ["OP", "1000", -2000],
      ["OP", "2210", 2000],
    ]);
    const inPlace = postL22Loan({ ...loan, id: "ln3", is_repayment: false, money_in_borrowers_bank: true }, ctx);
    expectBalanced(inPlace);
    expectTable(inPlace, [["RS", "1210", 2000], ["RS", "1200", -2000], ["OP", "2200", 2000], ["OP", "2210", -2000]]);
  });

  it("L23 — $250 arrives in OPB unidentified; a week later named; or returned", () => {
    const arrived = postL23Unidentified({ id: "tx5", date: "2026-05-02" }, OPB, c(250), ctx);
    const named = postL23Named({ id: "tx5", named_on: "2026-05-09" }, OPB, [
      { kind: "payment", fund: "OP", amount_cents: c(250), member: "m2", charge: "ch-x" },
    ], ctx);
    expectBalanced(arrived, named);
    expectTable(arrived, [["OP", "1000", 250], ["OP", "2110", -250]]);
    expectTable(named, [["OP", "2110", 250], ["OP", "1100", -250]]);
    expect(named.entry_date).toBe("2026-05-09");
    expect(arrived.source_key).not.toBe(named.source_key);
    const returned = postL23Returned({ id: "tx6", returned_on: "2026-05-09" }, OPB, c(250), ctx);
    expectTable(returned, [["OP", "2110", 250], ["OP", "1000", -250]]);
  });

  it("L24 — $18 interest on RSB stays in RS", () => {
    const e = postL24Interest({ id: "row2", date: "2026-05-31" }, RSB, c(18), ctx);
    expectBalanced(e);
    expectTable(e, [["RS", "1000", 18], ["RS", "4200", -18]]);
  });

  it("L25 — $75 of laundry money into OPB", () => {
    const e = postL25OtherIncome({ id: "row3", date: "2026-05-12" }, OPB, [{ fund: "OP", amount_cents: c(75) }], ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "1000", 75], ["OP", "4300", -75]]);
  });

  it("L26 — a $12 returned-item fee taken from OPB", () => {
    const e = postL26BankSpending({ id: "row4", date: "2026-05-13" }, OPB, [{ fund: "OP", amount_cents: c(12), category: "bank_fees" }], ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "5080", 12], ["OP", "1000", -12]]);
  });

  it("L27 — $900 of overdue OP dues (three charges) into three $300 instalments", () => {
    const part = (charge: string) => ({ charge, fund: "OP", member: "m1", unit: "u1", amount_cents: c(300) });
    const e = postL27PaymentPlan({ id: "ap5", decided_on: "2026-05-20" }, [part("old1"), part("old2"), part("old3")], [part("i1"), part("i2"), part("i3")], ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "1100", 900], ["OP", "1100", -900]]);
    expect(e.lines.some((l) => l.account.startsWith("4"))).toBe(false);
  });

  const opening = {
    id: "bo1",
    start_date: "2026-01-01",
    funds: [
      { id: "OP", opening_balance_cents: c(12000) },
      { id: "RS", opening_balance_cents: c(40000) },
      { id: "SA", opening_balance_cents: c(3000) },
    ],
    banks: [
      { bank: OPB, balance_cents: c(15000) },
      { bank: RSB, balance_cents: c(40000) },
    ],
    held_for: [{ bank: OPB, fund: "SA", cents: c(3000) }],
    charges: [{ charge: "ob1", fund: "OP", member: "m1", cents: c(1500) }],
    credits: [{ member: "m2", cents: c(200) }],
  };

  it("L28 — the opening entry", () => {
    const e = postL28Opening(opening, ctx);
    expectBalanced(e);
    expect(e.kind).toBe("opening");
    expectTable(e, [
      ["OP", "1000", 15000],
      ["OP", "1100", 1500],
      ["OP", "2100", -200],
      ["OP", "2200", -3000],
      ["OP", "3000", -13300],
      ["RS", "1000", 40000],
      ["RS", "3000", -40000],
      ["SA", "1200", 3000],
      ["SA", "3000", -3000],
    ]);
  });

  it("L28 — mid-year start carries the year to date; 3000 takes the rest", () => {
    const e = postL28Opening(
      {
        ...opening,
        year_to_date: [
          { fund: "OP", account: "4000", cents: -c(30000) },
          { fund: "OP", account: "5000", cents: c(10000) },
          { fund: "OP", account: "5030", cents: c(15000) },
        ],
      },
      ctx,
    );
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1000", 15000],
      ["OP", "1100", 1500],
      ["OP", "5000", 10000],
      ["OP", "5030", 15000],
      ["OP", "2100", -200],
      ["OP", "2200", -3000],
      ["OP", "4000", -30000],
      ["OP", "3000", -8300],
      ["RS", "1000", 40000],
      ["RS", "3000", -40000],
      ["SA", "1200", 3000],
      ["SA", "3000", -3000],
    ]);
  });

  it("L28 — refused when a fund's opening balance is not its cash", () => {
    const bad = { ...opening, funds: [{ id: "OP", opening_balance_cents: c(15000) }, ...opening.funds.slice(1)] };
    expect(() => postL28Opening(bad, ctx)).toThrow(/OP/);
  });

  it("L29 — an owner owed OP $500 more at the start", () => {
    const e = postL29OpeningCorrection({ id: "oa1", decided_on: "2026-03-10" }, { fund: "OP", account: "1100", amount_cents: c(500), charge: "ob2", member: "m3" }, ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "1100", 500], ["OP", "3000", -500]]);
    expect(() => postL29OpeningCorrection({ id: "oa2", decided_on: "2026-03-10" }, { fund: "OP", account: "4000", amount_cents: 1 }, ctx)).toThrow();
  });

  it("L30 — SA's $400 surplus returned by check from OPB", () => {
    const e = postL30CloseOutCash({ fund: "SA", date: "2026-09-30" }, OPB, c(400), ctx);
    expectBalanced(e);
    expectTable(e, [
      ["SA", "3200", 400],
      ["SA", "1200", -400],
      ["OP", "2200", 400],
      ["OP", "1000", -400],
    ]);
  });

  it("L31 — the L10 payout fails and returns to Stripe", () => {
    const payout = postL10Payout({ id: "po1", arrival_date: "2026-05-06", bank: OPB }, [
      { fund: "OP", amount_cents: c(340.7) },
      { fund: "RS", amount_cents: c(60) },
    ], ctx);
    const e = postL31Undo(payout, "2026-05-08");
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1060", 340.7],
      ["OP", "2200", 60],
      ["OP", "1000", -400.7],
      ["RS", "1060", 60],
      ["RS", "1200", -60],
    ]);
    expect(() => postL31Undo(zelle(), "2026-05-08")).toThrow();
  });

  it("L32 — $60 on an OP charge belonged on an RS charge (Zelle into OPB)", () => {
    const e = postL32Correction({ id: "cor1", corrected_on: "2026-05-15" }, { method: "zelle", landedBank: OPB }, [
      { kind: "payment", fund: "OP", amount_cents: -c(60), member: "m1", charge: "ch-op" },
      { kind: "payment", fund: "RS", amount_cents: c(60), member: "m1", charge: "ch-rs" },
    ], ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1100", 60],
      ["OP", "2200", -60],
      ["RS", "1200", 60],
      ["RS", "1100", -60],
    ]);
  });

  it("L33 — ten months of a $6,000 premium deferred at year end; forbidden accounts refused", () => {
    const e = postL33Adjusting(
      { approval: "ap6", date: "2026-12-31", author: "acct1", made_by: "accountant", lines: [{ fund: "OP", account: "1300", amount_cents: c(5000) }, { fund: "OP", account: "5000", amount_cents: -c(5000) }] },
      ctx,
    );
    expectBalanced(e);
    expectTable(e, [["OP", "1300", 5000], ["OP", "5000", -5000]]);
    expect(e).toMatchObject({ kind: "adjusting", made_by: "accountant", author: "acct1", approval: "ap6", source_collection: null });
    for (const account of ["1000", "1050", "1060", "1100", "2100"] as const) {
      expect(() =>
        postL33Adjusting({ approval: "x", date: "2026-12-31", author: "a", made_by: "board", lines: [{ fund: "OP", account, amount_cents: 1, bank_account: "OPB", charge: "c", member: "m" }, { fund: "OP", account: "5000", amount_cents: -1 }] }, ctx),
      ).toThrow();
    }
    expect(() => postL33Adjusting({ approval: "y", date: "2026-12-31", author: "a", made_by: "board", lines: [{ fund: "OP", account: "1300", amount_cents: 1 }] }, ctx)).toThrow();
  });

  it("L34 — OP's year closed into 3000; RS's 3100 the other way", () => {
    const e = postL34Closing({ id: "fy2026", year_end: "2026-12-31" }, [
      { fund: "OP", account: "4000", balance_cents: -c(50000) },
      { fund: "OP", account: "4100", balance_cents: -c(1000) },
      { fund: "OP", account: "4900", balance_cents: c(200) },
      { fund: "OP", account: "5000", balance_cents: c(45000) },
      { fund: "OP", account: "3100", balance_cents: c(1000) },
      { fund: "OP", account: "1000", balance_cents: c(99999) },
      { fund: "RS", account: "3100", balance_cents: -c(1000) },
    ])!;
    expectBalanced(e);
    expect(e.kind).toBe("closing");
    expectTable(e, [
      ["OP", "4000", 50000],
      ["OP", "4100", 1000],
      ["OP", "4900", -200],
      ["OP", "5000", -45000],
      ["OP", "3100", -1000],
      ["OP", "3000", -4800],
      ["RS", "3100", 1000],
      ["RS", "3000", -1000],
    ]);
  });

  it("L35 — $6 of paid interest returned as credit", () => {
    const e = postL35InterestTakenBack({ id: "tx7", taken_back_on: "2026-05-22" }, "m1", c(6), ctx);
    expectBalanced(e);
    expectTable(e, [["OP", "4900", 6], ["OP", "2100", -6]]);
  });

  it("L36 — the L7 Zelle payment recorded against the wrong owner, reversed", () => {
    const e = postL36Reverse(zelle(), "2026-05-20", 1, ctx);
    expectBalanced(e);
    expectTable(e, [
      ["OP", "1100", 340],
      ["OP", "2200", 60],
      ["OP", "1000", -400],
      ["RS", "1100", 60],
      ["RS", "1200", -60],
    ]);
    expect(e).toMatchObject({ kind: "reversal", rule: "L36", reverses_key: "L7:payment_transactions:tx1" });
  });

  it("L36 — an edit posts the reversal and a new entry dated the edit day", () => {
    const [rev, fresh] = postL36Edit(zelle(), tx({ received_on: "2026-05-04" }), [{ kind: "payment", fund: "OP", amount_cents: c(340), member: "m9", charge: "ch-9" }], "2026-05-20", 1, ctx, { landedBank: OPB });
    expectBalanced(rev, fresh);
    expect(fresh).toMatchObject({ rule: "L36", entry_date: "2026-05-20", source_key: "L36:payment_transactions:tx1:1" });
    expectTable(fresh!, [["OP", "1000", 340], ["OP", "1100", -340]]);
  });

  it("L37 — two unpaid bills at year end, the January 1 reversal, the January 12 payment", () => {
    const e = postL37UnpaidBills(
      { approval: "ap7", year_end: "2026-12-31", author: "treas", bills: [{ category: "landscaping", fund: "OP", amount_cents: c(800) }, { category: "reserve_projects", fund: "RS", amount_cents: c(3000) }] },
      ctx,
    );
    expectBalanced(e);
    expect(e).toMatchObject({ kind: "adjusting", made_by: "board", reverse_next_year: true, entry_date: "2026-12-31" });
    expectTable(e, [
      ["OP", "5010", 800],
      ["OP", "2000", -800],
      ["RS", "5090", 3000],
      ["RS", "2000", -3000],
    ]);
    const rev = postNextYearReversal(e);
    expectBalanced(rev);
    expect(rev).toMatchObject({ kind: "reversal", entry_date: "2027-01-01", made_by: "board" });
    expectTable(rev, [
      ["OP", "2000", 800],
      ["OP", "5010", -800],
      ["RS", "2000", 3000],
      ["RS", "5090", -3000],
    ]);
    const paid = postL18ExpensePaid({ id: "ex9", paid_date: "2027-01-12", category: "reserve_projects", fund: "RS", amount_cents: c(3000) }, RSB, ctx);
    expectTable(paid, [["RS", "5090", 3000], ["RS", "1000", -3000]]);
    const net5090 = [...rev.lines, ...paid.lines].filter((l) => l.account === "5090").reduce((s, l) => s + l.amount_cents, 0);
    expect(net5090).toBe(0);
  });

  it("G10 — Stripe's $0.80 fee learned after L4", () => {
    const e = postG10LateStripeFee({ id: "tx1", received_on: "2026-05-03" }, 80, 1, ctx)!;
    expectBalanced(e);
    expectTable(e, [["OP", "5080", 0.8], ["OP", "1060", -0.8]]);
    expect(e).toMatchObject({ source_key: "L4fee:tx1:1", entry_date: "2026-05-03" });
    expectTable(postG10LateStripeFee({ id: "tx1", received_on: "2026-05-03" }, -80, 2, ctx)!, [["OP", "5080", -0.8], ["OP", "1060", 0.8]]);
    expect(postG10LateStripeFee({ id: "tx1", received_on: "2026-05-03" }, 0, 3, ctx)).toBeNull();
  });

  it("G9 — June's $340 paid ahead by Zelle on May 20; its L1 on June 1", () => {
    const june = dues({ id: "ch-june", due_date: "2026-06-01" });
    const paid = postL7BankPayment(tx({ id: "tx8", received_on: "2026-05-20" }), [
      { kind: "payment", fund: "OP", amount_cents: c(340), member: "m1", charge: "ch-june", unit: "u1", charge_due_posted: false },
    ], ctx, { landedBank: OPB });
    expectBalanced(paid);
    expectTable(paid, [["OP", "1000", 340], ["OP", "2100", -340]]);
    expect(paid.lines.find((l) => l.account === "2100")).toMatchObject({ charge: "ch-june", member: "m1" });

    const due = postL1ChargeDue(june, ctx, { paidAheadCents: c(340) })!;
    expectBalanced(due);
    expectTable(due, [
      ["OP", "1100", 340],
      ["OP", "4000", -340],
      ["OP", "2100", 340],
      ["OP", "1100", -340],
    ]);
    const net = (acct: string) => [...paid.lines, ...due.lines].filter((l) => l.account === acct && l.charge === "ch-june").reduce((s, l) => s + l.amount_cents, 0);
    expect(net("1100")).toBe(0);
    expect(net("2100")).toBe(0);
  });
});
