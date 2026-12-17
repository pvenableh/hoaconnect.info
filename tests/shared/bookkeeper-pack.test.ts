import { describe, expect, it } from "vitest";
import {
  buildPack,
  csvText,
  notSettledCsv,
  packFileName,
  packMonthOf,
  packProblems,
  postingsCsv,
  readMe,
  settledMonths,
  settlementsCsv,
  stripeAccountCsv,
  type PackRows,
} from "#core/shared/money/bookkeeper-pack";
import { stripeHeld } from "#core/shared/billing/stripe-held";

const OP = "fund-op";
const ROOF = "fund-roof";

/** Plan 4.10: $403.00 by card, $320.00 Operating dues and $80.00 Roof assessment, $3.00 owner fee, paid out in November. */
function planRows(over: Partial<PackRows> = {}): PackRows {
  return {
    funds: [
      { id: OP, name: "Operating", kind: "operating", accounting_class: null },
      { id: ROOF, name: "Roof", kind: "special_assessment", accounting_class: "Roof Project" },
    ],
    charges: [
      { id: "c-dues", title: "November dues", request_type: "monthly_dues", unit: "u-202" },
      { id: "c-roof", title: "Roof assessment, 1 of 4", request_type: "assessment", unit: "u-202" },
    ],
    units: [{ id: "u-202", unit_number: "202" }],
    members: [{ id: "m-1", first_name: "Ann", last_name: "Lee" }],
    transactions: [
      {
        id: "tx-1",
        status: "succeeded",
        method: null,
        member: "m-1",
        unit: "u-202",
        amount: 403,
        convenience_fee: 3,
        stripe_fee: 11.99,
        platform_fee: 1,
        stripe_payment_intent_id: "pi_1",
        stripe_charge_id: "ch_1",
        stripe_payment_method: "card",
        date_created: "2026-11-03T15:00:00Z",
        payout: "p-1",
      },
    ],
    allocations: [
      { id: "a-1", kind: "payment", amount: 320, date: "2026-11-03", transaction: "tx-1", payment_request: "c-dues", fund: OP },
      { id: "a-2", kind: "payment", amount: 80, date: "2026-11-03", transaction: "tx-1", payment_request: "c-roof", fund: ROOF },
    ],
    payouts: [{ id: "p-1", stripe_payout_id: "po_1", amount: 390.01, status: "paid", arrival_date: "2026-11-05", destination_last4: "6789", items: [], items_read_at: "2026-11-05T10:00:00Z" }],
    deposits: [],
    ...over,
  };
}

describe("buildPack (plan 4.10)", () => {
  it("a payment split across Operating and an assessment exports two gross lines and one fee line", () => {
    const pack = buildPack(planRows(), "2026-11");
    const income = pack.postings.filter((p) => p.kind === "income");
    const fees = pack.postings.filter((p) => p.kind === "fee");
    expect(income.map((p) => [p.fund, p.class, p.grossCents, p.chargeType, p.unit])).toEqual([
      ["Operating", "Operating", 32000, "monthly_dues", "202"],
      ["Roof", "Roof Project", 8000, "assessment", "202"],
    ]);
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ grossCents: 300, feeCents: 1299, netCents: -999, class: "Operating", method: "online card", reference: "pi_1" });
  });

  it("the payout's settlement returns to $0.00", () => {
    const pack = buildPack(planRows(), "2026-11");
    expect(pack.settlements).toEqual([
      expect.objectContaining({ settlement: "po_1", settledOn: "2026-11-05", bank: "••6789", amountCents: 39001, rowsCents: 39001, differenceCents: 0 }),
    ]);
    expect(settlementsCsv(pack)).toContain("po_1,2026-11-05,••6789,390.01,390.01,0.00");
    expect(packProblems(planRows(), pack)).toEqual([]);
    expect(pack.totals).toMatchObject({ settledCents: 39001, feesCents: 1299, ownerFeesCents: 300, notSettledCount: 0, unbalanced: 0 });
  });

  it("is settled in the month the payout arrived, and on its way before", () => {
    const rows = planRows({ payouts: [{ id: "p-1", stripe_payout_id: "po_1", amount: 390.01, status: "paid", arrival_date: "2026-12-02", items: [] }] });
    const nov = buildPack(rows, "2026-11");
    expect(nov.postings).toEqual([]);
    expect(nov.notSettled).toEqual([expect.objectContaining({ why: "on_its_way", amountCents: 40300, paymentId: "tx-1", words: "In a payout not yet arrived" })]);
    const dec = buildPack(rows, "2026-12");
    expect(dec.postings.filter((p) => p.kind === "income")).toHaveLength(2);
    expect(dec.notSettled).toEqual([]);
  });

  it("a payout never itemised keeps its gap, named in the read-me, and is left to rule 17", () => {
    const rows = planRows({ transactions: [], allocations: [], payouts: [{ id: "p-9", stripe_payout_id: "po_9", amount: 10, status: "paid", arrival_date: "2026-11-05", items: null, items_read_at: null }] });
    const pack = buildPack(rows, "2026-11");
    expect(pack.settlements[0]).toMatchObject({ differenceCents: 1000, unread: true });
    expect(packProblems(rows, pack)).toEqual([]);
    expect(readMe(pack, { community: "Test", madeAt: "now", madeBy: "Pat" })).toContain("po_9: $10.00 (Stripe's list");
  });

  it("a payout rule 17 cannot clear keeps its gap", () => {
    const rows = planRows({ payouts: [{ id: "p-1", stripe_payout_id: "po_1", amount: 395, status: "paid", arrival_date: "2026-11-05", items_read_at: "2026-11-05T10:00:00Z", items: [{ type: "unbooked_payment", cents: 499, amount: 4.99, ref: "ch_x" }] }] });
    const pack = buildPack(rows, "2026-11");
    expect(pack.settlements[0]).toMatchObject({ differenceCents: 499 });
    expect(packProblems(rows, pack)[0]).toMatch(/po_1/);
    expect(readMe(pack, { community: "Test", madeAt: "now", madeBy: "Pat" })).toContain("po_1: $4.99");
  });

  it("a refund item posts by the reversed allocations and the fee given back", () => {
    const rows = planRows();
    rows.allocations = [
      ...rows.allocations,
      { id: "r-1", kind: "refund", amount: -80, date: "2026-11-20", transaction: "tx-1", payment_request: "c-roof", fund: ROOF, refund_ref: "refund:re_1" },
    ];
    rows.payouts = [
      ...rows.payouts,
      { id: "p-2", stripe_payout_id: "po_2", amount: -83, status: "paid", arrival_date: "2026-11-25", items: [{ type: "refund", cents: -8300, amount: -83, ref: "re_1", charge: "ch_1" }] },
    ];
    const pack = buildPack(rows, "2026-11");
    const back = pack.postings.filter((p) => p.settlement === "po_2");
    expect(back.map((p) => [p.kind, p.class, p.grossCents])).toEqual([
      ["refund", "Roof Project", -8000],
      ["refund", "Operating", -300],
    ]);
    expect(pack.settlements.every((s) => s.differenceCents === 0)).toBe(true);
    expect(pack.totals.refundsCents).toBe(-8300);
  });

  it("disputes, adjustments and application-fee refunds post whole", () => {
    const rows = planRows({
      payouts: [
        {
          id: "p-1",
          stripe_payout_id: "po_1",
          amount: 390.01 - 403 - 15 + 1,
          status: "paid",
          arrival_date: "2026-11-05",
          items: [
            { type: "adjustment", cents: -41800, amount: -418, ref: "dp_1", charge: "ch_1" },
            { type: "application_fee_refund", cents: 100, amount: 1, ref: "fr_1", charge: "ch_1" },
          ],
        },
      ],
    });
    rows.payouts[0]!.items = [
      { type: "dispute", cents: -41800, amount: -418, ref: "dp_1", charge: "ch_1" },
      { type: "application_fee_refund", cents: 100, amount: 1, ref: "fr_1", charge: "ch_1" },
    ];
    const pack = buildPack(rows, "2026-11");
    expect(pack.postings.find((p) => p.kind === "dispute")).toMatchObject({ class: "Disputes", grossCents: -41800, fundId: null });
    expect(pack.postings.filter((p) => p.kind === "fee").at(-1)).toMatchObject({ grossCents: 0, feeCents: -100, netCents: 100 });
    expect(pack.settlements[0]!.differenceCents).toBe(0);
  });

  it("a legacy destination payment carries only the application fee", () => {
    const rows = planRows();
    rows.payouts = [{ id: "p-1", stripe_payout_id: "po_1", amount: 402, status: "paid", arrival_date: "2026-11-05", items: [{ type: "destination_payment", cents: 0, amount: 0, ref: "tx-1" }] }];
    const pack = buildPack(rows, "2026-11");
    expect(pack.postings.find((p) => p.kind === "fee")).toMatchObject({ feeCents: 100 });
    expect(pack.settlements[0]!.differenceCents).toBe(0);
  });
});

describe("buildPack: deposits and unidentified money", () => {
  const base = (): PackRows => ({
    ...planRows({ transactions: [], allocations: [], payouts: [] }),
    deposits: [{ id: "d-1", status: "closed", deposit_date: "2026-11-10", bank_account: "b-1" }],
    bankAccounts: [{ id: "b-1", name: "Checking", mask: "1111" }],
    transactions: [
      { id: "tx-c", status: "succeeded", method: "check", member: "m-1", amount: 125, reference: "1188", received_on: "2026-11-08", deposit: "d-1" },
      { id: "tx-u", status: "succeeded", method: "check", member: null, amount: 50, reference: "1190", received_on: "2026-11-09", deposit: "d-1", unidentified: true },
      { id: "tx-memo", status: "succeeded", method: "credit_memo", member: "m-1", amount: 20, received_on: "2026-11-09", deposit: null },
    ],
    allocations: [{ id: "a-c", kind: "payment", amount: 125, date: "2026-11-08", transaction: "tx-c", payment_request: "c-dues", fund: OP }],
  });

  it("a closed deposit settles its checks; an unnamed one posts to Unidentified receipts and is also not settled", () => {
    const rows = base();
    const pack = buildPack(rows, "2026-11");
    expect(pack.postings.map((p) => [p.settlement, p.kind, p.class, p.grossCents, p.reference])).toEqual([
      ["deposit:d-1", "income", "Operating", 12500, "1188"],
      ["deposit:d-1", "unidentified", "Unidentified receipts", 5000, "1190"],
    ]);
    expect(pack.settlements[0]).toMatchObject({ bank: "••1111", amountCents: 17500, differenceCents: 0 });
    expect(pack.notSettled).toEqual([expect.objectContaining({ why: "unidentified", paymentId: "tx-u" })]);
    expect(packProblems(rows, pack)).toEqual([]);
  });

  it("named before its deposit closes: reclassed and on its way, and the pack still returns to zero (4.6)", () => {
    const rows = base();
    rows.deposits = [];
    rows.transactions = rows.transactions.map((t) =>
      t.id === "tx-u" ? { ...t, deposit: null, unidentified: false, member: "m-1", received_on: "2026-12-03", assigned_at: "2026-12-04T10:00:00Z" } : t,
    );
    rows.allocations = [...rows.allocations, { id: "a-u", kind: "payment", amount: 50, date: "2026-12-03", transaction: "tx-u", payment_request: "c-roof", fund: ROOF }];
    const dec = buildPack(rows, "2026-12");
    expect(dec.postings.filter((p) => p.paymentId === "tx-u").map((p) => p.kind)).toEqual(["reclass", "reclass"]);
    expect(dec.notSettled.find((n) => n.paymentId === "tx-u")).toMatchObject({ why: "on_its_way" });
    expect(packProblems(rows, dec)).toEqual([]);
  });

  it("naming it later reclasses in that month, netting to zero, with no settlement", () => {
    const rows = base();
    rows.transactions = rows.transactions.map((t) => (t.id === "tx-u" ? { ...t, unidentified: false, member: "m-1", assigned_at: "2026-12-04T10:00:00Z" } : t));
    rows.allocations = [...rows.allocations, { id: "a-u", kind: "payment", amount: 50, date: "2026-11-09", transaction: "tx-u", payment_request: "c-roof", fund: ROOF }];
    const nov = buildPack(rows, "2026-11");
    expect(nov.postings.find((p) => p.paymentId === "tx-u")).toMatchObject({ kind: "unidentified", household: "" });
    expect(nov.notSettled.map((n) => n.why)).toEqual(["unidentified"]);
    expect(packProblems(rows, nov)).toEqual([]);
    const dec = buildPack(rows, "2026-12");
    expect(dec.postings.map((p) => [p.settlement, p.kind, p.class, p.grossCents])).toEqual([
      ["", "reclass", "Unidentified receipts", -5000],
      ["", "reclass", "Roof Project", 5000],
    ]);
    expect(dec.notSettled).toEqual([]);
    expect(packProblems(rows, dec)).toEqual([]);
    expect(settledMonths(rows)).toEqual(["2026-11", "2026-12"]);
  });

  it("an open deposit leaves its checks on their way; failed and disputed are listed", () => {
    const rows = base();
    rows.deposits = [{ id: "d-1", status: "open" }];
    rows.transactions = [
      ...rows.transactions,
      { id: "tx-f", status: "failed", method: null, amount: 30, stripe_payment_intent_id: "pi_f", date_created: "2026-11-12T00:00:00Z" },
      { id: "tx-d", status: "succeeded", method: null, amount: 40, stripe_payment_intent_id: "pi_d", date_created: "2026-10-12T00:00:00Z", disputed: "open" },
    ];
    const pack = buildPack(rows, "2026-11");
    expect(pack.postings).toEqual([]);
    expect(pack.notSettled.map((n) => [n.paymentId, n.why])).toEqual([
      ["tx-c", "on_its_way"],
      ["tx-u", "unidentified"],
      ["tx-f", "failed"],
      ["tx-d", "disputed"],
    ]);
    expect(pack.totals).toMatchObject({ notSettledCount: 4, notSettledCents: 24500 });
  });

  it("leaves QuickBooks' mirrored rows and credit memos out", () => {
    const rows = base();
    rows.transactions = rows.transactions.map((t) => (t.id === "tx-c" ? { ...t, qbo_id: "77" } : t));
    const pack = buildPack(rows, "2026-11");
    expect(pack.postings.some((p) => p.paymentId === "tx-c" || p.paymentId === "tx-memo")).toBe(false);
  });
});

describe("pack files", () => {
  it("CSV: BOM, quoting, formula injection guarded, numbers stay numbers", () => {
    const rows = planRows();
    rows.members = [{ id: "m-1", first_name: "=HYPERLINK(\"x\")", last_name: "" }];
    rows.payouts[0]!.amount = 380;
    const pack = buildPack(rows, "2026-11");
    const csv = postingsCsv(pack);
    expect(csv.startsWith("﻿settlement,settled_on,kind,method,received_on,household,unit,fund,class,charge,charge_type,gross,fee,net,reference,payment_id\r\n")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(",3.00,12.99,-9.99,pi_1,tx-1");
    expect(settlementsCsv(pack)).toContain(",380.00,390.01,-10.01");
    expect(csvText("+1")).toBe("'+1");
    expect(csvText("-5")).toBe("'-5");
    expect(csvText("@a,b")).toBe(`"'@a,b"`);
    expect(notSettledCsv(pack).split("\r\n")[0]).toBe("﻿status,amount,date,household,method,reference,why,payment_id");
  });

  it("names the file and reads the month", () => {
    expect(packFileName("oak-park", "2026-11")).toBe("hoa-oak-park-2026-11-bookkeeper.zip");
    expect(packMonthOf("2026-11")).toBe("2026-11");
    expect(packMonthOf("2026-13")).toBeNull();
    expect(packMonthOf("2026-1")).toBeNull();
  });
});

describe("stripe-account.csv (payout clarity 1.5)", () => {
  /** An October payment waiting, then November: a payment, a refund, a paid payout, a failed one, and one still on its way. */
  function monthRows(): PackRows {
    const base = planRows();
    const pay = { ...base.transactions[0]!, member: "m-1", convenience_fee: 0, platform_fee: 0, payout: null };
    const po = { status: "paid", items: [] };
    return planRows({
      transactions: [
        { ...pay, id: "tx-0", amount: 100, stripe_fee: 3.2, stripe_payment_intent_id: "pi_0", stripe_charge_id: "ch_0", date_created: "2026-10-10T15:00:00Z" },
        { ...pay, amount: 253, net_amount: 233, stripe_fee: 7.64, balance_transaction: "txn_1" },
        // The next month's: in neither the rows nor the balance.
        { ...pay, id: "tx-2", amount: 50, stripe_fee: 1.75, stripe_payment_intent_id: "pi_2", stripe_charge_id: "ch_2", date_created: "2026-12-04T15:00:00Z" },
      ],
      allocations: [{ id: "r-1", kind: "refund", amount: -20, date: "2026-11-20", transaction: "tx-1", fund: OP, refund_ref: "refund:re_1" }],
      payouts: [
        { ...po, id: "p-1", stripe_payout_id: "po_1", amount: 200, arrival_date: "2026-11-05", date_created: "2026-11-04T10:00:00Z" },
        { ...po, id: "p-f", stripe_payout_id: "po_failed", amount: 75, status: "failed", arrival_date: "2026-11-12", date_created: "2026-11-10T10:00:00Z" },
        { ...po, id: "p-2", stripe_payout_id: "po_2", amount: 40, arrival_date: "2026-12-02", date_created: "2026-11-30T10:00:00Z" },
      ],
    });
  }
  const lines = (csv: string) => csv.replace(/^\uFEFF/, "").trim().split("\r\n");

  it("opens with what was with Stripe, then every movement with a running balance", () => {
    expect(lines(stripeAccountCsv(monthRows(), "2026-11"))).toEqual([
      "date,kind,payer,reference,gross,fees,net,balance",
      "2026-11-01,opening,,,,,96.80,96.80",
      "2026-11-03,payment,Ann Lee,txn_1,253.00,7.64,245.36,342.16",
      "2026-11-05,payout,,po_1,,,-200.00,142.16",
      "2026-11-20,refund,Ann Lee,re_1,,,-20.00,122.16",
    ]);
  });

  it("ends on with Stripe now at month end, the payout on its way included; a failed payout makes no row", () => {
    const rows = monthRows();
    const csv = stripeAccountCsv(rows, "2026-11");
    const held = stripeHeld(rows, { asOf: "2026-11-30", timeZone: "America/New_York" });
    expect(held.onItsWayCents).toBe(4000);
    expect(lines(csv).at(-1)!.split(",").at(-1)).toBe((held.withStripeNowCents / 100).toFixed(2));
    expect(csv).not.toContain("po_failed");
    expect(readMe(buildPack(rows, "2026-11"), { community: "Test", madeAt: "now", madeBy: "Pat" })).toContain("stripe-account.csv");
  });

  it("a stored debit is its own row, by its date", () => {
    const rows = monthRows();
    rows.stripeDebits = [{ paymentId: "tx-1", kind: "dispute_fee", cents: 1500, date: "2026-11-25" }];
    expect(lines(stripeAccountCsv(rows, "2026-11")).at(-1)).toBe("2026-11-25,dispute,Ann Lee,,,,-15.00,107.16");
  });
});
