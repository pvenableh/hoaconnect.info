/**
 * The QuickBooks mirror (core/shared/quickbooks/mirror.ts): invoices to
 * charges per fund, payments and credit memos to transactions, and the plan
 * that keeps the copy in step with QuickBooks. Hand-written shapes after
 * Intuit's documented samples; invented people.
 */
import { describe, expect, it } from "vitest";
import { allocateExplicit } from "#core/shared/funds/allocate";
import { qboAllocationDedupeKey, qboBookingRef, qboIntentId, qboKey } from "#core/shared/funds/dedupe";
import {
  applyPlan,
  creditMemoToTransaction,
  invoiceToCharges,
  mirrorKey,
  paymentToTransaction,
  planIsEmpty,
  planUpserts,
  toDrafts,
  type ChargeDraft,
  type ChargeLite,
  type MirrorCtx,
  type MirrorPlan,
  type MirrorState,
  type QboCreditMemo,
  type QboInvoice,
  type QboLine,
  type QboPayment,
  type TxDraft,
} from "#core/shared/quickbooks/mirror";

const REALM = "9130354537";
const OP = "fund-op";
const RES = "fund-res";

const ctx: MirrorCtx = {
  realm: REALM,
  operatingFundId: OP,
  cutoverDate: "2026-01-01",
  customers: {
    "58": { memberId: "m-avery", unitId: "u-101", status: "confirmed" },
    "59": { memberId: "m-blake", unitId: "u-102", status: "confirmed" },
    "60": { memberId: "m-casey", unitId: "u-103", status: "suggested" },
  },
  funds: {
    classes: { "5000": { fundId: RES }, "5001": { fundId: null } },
    items: {
      "1": { fundId: null, requestType: "monthly_dues" },
      "2": { fundId: RES, requestType: "assessment" },
      "3": { fundId: null, requestType: "late_fee" },
    },
  },
  fundNames: { [OP]: "Operating", [RES]: "Reserve" },
};
const plan = { operatingFundId: OP };
const EMPTY: MirrorState = { charges: [], transactions: [], units: [] };

const sale = (amount: number, item?: string, cls?: string): QboLine => ({
  DetailType: "SalesItemLineDetail",
  Amount: amount,
  SalesItemLineDetail: { ...(item ? { ItemRef: { value: item } } : {}), ...(cls ? { ClassRef: { value: cls } } : {}) },
});
const stamp = (n: number) => new Date(Date.UTC(2026, 1, 1, 0, 0, n)).toISOString();

const invoice = (id: string, lines: QboLine[], over: Partial<QboInvoice> = {}): QboInvoice => ({
  Id: id,
  SyncToken: "0",
  DocNumber: `10${id}`,
  TxnDate: "2026-02-01",
  DueDate: "2026-02-15",
  CustomerRef: { value: "58" },
  Line: lines,
  TotalAmt: lines.reduce((s, l) => s + (l.DetailType === "DiscountLineDetail" ? -(l.Amount ?? 0) : l.DetailType === "SalesItemLineDetail" ? (l.Amount ?? 0) : 0), 0),
  MetaData: { LastUpdatedTime: stamp(1) },
  ...over,
});
const payment = (id: string, apps: Array<[string, number, ("Invoice" | "CreditMemo")?]>, total: number, over: Partial<QboPayment> = {}): QboPayment => ({
  Id: id,
  SyncToken: "0",
  TxnDate: "2026-02-10",
  CustomerRef: { value: "58" },
  TotalAmt: total,
  PaymentMethodRef: { value: "2", name: "Check" },
  PaymentRefNum: "1201",
  Line: apps.map(([txn, amt, type]) => ({ Amount: amt, LinkedTxn: [{ TxnId: txn, TxnType: type ?? "Invoice" }] })),
  MetaData: { LastUpdatedTime: stamp(1) },
  ...over,
});
const creditMemo = (id: string, total: number, over: Partial<QboCreditMemo> = {}): QboCreditMemo => ({
  Id: id,
  SyncToken: "0",
  DocNumber: `CM${id}`,
  TxnDate: "2026-02-05",
  CustomerRef: { value: "58" },
  Line: [sale(total, "1")],
  TotalAmt: total,
  MetaData: { LastUpdatedTime: stamp(1) },
  ...over,
});

const charges = (inv: QboInvoice, c: MirrorCtx = ctx): ChargeDraft[] => {
  const r = invoiceToCharges(inv, c);
  if ("held" in r) throw new Error(`held: ${r.held}`);
  return r.charges;
};

function run(state: MirrorState, batch: Parameters<typeof toDrafts>[0], deleted: string[] = [], c: MirrorCtx = ctx) {
  const { drafts, deletedKeys } = toDrafts(batch, c);
  const p = planUpserts(state, drafts, [...deleted, ...deletedKeys], plan);
  return { plan: p, state: applyPlan(state, p) };
}

/** Σ allocations per transaction, per charge, and credit held per credit memo. */
function sums(state: MirrorState) {
  const byTx = new Map<string, number>();
  const byCharge = new Map<string, number>();
  const credit = new Map<string, number>();
  for (const u of state.units) {
    for (const l of u.lines) {
      byTx.set(u.transactionKey, (byTx.get(u.transactionKey) ?? 0) + l.cents);
      if (l.chargeKey) byCharge.set(l.chargeKey, (byCharge.get(l.chargeKey) ?? 0) + l.cents);
      else credit.set(u.transactionKey, (credit.get(u.transactionKey) ?? 0) + l.cents);
    }
  }
  return { byTx, byCharge, credit };
}

function checkInvariants(state: MirrorState) {
  const { byTx, byCharge, credit } = sums(state);
  for (const t of state.transactions) {
    const net = t.state === "live" ? t.draft.amountCents : 0;
    expect(byTx.get(t.draft.key) ?? 0, `allocations of ${t.draft.key}`).toBe(net);
  }
  for (const k of byTx.keys()) expect(state.transactions.some((t) => t.draft.key === k), `rows of unknown ${k}`).toBe(true);
  for (const c of state.charges) {
    const paid = byCharge.get(c.key) ?? 0;
    expect(paid, `paid on ${c.key}`).toBeGreaterThanOrEqual(0);
    expect(paid, `paid on ${c.key}`).toBeLessThanOrEqual(c.canceled ? 0 : c.amountCents);
  }
  for (const [k, c] of credit) expect(c, `credit held by ${k}`).toBeGreaterThanOrEqual(0);
  for (const u of state.units) {
    for (const l of u.lines) {
      expect(Number.isInteger(l.cents)).toBe(true);
      if (l.chargeKey) expect(l.cents).toBeGreaterThan(0);
      else expect(l.fundId).toBe(OP);
      if (l.chargeKey) expect(l.fundId).toBe(state.charges.find((c) => c.key === l.chargeKey)!.fundId);
    }
  }
}

describe("keys", () => {
  it("mirror keys, intent ids, booking refs and row keys", () => {
    expect(mirrorKey(REALM, "Invoice", "130")).toBe(`qbo:${REALM}:Invoice:130`);
    expect(mirrorKey(REALM, "Invoice", "130", RES)).toBe(qboKey(REALM, "Invoice", "130", RES));
    expect(qboIntentId(REALM, "Payment", "77")).toBe(`qbo_${REALM}_Payment_77`);
    const unit = `${mirrorKey(REALM, "CreditMemo", "12")}:via:77`;
    expect(qboBookingRef(unit, 3)).toBe(`${unit}:v3`);
    expect(qboBookingRef(unit, 3).length).toBeLessThanOrEqual(80);
    const line = { chargeKey: mirrorKey(REALM, "Invoice", "130", RES), fundId: RES };
    expect(qboAllocationDedupeKey(unit, 3, "book", line)).not.toBe(qboAllocationDedupeKey(unit, 3, "reverse", line));
    expect(qboAllocationDedupeKey(unit, 3, "book", line)).not.toBe(qboAllocationDedupeKey(unit, 4, "book", line));
    expect(qboAllocationDedupeKey(unit, 3, "book", { chargeKey: null, fundId: OP })).toBe(`${unit}:v3:credit:${OP}`);
  });
});

describe("invoiceToCharges", () => {
  it("splits an invoice spanning funds, one charge per fund, to the cent", () => {
    const cs = charges(invoice("130", [sale(300, "1"), sale(1250.55, "2"), sale(15, "3")]));
    expect(cs.map((c) => [c.fundId, c.amountCents, c.requestType])).toEqual([
      [OP, 31500, "monthly_dues"],
      [RES, 125055, "assessment"],
    ]);
    expect(cs[0]).toMatchObject({
      key: mirrorKey(REALM, "Invoice", "130", OP),
      source: "quickbooks",
      sourceId: "130",
      memberId: "m-avery",
      unitId: "u-101",
      dueDate: "2026-02-15",
      title: "Invoice 10130 · Operating",
    });
  });

  it("class on the line beats the item; transaction class applies to lines without one", () => {
    const cs = charges(invoice("131", [sale(100, "1", "5000"), sale(40, "2", "5001")]));
    expect(cs.map((c) => [c.fundId, c.amountCents])).toEqual([
      [RES, 10000],
      [OP, 4000],
    ]);
    const tx = charges(invoice("132", [sale(100, "1")], { ClassRef: { value: "5000" } }));
    expect(tx.map((c) => [c.fundId, c.amountCents])).toEqual([[RES, 10000]]);
  });

  it("unmapped lines go to Operating and are counted", () => {
    const r = invoiceToCharges(invoice("133", [sale(80, "99"), sale(20, undefined, "777"), sale(10, "2")]), ctx);
    expect("held" in r).toBe(false);
    if ("held" in r) return;
    expect(r.unmappedLines).toBe(2);
    expect(r.charges.map((c) => [c.fundId, c.amountCents])).toEqual([
      [OP, 10000],
      [RES, 1000],
    ]);
  });

  it("discounts spread pro rata; tax and rounding land in Operating; the charges sum to TotalAmt", () => {
    const lines: QboLine[] = [
      sale(100, "1"),
      sale(200, "2"),
      { DetailType: "SubTotalLineDetail", Amount: 300 },
      { DetailType: "DiscountLineDetail", Amount: 10, DiscountLineDetail: { PercentBased: false } },
    ];
    const cs = charges(invoice("134", lines, { TotalAmt: 305.01, TxnTaxDetail: { TotalTax: 15.01 } }));
    expect(cs.reduce((s, c) => s + c.amountCents, 0)).toBe(30501);
    expect(cs.find((c) => c.fundId === RES)!.amountCents).toBe(20000 - 667);
    expect(cs.find((c) => c.fundId === OP)!.amountCents).toBe(10000 - 333 + 1501);
  });

  it("reads bundle (group) lines", () => {
    const group: QboLine = { DetailType: "GroupLineDetail", Amount: 150, GroupLineDetail: { Line: [sale(100, "1"), sale(50, "2")] } };
    expect(charges(invoice("135", [group], { TotalAmt: 150 })).map((c) => c.amountCents)).toEqual([10000, 5000]);
  });

  it("holds on an unmatched customer and before the cutover; a voided invoice has no charges", () => {
    expect(invoiceToCharges(invoice("136", [sale(10, "1")], { CustomerRef: { value: "60" } }), ctx)).toEqual({ held: "customer_unmatched" });
    expect(invoiceToCharges(invoice("137", [sale(10, "1")], { CustomerRef: { value: "404" } }), ctx)).toEqual({ held: "customer_unmatched" });
    expect(invoiceToCharges(invoice("138", [sale(10, "1")], { TxnDate: "2025-12-31" }), ctx)).toEqual({ held: "before_cutover" });
    expect(invoiceToCharges(invoice("139", [sale(0, "1")], { TotalAmt: 0, PrivateNote: "Voided" }), ctx)).toMatchObject({ charges: [], voided: true });
  });
});

describe("paymentToTransaction and creditMemoToTransaction", () => {
  const inv1 = charges(invoice("140", [sale(100, "1"), sale(50, "2")]));
  const inv2 = charges(invoice("141", [sale(80, "1")], { DueDate: "2026-03-15" }));
  const lite: ChargeLite[] = [...inv1, ...inv2].map((c) => ({ ...c }));

  it("spreads a payment over several invoices in apply order, rest is credit, picks pass allocateExplicit", () => {
    const r = paymentToTransaction(payment("200", [["140", 120], ["141", 80]], 230), { ...ctx, charges: lite });
    if ("held" in r) throw new Error("held");
    expect(r.tx).toMatchObject({ entity: "Payment", amountCents: 23000, method: "check", reference: "1201", memberId: "m-avery", intentId: qboIntentId(REALM, "Payment", "200") });
    expect(r.picks).toEqual([
      { chargeKey: inv1[0]!.key, cents: 10000 },
      { chargeKey: inv1[1]!.key, cents: 2000 },
      { chargeKey: inv2[0]!.key, cents: 8000 },
    ]);
    expect(r.unappliedCents).toBe(3000);
    const ex = allocateExplicit({
      amountCents: r.tx.amountCents,
      picks: r.picks.map((p) => ({ chargeId: p.chargeKey, cents: p.cents })),
      charges: lite.map((c) => ({ id: c.key, fundId: c.fundId, remainingCents: c.amountCents, dueDate: c.dueDate })),
      operatingFundId: OP,
    });
    expect(ex.errors).toEqual([]);
    expect(ex.creditCents).toBe(3000);
    expect(ex.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(23000);
  });

  it("a credit memo it applies pays first, cash the rest", () => {
    const r = paymentToTransaction(payment("201", [["140", 150], ["300", 40, "CreditMemo"]], 110), { ...ctx, charges: lite });
    if ("held" in r) throw new Error("held");
    expect(r.creditMemoPicks).toEqual([{ creditMemoKey: mirrorKey(REALM, "CreditMemo", "300"), picks: [{ chargeKey: inv1[0]!.key, cents: 4000 }] }]);
    expect(r.picks).toEqual([
      { chargeKey: inv1[0]!.key, cents: 6000 },
      { chargeKey: inv1[1]!.key, cents: 5000 },
    ]);
    expect(r.unappliedCents).toBe(0);
  });

  it("a credit memo is a credit_memo transaction held whole as credit; held like invoices", () => {
    const r = creditMemoToTransaction(creditMemo("300", 40), ctx);
    expect(r).toMatchObject({ tx: { method: "credit_memo", amountCents: 4000, reference: "CM300" }, picks: [], unappliedCents: 4000 });
    expect(creditMemoToTransaction(creditMemo("301", 40, { CustomerRef: { value: "60" } }), ctx)).toEqual({ held: "customer_unmatched" });
    expect(paymentToTransaction(payment("202", [], 10, { TxnDate: "2025-06-01" }), ctx)).toEqual({ held: "before_cutover" });
  });
});

describe("planUpserts", () => {
  const inv = invoice("150", [sale(100, "1"), sale(50, "2")]);
  const pay = payment("250", [["150", 120]], 120);

  it("creates, then a second identical run plans nothing", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    expect(a.plan.creates.charges).toHaveLength(2);
    expect(a.plan.creates.transactions).toHaveLength(1);
    expect(a.plan.reallocations).toHaveLength(1);
    expect(a.plan.reallocations[0]!.book!.seq).toBe(1);
    expect(a.plan.reallocations[0]!.book!.lines.map((l) => [l.kind, l.fundId, l.cents])).toEqual([
      ["payment", OP, 10000],
      ["payment", RES, 2000],
    ]);
    checkInvariants(a.state);
    const b = run(a.state, { invoices: [inv], payments: [pay] });
    expect(planIsEmpty(b.plan)).toBe(true);
    // A full re-list with newer stamps but the same content writes nothing either.
    const c = run(a.state, { invoices: [{ ...inv, MetaData: { LastUpdatedTime: stamp(9) } }], payments: [{ ...pay, MetaData: { LastUpdatedTime: stamp(9) } }] });
    expect(planIsEmpty(c.plan)).toBe(true);
  });

  it("skips an update that is not newer", () => {
    const a = run(EMPTY, { invoices: [{ ...inv, MetaData: { LastUpdatedTime: stamp(5) } }] });
    const older = { ...inv, Line: [sale(999, "1")], TotalAmt: 999, MetaData: { LastUpdatedTime: stamp(4) } };
    const b = run(a.state, { invoices: [older] });
    expect(planIsEmpty(b.plan)).toBe(true);
    expect(b.plan.skipped).toEqual([mirrorKey(REALM, "Invoice", "150")]);
  });

  it("a voided invoice cancels its charges and its payment becomes credit", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    const voided = { ...inv, Line: [], TotalAmt: 0, PrivateNote: "Voided", SyncToken: "1", MetaData: { LastUpdatedTime: stamp(2) } };
    const b = run(a.state, { invoices: [voided] });
    expect(b.plan.voids.charges.map((v) => v.reason)).toEqual(["Voided in QuickBooks", "Voided in QuickBooks"]);
    const r = b.plan.reallocations[0]!;
    expect(r.reverse!.refundRef).toBe(`${mirrorKey(REALM, "Payment", "250")}:v1`);
    expect(r.reverse!.lines.every((l) => l.kind === "refund" && l.cents < 0)).toBe(true);
    expect(r.book!.lines.map((l) => [l.kind, l.cents])).toEqual([["credit", 12000]]);
    checkInvariants(b.state);
    expect(planIsEmpty(run(b.state, { invoices: [voided], payments: [pay] }).plan)).toBe(true);
  });

  it("an edited payment is reversed and booked again under the next version", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    const edited = payment("250", [["150", 150]], 150, { SyncToken: "1", MetaData: { LastUpdatedTime: stamp(3) } });
    const b = run(a.state, { payments: [edited] });
    expect(b.plan.updates.transactions).toHaveLength(1);
    const r = b.plan.reallocations[0]!;
    expect(r.reverse!.seq).toBe(1);
    expect(r.book!.seq).toBe(2);
    expect(r.book!.lines.map((l) => l.cents)).toEqual([10000, 5000]);
    checkInvariants(b.state);
    const keys = [...a.plan.reallocations, ...b.plan.reallocations].flatMap((x) => [...(x.reverse?.lines ?? []), ...(x.book?.lines ?? [])].map((l) => l.dedupeKey));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("a deleted payment reverses all its rows; a deleted invoice cancels its charges", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    const b = run(a.state, { payments: [{ Id: "250", status: "Deleted" } as QboPayment] });
    expect(b.plan.voids.transactions).toEqual([expect.objectContaining({ state: "deleted", reason: "Deleted in QuickBooks" })]);
    expect(b.plan.reallocations[0]!.book).toBeNull();
    checkInvariants(b.state);
    const c = run(b.state, {}, [mirrorKey(REALM, "Invoice", "150")]);
    expect(c.plan.voids.charges.map((v) => v.reason)).toEqual(["Deleted in QuickBooks", "Deleted in QuickBooks"]);
    checkInvariants(c.state);
  });

  it("an invoice re-split between funds rebooks the payments on it", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    const moved = invoice("150", [sale(100, "1", "5000"), sale(50, "2")], { SyncToken: "1", MetaData: { LastUpdatedTime: stamp(2) } });
    const b = run(a.state, { invoices: [moved] });
    expect(b.plan.voids.charges.map((v) => v.reason)).toEqual(["Changed in QuickBooks"]);
    expect(b.plan.reallocations).toHaveLength(1);
    expect(b.plan.reallocations[0]!.book!.lines.map((l) => [l.fundId, l.cents])).toEqual([[RES, 12000]]);
    checkInvariants(b.state);
  });

  it("an invoice cut below what is paid rebooks; the overflow is credit", () => {
    const a = run(EMPTY, { invoices: [inv], payments: [pay] });
    const cut = invoice("150", [sale(100, "1")], { SyncToken: "1", MetaData: { LastUpdatedTime: stamp(2) } });
    const b = run(a.state, { invoices: [cut] });
    expect(b.plan.reallocations[0]!.book!.lines.map((l) => [l.kind, l.cents])).toEqual([
      ["credit", 2000],
      ["payment", 10000],
    ]);
    checkInvariants(b.state);
  });

  it("holds invoices and payments of an unmatched customer until matched, then mirrors them", () => {
    const i = invoice("160", [sale(60, "1")], { CustomerRef: { value: "60" } });
    const p = payment("260", [["160", 60]], 60, { CustomerRef: { value: "60" } });
    const a = run(EMPTY, { invoices: [i], payments: [p] });
    expect(planIsEmpty(a.plan)).toBe(true);
    expect(a.plan.held.map((h) => h.reason).sort()).toEqual(["customer_unmatched", "customer_unmatched"]);
    const matched: MirrorCtx = { ...ctx, customers: { ...ctx.customers, "60": { memberId: "m-casey", unitId: "u-103", status: "confirmed" } } };
    const b = run(a.state, { invoices: [i], payments: [p] }, [], matched);
    expect(b.plan.creates.charges).toHaveLength(1);
    expect(b.plan.creates.transactions).toHaveLength(1);
    checkInvariants(b.state);
    expect(planIsEmpty(run(b.state, { invoices: [i], payments: [p] }, [], matched).plan)).toBe(true);
  });

  it("a payment for an invoice not mirrored is held", () => {
    const a = run(EMPTY, { payments: [payment("270", [["999", 10]], 10)] });
    expect(a.plan.held).toEqual([{ key: mirrorKey(REALM, "Payment", "270"), reason: "invoice_not_mirrored" }]);
    expect(planIsEmpty(a.plan)).toBe(true);
  });

  it("credit memo applied through a payment: credit_applied rows on the credit memo, netting to zero", () => {
    const cm = creditMemo("300", 40);
    const p = payment("280", [["150", 150], ["300", 40, "CreditMemo"]], 110);
    const a = run(EMPTY, { invoices: [inv], creditMemos: [cm], payments: [p] });
    const via = a.plan.reallocations.find((r) => r.unitKey.includes(":via:"))!;
    expect(via.transactionKey).toBe(mirrorKey(REALM, "CreditMemo", "300"));
    expect(via.book!.lines.every((l) => l.kind === "credit_applied")).toBe(true);
    expect(via.book!.lines.reduce((s, l) => s + l.cents, 0)).toBe(0);
    checkInvariants(a.state);
    const { byCharge, credit } = sums(a.state);
    expect(byCharge.get(mirrorKey(REALM, "Invoice", "150", OP))).toBe(10000);
    expect(byCharge.get(mirrorKey(REALM, "Invoice", "150", RES))).toBe(5000);
    expect(credit.get(mirrorKey(REALM, "CreditMemo", "300"))).toBe(0);
    expect(planIsEmpty(run(a.state, { invoices: [inv], creditMemos: [cm], payments: [p] }).plan)).toBe(true);
    // Voiding the credit memo takes its application back; the payment's cash is spread again in apply order.
    const b = run(a.state, { creditMemos: [{ ...cm, TotalAmt: 0, PrivateNote: "Voided", MetaData: { LastUpdatedTime: stamp(2) } }] });
    checkInvariants(b.state);
    expect(sums(b.state).byCharge.get(mirrorKey(REALM, "Invoice", "150", OP))).toBe(10000);
    expect(sums(b.state).byCharge.get(mirrorKey(REALM, "Invoice", "150", RES))).toBe(1000);
    const viaUnit = b.state.units.find((u) => u.key === via.unitKey)!;
    expect(viaUnit.lines).toEqual([]);
    const rev = b.plan.reallocations.find((r) => r.unitKey === via.unitKey)!.reverse!;
    expect(rev.lines.every((l) => l.kind === "credit_applied")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Property-style: a seeded QuickBooks company changing at random.
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(seed: number, steps: number) {
  const r = mulberry32(seed);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const amt = (max: number) => (1 + Math.floor(r() * max)) / 100;
  let clock = 0;
  let nextId = 1000;
  let c: MirrorCtx = { ...ctx, customers: { ...ctx.customers } };
  const invoices = new Map<string, QboInvoice>();
  const payments = new Map<string, QboPayment>();
  const memos = new Map<string, QboCreditMemo>();
  const bump = <T extends { SyncToken?: string; MetaData?: { LastUpdatedTime?: string } }>(o: T): T => ({
    ...o,
    SyncToken: String(Number(o.SyncToken ?? 0) + 1),
    MetaData: { LastUpdatedTime: stamp(++clock) },
  });
  const customer = () => pick(["58", "59", "60"]);
  const randomLines = (): QboLine[] => {
    const n = 1 + Math.floor(r() * 3);
    const lines: QboLine[] = [];
    for (let i = 0; i < n; i++) lines.push(sale(amt(40000), pick(["1", "2", "3", "99", undefined]), pick([undefined, undefined, "5000", "5001", "777"])));
    if (r() < 0.2) lines.push({ DetailType: "DiscountLineDetail", Amount: amt(500), DiscountLineDetail: {} });
    return lines;
  };
  const totalOf = (lines: QboLine[]) =>
    Math.max(0, lines.reduce((s, l) => s + (l.DetailType === "DiscountLineDetail" ? -(l.Amount ?? 0) : l.Amount ?? 0), 0) + (r() < 0.2 ? amt(1000) : 0));
  const live = <T extends { TotalAmt?: number; PrivateNote?: string }>(m: Map<string, T>) => [...m.entries()].filter(([, o]) => !(o.TotalAmt === 0 && o.PrivateNote === "Voided"));

  let state = EMPTY;
  const plans: MirrorPlan[] = [];
  const pass = (batch: Parameters<typeof toDrafts>[0], deleted: string[]) => {
    const out = run(state, batch, deleted, c);
    plans.push(out.plan);
    state = out.state;
    checkInvariants(state);
  };
  const everything = () => ({ invoices: [...invoices.values()], payments: [...payments.values()], creditMemos: [...memos.values()] });

  for (let s = 0; s < steps; s++) {
    const changed = { invoices: [] as QboInvoice[], payments: [] as QboPayment[], creditMemos: [] as QboCreditMemo[] };
    const deleted: string[] = [];
    const ops = 1 + Math.floor(r() * 3);
    for (let o = 0; o < ops; o++) {
      const roll = r();
      if (roll < 0.25 || !invoices.size) {
        const lines = randomLines();
        const i = bump(invoice(String(nextId++), lines, { CustomerRef: { value: customer() }, TotalAmt: totalOf(lines), DueDate: `2026-0${1 + Math.floor(r() * 9)}-15`, SyncToken: "-1" }));
        invoices.set(i.Id, i);
        changed.invoices.push(i);
      } else if (roll < 0.5) {
        const cust = customer();
        const mine = live(invoices).filter(([, i]) => i.CustomerRef.value === cust);
        const apps: Array<[string, number, ("Invoice" | "CreditMemo")?]> = [];
        for (const [id, i] of mine.slice(0, 1 + Math.floor(r() * 2))) apps.push([id, Math.round(r() * 1.2 * (i.TotalAmt ?? 0) * 100) / 100]);
        const cms = live(memos).filter(([, m]) => m.CustomerRef.value === cust);
        let cmTotal = 0;
        if (cms.length && r() < 0.5) {
          const [id, m] = pick(cms);
          const use = Math.round(r() * (m.TotalAmt ?? 0) * 100) / 100;
          apps.push([id, use, "CreditMemo"]);
          cmTotal = use;
        }
        const invTotal = apps.filter((a) => a[2] !== "CreditMemo").reduce((x, a) => x + a[1], 0);
        const total = Math.max(0, Math.round((invTotal - cmTotal + (r() < 0.3 ? amt(5000) : 0)) * 100) / 100);
        const p = bump(payment(String(nextId++), apps, total, { CustomerRef: { value: cust }, TxnDate: `2026-0${1 + Math.floor(r() * 9)}-10`, SyncToken: "-1" }));
        payments.set(p.Id, p);
        changed.payments.push(p);
      } else if (roll < 0.6) {
        const m = bump(creditMemo(String(nextId++), amt(20000), { CustomerRef: { value: customer() }, SyncToken: "-1" }));
        memos.set(m.Id, m);
        changed.creditMemos.push(m);
      } else if (roll < 0.7 && payments.size) {
        const [id, p] = pick([...payments.entries()]);
        const lines = (p.Line ?? []).map((l) => ({ ...l, Amount: Math.round((l.Amount ?? 0) * r() * 1.3 * 100) / 100 }));
        const e = bump({ ...p, Line: lines, TotalAmt: Math.round((p.TotalAmt ?? 0) * (0.5 + r()) * 100) / 100 });
        payments.set(id, e);
        changed.payments.push(e);
      } else if (roll < 0.8) {
        const [id, i] = pick([...invoices.entries()]);
        const lines = randomLines();
        const e = bump({ ...i, Line: lines, TotalAmt: totalOf(lines) });
        invoices.set(id, e);
        changed.invoices.push(e);
      } else if (roll < 0.86) {
        const [id, i] = pick([...invoices.entries()]);
        const e = bump({ ...i, Line: [], TotalAmt: 0, PrivateNote: "Voided" });
        invoices.set(id, e);
        changed.invoices.push(e);
      } else if (roll < 0.9 && payments.size) {
        const [id, p] = pick([...payments.entries()]);
        const e = bump({ ...p, Line: [], TotalAmt: 0, PrivateNote: "Voided" });
        payments.set(id, e);
        changed.payments.push(e);
      } else if (roll < 0.95) {
        const kind = pick(["Invoice", "Payment", "CreditMemo"] as const);
        const m = kind === "Invoice" ? invoices : kind === "Payment" ? payments : memos;
        if (!m.size) continue;
        const [id] = pick([...m.entries()]);
        m.delete(id);
        deleted.push(mirrorKey(REALM, kind, id));
      } else {
        c = { ...c, customers: { ...c.customers, "60": { memberId: "m-casey", unitId: "u-103", status: "confirmed" } } };
      }
    }
    // The change set (CDC), then a full re-list (reconcile), then the same again: nothing.
    pass(changed, deleted);
    pass(everything(), []);
    const again = run(state, everything(), [], c).plan;
    expect(planIsEmpty(again), `seed ${seed} step ${s}: second identical run`).toBe(true);
  }
  return plans;
}

describe("property: a changing QuickBooks company", () => {
  for (const seed of [1, 2, 3, 7, 11, 42, 99, 2026]) {
    it(`seed ${seed}: allocations sum to each net, charges never overpaid, replays plan nothing, keys never repeat`, () => {
      const plans = simulate(seed, 40);
      const keys = plans.flatMap((p) => p.reallocations.flatMap((x) => [...(x.reverse?.lines ?? []), ...(x.book?.lines ?? [])].map((l) => l.dedupeKey)));
      expect(new Set(keys).size).toBe(keys.length);
      const refs = plans.flatMap((p) => p.reallocations.flatMap((x) => (x.reverse ? [x.reverse.refundRef] : [])));
      expect(new Set(refs).size).toBe(refs.length);
      expect(refs.length, "the run reversed something").toBeGreaterThan(0);
      expect(keys.some((k) => k.includes(":via:")), "a credit memo was applied").toBe(true);
      for (const p of plans) for (const x of p.reallocations) for (const l of x.reverse?.lines ?? []) expect(l.dedupeKey.startsWith(`${qboBookingRef(x.unitKey, x.reverse!.seq)}:rev:`)).toBe(true);
    });
  }
});

describe("beside our rows (docs/spec-quickbooks-push.md §4.2)", () => {
  /** Our charge, written to QuickBooks as invoice `qboId`: keyed like a copied one, origin app. */
  const ourCharge = (qboId: string, amount: number) => {
    const [draft] = charges(invoice(qboId, [sale(amount, "1")]));
    return { ...draft!, source: "schedule", origin: "app" as const, canceled: false, canceledBy: null };
  };

  it("our rows are never updated or voided, and QuickBooks' copy of them is skipped", () => {
    const mine = ourCharge("900", 200);
    const payDraft = toDrafts({ payments: [payment("950", [], 200)] }, ctx).drafts[0]!;
    const state: MirrorState = { charges: [mine], transactions: [{ draft: payDraft as TxDraft, state: "live", origin: "app" }], units: [] };
    const changed = run(state, {
      invoices: [invoice("900", [sale(150, "1")], { MetaData: { LastUpdatedTime: stamp(9) } })],
      payments: [payment("950", [], 180, { MetaData: { LastUpdatedTime: stamp(9) } })],
    });
    expect(planIsEmpty(changed.plan)).toBe(true);
    expect(changed.plan.skipped.sort()).toEqual([mirrorKey(REALM, "Invoice", "900"), mirrorKey(REALM, "Payment", "950")].sort());
    const gone = run(state, {}, [mirrorKey(REALM, "Invoice", "900"), mirrorKey(REALM, "Payment", "950")]);
    expect(planIsEmpty(gone.plan)).toBe(true);
    expect(gone.state.charges[0]!.canceled).toBe(false);
    expect(gone.state.transactions[0]!.state).toBe("live");
  });

  it("our payment counts on a copied charge", () => {
    const inv = invoice("150", [sale(100, "1"), sale(50, "2")]);
    const a = run(EMPTY, { invoices: [inv] });
    const opKey = mirrorKey(REALM, "Invoice", "150", OP);
    const withOurs: MirrorState = { ...a.state, appAllocations: [{ chargeKey: opKey, cents: 6000 }] };
    const b = run(withOurs, { payments: [payment("250", [["150", 90]], 90)] });
    const lines = b.plan.reallocations[0]!.book!.lines.map((l) => [l.kind, l.fundId, l.cents]);
    expect(lines).toEqual([
      ["payment", OP, 4000],
      ["payment", RES, 5000],
    ]);
    expect(b.plan.appOverpaid).toEqual([]);
    // Without ours, the same payment would put more on Operating.
    const c = run(a.state, { payments: [payment("250", [["150", 90]], 90)] });
    expect(c.plan.reallocations[0]!.book!.lines.find((l) => l.fundId === OP)!.cents).toBeGreaterThan(4000);
    expect(planIsEmpty(run(b.state, { payments: [payment("250", [["150", 90]], 90)] }).plan)).toBe(true);
  });

  it("an invoice cut below what was paid through us: the extra stays on our payment and is listed", () => {
    const inv = invoice("150", [sale(100, "1")]);
    const a = run(EMPTY, { invoices: [inv], payments: [payment("250", [["150", 30]], 30)] });
    const key = mirrorKey(REALM, "Invoice", "150", OP);
    const cut = run({ ...a.state, appAllocations: [{ chargeKey: key, cents: 9000 }] }, { invoices: [{ ...inv, Line: [sale(80, "1")], TotalAmt: 80, MetaData: { LastUpdatedTime: stamp(5) } }] });
    expect(cut.plan.appOverpaid).toEqual([{ chargeKey: key, cents: 1000 }]);
    // QuickBooks' own payment gives way: what is left of the invoice after ours is nothing, so it becomes credit.
    expect(cut.plan.reallocations[0]!.book!.lines.map((l) => [l.kind, l.cents])).toEqual([["credit", 3000]]);
  });

  it("a copied payment on our invoice resolves to our charge by its qbo_id", () => {
    const mine = ourCharge("900", 200);
    const state: MirrorState = { charges: [mine], transactions: [], units: [] };
    const r = run(state, { payments: [payment("260", [["900", 120]], 120)] });
    expect(r.plan.held).toEqual([]);
    expect(r.plan.creates.transactions).toHaveLength(1);
    expect(r.plan.reallocations[0]!.book!.lines.map((l) => [l.kind, l.chargeKey, l.cents])).toEqual([["payment", mine.key, 12000]]);
    expect(r.plan.updates.charges).toEqual([]);
  });
});
