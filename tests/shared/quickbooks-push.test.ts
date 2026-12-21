/**
 * What HOA Connect writes to QuickBooks (core/shared/quickbooks/push.ts;
 * docs/spec-quickbooks-push.md §3.2–§3.4, §4.4, §4.5). Each row of §3.2, each
 * rule under it, the order, each wait, and the law: applying the intents and
 * planning again plans nothing, for every kind.
 */
import { describe, expect, it } from "vitest";
import {
  KIND_ORDER,
  hashOf,
  planPush,
  requestIdOf,
  withPlanned,
  type AccountMapRow,
  type OurAllocation,
  type OurCharge,
  type OurPayout,
  type OurTransaction,
  type OutboxLite,
  type PushKind,
  type PushPlan,
  type PushState,
  type QboInvoiceWrite,
  type QboJournalWrite,
  type QboPaymentWrite,
  type QboTransferWrite,
} from "#core/shared/quickbooks/push";

const OP = "op";
const RES = "res";
const FROM = "2027-01-01";

const accounts: AccountMapRow[] = [
  { role: "item", fundId: OP, requestType: null, qboId: "I-OP" },
  { role: "item", fundId: RES, requestType: null, qboId: "I-RES" },
  { role: "item", fundId: OP, requestType: "late_fee", qboId: "I-LATE" },
  { role: "credit_item", fundId: null, requestType: null, qboId: "CI" },
  { role: "receivable", fundId: null, requestType: null, qboId: "AR" },
  { role: "clearing", fundId: null, requestType: null, qboId: "CLR" },
  { role: "fee", fundId: null, requestType: null, qboId: "FEE" },
  { role: "bank", fundId: OP, requestType: null, qboId: "BK-OP" },
  { role: "bank", fundId: RES, requestType: null, qboId: "BK-RES" },
  { role: "class", fundId: OP, requestType: null, qboId: "CL-OP" },
  { role: "class", fundId: RES, requestType: null, qboId: "CL-RES" },
];

const charge = (id: string, over: Partial<OurCharge> = {}): OurCharge => ({
  id,
  memberId: "m1",
  unitId: "u1",
  unitName: "4B",
  fundId: null,
  requestType: "monthly_dues",
  title: "February dues",
  cents: 35000,
  day: "2027-02-01",
  due: "2027-02-15",
  status: "active",
  ...over,
});
const tx = (id: string, over: Partial<OurTransaction> = {}): OurTransaction => ({
  id,
  memberId: "m1",
  unitId: "u1",
  unitName: "4B",
  method: null,
  status: "succeeded",
  cents: 35000,
  netCents: 33950,
  day: "2027-02-10",
  livemode: false,
  intentId: `pi_${id}`,
  ...over,
});
let allocSeq = 0;
const alloc = (transactionId: string, chargeId: string | null, cents: number, over: Partial<OurAllocation> = {}): OurAllocation => ({
  id: `a${++allocSeq}`,
  transactionId,
  chargeId,
  kind: chargeId ? "payment" : "credit",
  cents,
  day: "2027-02-10",
  ...over,
});

function base(over: Partial<PushState> = {}): PushState {
  return {
    link: { realm: "9130", mode: "app_leads", offlineRecorder: "app", pushFrom: FROM, environment: "sandbox", tracking: null },
    operatingFundId: OP,
    fundNames: { [OP]: "Operating", [RES]: "Reserve" },
    charges: [],
    transactions: [],
    allocations: [],
    payouts: [],
    transfers: [],
    customers: [
      { qboCustomerId: "58", unitId: "u1", memberId: "m1", status: "confirmed" },
      { qboCustomerId: "59", unitId: "u2", memberId: "m2", status: "confirmed" },
    ],
    accounts,
    outbox: [],
    holds: [],
    ...over,
  };
}
const C = (s: PushState): PushState => ({ ...s, link: { ...s.link, mode: "quickbooks_leads" } });

/** The writer, in short: store the plan, then QuickBooks answers every row. */
function sendAll(outbox: OutboxLite[]): OutboxLite[] {
  return outbox.map((r) =>
    !r.dedupeKey.startsWith("wait:") && r.status === "waiting" ? { ...r, status: "sent" as const, qboId: r.qboId ?? `Q-${r.dedupeKey}` } : r,
  );
}
function step(s: PushState, send = true): { plan: PushPlan; state: PushState } {
  const plan = planPush(s);
  const stored = withPlanned(s.outbox, plan);
  return { plan, state: { ...s, outbox: send ? sendAll(stored) : stored } };
}
const keys = (p: PushPlan) => p.intents.map((i) => i.dedupeKey);
const only = <T>(p: PushPlan, kind: PushKind) => p.intents.filter((i) => i.kind === kind).map((i) => i.record as T);
const expectLaw = (s: PushState) => {
  const again = planPush(s);
  expect(again.intents.map((i) => i.dedupeKey), "plan, apply, plan = nothing").toEqual([]);
  expect(again.notNeeded).toEqual([]);
};
/** Store the plan (nothing answered yet) and plan again. */
const law = (s: PushState) => expectLaw(step(s, false).state);

describe("§3.2 charges, setup B", () => {
  it("an active charge dated on or after push_from is one invoice, never emailed, with the fund's item, class and location", () => {
    const s = base({ charges: [charge("8f3a0c12-d4e5-4f00-9a11-222233334444")], link: { ...base().link, tracking: { classes: true } } });
    const p = planPush(s);
    expect(keys(p)).toEqual(["inv:8f3a0c12-d4e5-4f00-9a11-222233334444:58"]);
    const inv = p.intents[0]!;
    const r = inv.record as QboInvoiceWrite;
    expect(r).toMatchObject({ entity: "Invoice", customerId: "58", day: "2027-02-01", due: "2027-02-15", docNumber: "HC-8f3a0c12d4e5", classId: "CL-OP" });
    expect(r.lines).toEqual([{ itemId: "I-OP", cents: 35000, description: "February dues", classId: "CL-OP" }]);
    expect(r.note).toBe("HOA Connect hc:8f3a0c12-d4e5-4f00-9a11-222233334444");
    expect(inv.label).toBe("February dues, Unit 4B");
    expect(inv.requestId).toBe(requestIdOf(inv.dedupeKey));
    expect(inv.requestId).toHaveLength(40);
    expect(inv.hash).toBe(hashOf(inv.record));
    law(s);
  });

  it("the item follows fund and charge type, then fund, then any", () => {
    const s = base({ charges: [charge("c1", { fundId: RES }), charge("c2", { requestType: "late_fee" }), charge("c3", { fundId: "other" })] });
    const items = only<QboInvoiceWrite>(planPush({ ...s, accounts: [...accounts, { role: "item", fundId: null, requestType: null, qboId: "I-ANY" }] }), "invoice").map((r) => r.lines[0]!.itemId);
    expect(items).toEqual(["I-RES", "I-LATE", "I-ANY"]);
  });

  it("nothing before push_from, nothing in draft, nothing copied from QuickBooks, nothing without push_from", () => {
    expect(planPush(base({ charges: [charge("c1", { day: "2026-12-31" })] })).intents).toEqual([]);
    expect(planPush(base({ charges: [charge("c1", { status: "draft" })] })).intents).toEqual([]);
    expect(planPush(base({ charges: [charge("c1", { source: "quickbooks", qboId: "130" })] })).intents).toEqual([]);
    const off = base({ charges: [charge("c1")] });
    expect(planPush({ ...off, link: { ...off.link, pushFrom: null } })).toEqual({ intents: [], waits: [], notNeeded: [] });
  });

  it("C: no invoice and no credit of ours", () => {
    const s = C(base({ charges: [charge("c1")], transactions: [tx("cr", { method: "credit_memo", intentId: "credit_ap1" })], allocations: [alloc("cr", null, 2500)] }));
    expect(planPush(s).intents).toEqual([]);
  });

  it("amount, due date or title changed: an update of that invoice; changed back: another", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = { ...s, charges: [charge("c1", { cents: 30000 })] };
    let p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey.slice(0, 8), i.target])).toEqual([["invoice_update", "invu:c1:", "inv:c1:58"]]);
    expect((p.intents[0]!.record as QboInvoiceWrite).lines[0]!.cents).toBe(30000);
    expect(p.intents[0]!.dedupeKey).toBe(`invu:c1:${p.intents[0]!.hash.slice(0, 12)}`);
    s = step(s).state;
    expectLaw(s);
    for (const over of [{ due: "2027-03-01" }, { title: "Feb dues" }, { cents: 35000 }, { cents: 30000 }]) {
      s = { ...s, charges: [charge("c1", { cents: 30000, ...over })] };
      p = planPush(s);
      if (over.cents === 30000 && !("due" in over)) {
        // Back to a record written before: a fresh key all the same.
        expect(p.intents).toHaveLength(1);
        expect(p.intents[0]!.dedupeKey).toMatch(/^invu:c1:[0-9a-f]{12}:\d+$/);
      } else expect(p.intents.map((i) => i.kind)).toEqual(["invoice_update"]);
      s = step(s).state;
      expectLaw(s);
    }
  });

  it("changed before the invoice was sent: no update, the invoice is sent as it is now", () => {
    let s = step(base({ charges: [charge("c1")] }), false).state;
    s = { ...s, charges: [charge("c1", { cents: 30000 })] };
    expectLaw(s);
    // As the phase does: planned again without the row about to be sent.
    const again = planPush({ ...s, outbox: [] });
    expect(again.intents.map((i) => [i.dedupeKey, i.cents])).toEqual([["inv:c1:58", 30000]]);
    // Refused by QuickBooks: still no update of an invoice that does not exist.
    expectLaw({ ...s, outbox: s.outbox.map((r) => ({ ...r, status: "needs_person" as const })) });
  });

  it("a lost invoice is settled before an update is written over it", () => {
    const s = step(base({ charges: [charge("c1")] }), false).state;
    const lost = { ...s, charges: [charge("c1", { cents: 30000 })], outbox: s.outbox.map((r) => ({ ...r, status: "unknown" as const })) };
    expect(planPush(lost).intents).toEqual([]);
    const adopted = { ...lost, outbox: sendAll(lost.outbox.map((r) => ({ ...r, status: "waiting" as const }))) };
    expect(keys(planPush(adopted))).toEqual([expect.stringMatching(/^invu:c1:/)]);
  });

  it("an update not sent yet is dropped when the charge changes again; the newest is planned the same without its row", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, charges: [charge("c1", { cents: 30000 })] }, false).state;
    const first = s.outbox.at(-1)!.dedupeKey;
    s = { ...s, charges: [charge("c1", { cents: 25000 })] };
    const p = planPush(s);
    expect(p.notNeeded).toEqual([first]);
    expect(p.intents.map((i) => [i.kind, i.cents])).toEqual([["invoice_update", 25000]]);
    s = step(s, false).state;
    expectLaw(s);
    // Back to the first change: a fresh key, planned the same without the row about to be sent.
    s = step({ ...s, charges: [charge("c1", { cents: 30000 })] }, false).state;
    const due = s.outbox.find((r) => r.kind === "invoice_update" && r.status === "waiting")!;
    expect(due.dedupeKey).toBe(`${first}:2`);
    expect(keys(planPush({ ...s, outbox: s.outbox.filter((r) => r !== due) }))).toEqual([due.dedupeKey]);
    // Back to what QuickBooks has: nothing to send.
    s = step({ ...s, charges: [charge("c1")] }, false).state;
    expect(s.outbox.filter((r) => r.status === "waiting")).toEqual([]);
    expectLaw(s);
  });

  it("an update whose answer was lost stays the latest until a later one is written", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, charges: [charge("c1", { cents: 30000 })] }, false).state;
    s = { ...s, outbox: s.outbox.map((r) => (r.kind === "invoice_update" ? { ...r, status: "unknown" as const } : r)), charges: [charge("c1")] };
    // QuickBooks may hold 300.00: back to 350.00 is an update.
    expect(planPush(s).intents.map((i) => [i.kind, i.cents])).toEqual([["invoice_update", 35000]]);
    s = step(s).state;
    expect(planPush(s).notNeeded).toHaveLength(1);
    expectLaw(step(s).state);
  });

  it("moved away and back before anything was sent: the first household still gets its invoice", () => {
    let s = step(base({ charges: [charge("c1")] }), false).state;
    s = step({ ...s, charges: [charge("c1", { unitId: "u2", memberId: "m2" })] }, false).state;
    s = step({ ...s, charges: [charge("c1")] }, false).state;
    expect(s.outbox.filter((r) => r.status === "waiting").map((r) => r.dedupeKey)).toEqual(["inv:c1:58:2"]);
    expectLaw(s);
  });

  it("canceled, withdrawn or waived in full with nothing paid: a void", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = { ...s, charges: [charge("c1", { status: "canceled" })] };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey, i.target])).toEqual([["invoice_void", "invv:c1:58", "inv:c1:58"]]);
    s = step(s).state;
    expectLaw(s);
  });

  it("canceled before the invoice was sent: the row is not needed, and nothing is voided", () => {
    const s = step(base({ charges: [charge("c1")] }), false).state;
    const p = planPush({ ...s, charges: [charge("c1", { status: "canceled" })] });
    expect(p.intents).toEqual([]);
    expect(p.notNeeded).toEqual(["inv:c1:58"]);
    expectLaw({ ...step({ ...s, charges: [charge("c1", { status: "canceled" })] }).state });
  });

  it("canceled after part was paid: the invoice is cut to what was paid", () => {
    let s = step(step(base({ charges: [charge("c1")], transactions: [tx("t1", { cents: 10000 })], allocations: [alloc("t1", "c1", 10000)] })).state).state;
    s = { ...s, charges: [charge("c1", { status: "canceled" })] };
    const p = planPush(s);
    expect(p.intents.map((i) => i.kind)).toEqual(["invoice_update"]);
    expect((p.intents[0]!.record as QboInvoiceWrite).lines[0]!.cents).toBe(10000);
    law(s);
  });

  it("paid, sent back, then waived: the invoice stays at what QuickBooks applied, and a credit memo takes the rest", () => {
    let s = step(step(base({ charges: [charge("c1")], transactions: [tx("t1")], allocations: [alloc("t1", "c1", 35000)] })).state).state;
    s = step({ ...s, allocations: [...s.allocations, alloc("t1", "c1", -35000, { kind: "refund", refundRef: "re_1" })] }).state;
    s = { ...s, charges: [charge("c1", { status: "canceled" })] };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey, i.cents])).toEqual([["credit", "crw:c1:1", 35000]]);
    expect(p.intents[0]!.record).toMatchObject({ entity: "CreditMemo", customerId: "58", itemId: "I-OP", cents: 35000, description: "Waived: February dues" });
    law(s);
  });

  it("moved away and back: a fresh invoice for the first household", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, charges: [charge("c1", { unitId: "u2", memberId: "m2" })] }).state;
    s = { ...s, charges: [charge("c1")] };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey])).toEqual([
      ["invoice", "inv:c1:58:2"],
      ["invoice_void", "invv:c1:59"],
    ]);
    law(s);
  });

  it("moved to another household: void, then a new invoice", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = { ...s, charges: [charge("c1", { unitId: "u2", memberId: "m2", unitName: "5C" })] };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey])).toEqual([
      ["invoice", "inv:c1:59"],
      ["invoice_void", "invv:c1:58"],
    ]);
    law(s);
  });
});

describe("§3.2 payments", () => {
  const written = (s: PushState) => step(s).state;

  it("online, B: a payment to clearing, applied to our invoice by its QuickBooks id", () => {
    let s = written(base({ charges: [charge("c1")] }));
    s = { ...s, transactions: [tx("t1")], allocations: [alloc("t1", "c1", 35000)] };
    const p = planPush(s);
    expect(keys(p)).toEqual(["pay:t1"]);
    expect(p.intents[0]!.record).toEqual({
      entity: "Payment",
      customerId: "58",
      day: "2027-02-10",
      cents: 35000,
      depositAccountId: "CLR",
      lines: [{ invoiceId: "Q-inv:c1:58", cents: 35000 }],
      reference: null,
      note: "HOA Connect hc:t1",
    });
    law(s);
  });

  it("online, C: applied to the copied invoice; two charges copied from one invoice are one line", () => {
    const s = C(
      base({
        charges: [
          charge("c1", { source: "quickbooks", qboId: "130", cents: 20000 }),
          charge("c2", { source: "quickbooks", qboId: "130", cents: 5000, fundId: RES }),
        ],
        transactions: [tx("t1", { cents: 25000 })],
        allocations: [alloc("t1", "c1", 20000), alloc("t1", "c2", 5000)],
      }),
    );
    const p = planPush(s);
    expect(only<QboPaymentWrite>(p, "payment")[0]!.lines).toEqual([{ invoiceId: "130", cents: 25000 }]);
    law(s);
  });

  it("Zelle, ACH, wire: to the bank of the fund it landed in, else Operating's", () => {
    const s = base({
      transactions: [tx("t1", { method: "ach", livemode: null, landedFundIds: [RES] }), tx("t2", { method: "wire", livemode: null }), tx("t3", { method: "other", livemode: null }), tx("t4", { method: "zelle", livemode: null, landedFundIds: [RES] })],
    });
    expect(only<QboPaymentWrite>(planPush(s), "payment").map((r) => r.depositAccountId)).toEqual(["BK-RES", "BK-OP", "BK-OP", "BK-RES"]);
  });

  it("a landed account with no mapping, or two, waits and names the funds: never Operating by default", () => {
    const zelle = (ids: string[]) => base({ transactions: [tx("t1", { method: "zelle", livemode: null, landedFundIds: ids })] });
    for (const ids of [["nope"], [OP, RES]]) {
      const p = planPush(zelle(ids));
      expect(only<QboPaymentWrite>(p, "payment")).toEqual([]);
      expect(p.waits.find((w) => w.reason === "account_missing")).toMatchObject({ role: "bank" });
    }
    // Two funds sharing the account, one mapped: that mapping is the account's.
    expect(only<QboPaymentWrite>(planPush(zelle(["nope", RES])), "payment")[0]!.depositAccountId).toBe("BK-RES");
  });

  it("check, cash, money order: to Undeposited Funds (QuickBooks' own when not chosen)", () => {
    const s = base({ transactions: [tx("t1", { method: "check", livemode: null, reference: "1201" }), tx("t2", { method: "cash", livemode: null }), tx("t3", { method: "money_order", livemode: null })] });
    expect(only<QboPaymentWrite>(planPush(s), "payment").map((r) => r.depositAccountId)).toEqual([null, null, null]);
    expect(only<QboPaymentWrite>(planPush(s), "payment")[0]!.reference).toBe("1201");
    const mapped = { ...s, accounts: [...accounts, { role: "undeposited" as const, fundId: null, requestType: null, qboId: "UF" }] };
    expect(only<QboPaymentWrite>(planPush(mapped), "payment").map((r) => r.depositAccountId)).toEqual(["UF", "UF", "UF"]);
  });

  it("offline payments are written only when HOA Connect records; online always", () => {
    const s = base({ transactions: [tx("t1", { method: "check", livemode: null }), tx("t2")] });
    const bk = { ...s, link: { ...s.link, offlineRecorder: "bookkeeper" as const } };
    expect(keys(planPush(bk))).toEqual(["pay:t2"]);
    expect(keys(planPush(C(bk)))).toEqual(["pay:t2"]);
    expect(keys(planPush(C(s)))).toEqual(["pay:t1", "pay:t2"]);
  });

  it("a payment with no household yet: nothing until it is assigned", () => {
    expect(planPush(base({ transactions: [tx("t1", { unidentified: true })] }))).toMatchObject({ intents: [], waits: [] });
    expect(planPush(base({ transactions: [tx("t1", { memberId: null, unitId: null })] }))).toMatchObject({ intents: [], waits: [] });
  });

  it("copied payments, failed ones, credits and those before push_from are never written as payments", () => {
    const s = base({
      transactions: [
        tx("t1", { intentId: "qbo_9130_Payment_250" }),
        tx("t2", { origin: "quickbooks" }),
        tx("t3", { status: "failed" }),
        tx("t4", { day: "2026-12-30" }),
        tx("t5", { status: "pending" }),
      ],
    });
    expect(planPush(s).intents).toEqual([]);
  });

  it("test money never reaches a real company, and real money never a sandbox", () => {
    const prod = (s: PushState): PushState => ({ ...s, link: { ...s.link, environment: "production" } });
    const s = base({ transactions: [tx("t1", { livemode: false }), tx("t2", { livemode: true }), tx("t3", { method: "check", livemode: null })] });
    expect(keys(planPush(s))).toEqual(["pay:t1", "pay:t3"]);
    expect(keys(planPush(prod(s)))).toEqual(["pay:t2", "pay:t3"]);
    expect(keys(planPush({ ...s, link: { ...s.link, environment: "demo" } }))).toEqual(["pay:t1", "pay:t3"]);
    const po: OurPayout = { id: "po1", cents: 1000, status: "paid", day: "2027-02-14", livemode: false, automatic: false, routed: false, items: null };
    expect(keys(planPush(prod(base({ payouts: [po] }))))).toEqual([]);
    expect(keys(planPush(base({ payouts: [po] })))).toEqual(["po:po1"]);
  });

  it("payments never change after writing", () => {
    let s = step(step(base({ charges: [charge("c1")], transactions: [tx("t1", { cents: 10000 })], allocations: [alloc("t1", "c1", 10000)] })).state).state;
    expect(s.outbox.find((r) => r.dedupeKey === "pay:t1")?.status).toBe("sent");
    s = { ...s, transactions: [tx("t1", { cents: 12000, reference: "x" })], allocations: [alloc("t1", "c1", 12000)] };
    expect(planPush(s).intents).toEqual([]);
  });

  it("the lines never apply more in all than the invoice's amount; the rest is unapplied", () => {
    // Paid 100, all sent back, then paid 350 again on the reopened charge: the invoice has 250 left in QuickBooks.
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, transactions: [tx("t1", { cents: 10000 })], allocations: [alloc("t1", "c1", 10000)] }).state;
    s = {
      ...s,
      transactions: [...s.transactions, tx("t2", { day: "2027-02-20" })],
      allocations: [...s.allocations, alloc("t1", "c1", -10000, { kind: "refund", refundRef: "re_1", day: "2027-02-12" }), alloc("t2", "c1", 35000, { day: "2027-02-20" })],
    };
    const p = planPush(s);
    const pay = only<QboPaymentWrite>(p, "payment")[0]!;
    expect(pay.cents).toBe(35000);
    expect(pay.lines).toEqual([{ invoiceId: "Q-inv:c1:58", cents: 25000 }]);
    law(s);
  });

  it("a charge from before push_from has no invoice of ours: its cents are unapplied, the note names it", () => {
    const s = base({
      charges: [charge("old", { day: "2026-12-01", title: "December dues" }), charge("c1")],
      transactions: [tx("t1", { cents: 45000 })],
      allocations: [alloc("t1", "old", 10000), alloc("t1", "c1", 35000)],
    });
    const st = step(step(s).state).state; // invoice sent, then the payment
    const pay = st.outbox.find((r) => r.dedupeKey === "pay:t1");
    expect(pay).toBeTruthy();
    const p = planPush({ ...step(s).state });
    const rec = only<QboPaymentWrite>(p, "payment")[0]!;
    expect(rec.lines).toEqual([{ invoiceId: "Q-inv:c1:58", cents: 35000 }]);
    expect(rec.note).toBe("HOA Connect hc:t1. Unapplied, for December dues");
  });

  it("refund, return, lost dispute or bounced check: a journal entry dated the day, receivable to the account it went to", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, transactions: [tx("t1"), tx("t2", { method: "check", livemode: null })], allocations: [alloc("t1", "c1", 35000), alloc("t2", null, 5000)] }).state;
    s = {
      ...s,
      accounts: [...accounts, { role: "undeposited", fundId: null, requestType: null, qboId: "UF" }],
      allocations: [
        ...s.allocations,
        alloc("t1", "c1", -10000, { kind: "refund", refundRef: "re_1", day: "2027-02-20" }),
        alloc("t1", "c1", -5000, { kind: "refund", refundRef: "re_2", day: "2027-02-22" }),
        alloc("t2", null, -5000, { kind: "refund", refundRef: "bounce", day: "2027-02-25" }),
      ],
    };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.dedupeKey, i.cents, i.day])).toEqual([
      ["back:t1:re_1", 10000, "2027-02-20"],
      ["back:t1:re_2", 5000, "2027-02-22"],
      ["back:t2:bounce", 5000, "2027-02-25"],
    ]);
    const je = only<QboJournalWrite>(p, "money_back")[0]!;
    expect(je.lines).toEqual([
      { posting: "debit", accountId: "AR", cents: 10000, description: "Money sent back", customerId: "58" },
      { posting: "credit", accountId: "CLR", cents: 10000, description: "Money sent back" },
    ]);
    expect(only<QboJournalWrite>(p, "money_back")[2]!.lines[1]!.accountId).toBe("UF");
    law(s);
  });

  it("money back of a Zelle comes out of the account the payment was written to, not one its bank line showed later", () => {
    const zelle = (over: Partial<OurTransaction>) => tx("t1", { method: "zelle", livemode: null, landedFundIds: [RES], landedBeforeBankFundIds: [], ...over });
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, transactions: [zelle({ landedFundIds: [], landedBeforeBankFundIds: undefined })], allocations: [alloc("t1", "c1", 35000)] }).state;
    expect(s.outbox.find((r) => r.dedupeKey === "pay:t1")?.status).toBe("sent");
    const sentAt = "2027-02-10T15:00:00.000Z";
    const back = (bankSeenAt: string) => {
      const p = planPush({
        ...s,
        outbox: s.outbox.map((r) => (r.dedupeKey === "pay:t1" ? { ...r, sentAt } : r)),
        transactions: [zelle({ bankSeenAt })],
        allocations: [...s.allocations, alloc("t1", "c1", -35000, { kind: "refund", refundRef: "return", day: "2027-02-20" })],
      });
      return only<QboJournalWrite>(p, "money_back")[0]!.lines[1]!.accountId;
    };
    expect(back("2027-02-12T09:00:00.000Z")).toBe("BK-OP"); // matched after it was written
    expect(back("2027-02-10T09:00:00.000Z")).toBe("BK-RES"); // matched before
  });

  it("money back waiting on a bank account names the fund", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = step({ ...s, transactions: [tx("t1", { method: "zelle", livemode: null, landedFundIds: [RES] })], allocations: [alloc("t1", "c1", 35000)] }).state;
    const p = planPush({
      ...s,
      accounts: accounts.filter((a) => !(a.role === "bank" && a.fundId === RES)),
      allocations: [...s.allocations, alloc("t1", "c1", -35000, { kind: "refund", refundRef: "return", day: "2027-02-20" })],
    });
    expect(p.waits.find((w) => w.kind === "money_back")).toMatchObject({ reason: "account_missing", role: "bank", subject: "Reserve" });
  });

  it("money back of a payment that is not written is not written either", () => {
    const s = base({ transactions: [tx("t1", { day: "2026-12-20" })], allocations: [alloc("t1", null, 35000), alloc("t1", null, -100, { kind: "refund", refundRef: "re", day: "2027-01-05" })] });
    expect(planPush(s).intents).toEqual([]);
  });

  it("credit given to a household, B: a credit memo with the credit item, not applied", () => {
    const s = base({ transactions: [tx("cr", { method: "credit_memo", intentId: "credit_ap1", description: "Goodwill", cents: 2500 })], allocations: [alloc("cr", null, 2500, { id: "al-1" } as never)] });
    const a = s.allocations[0]!;
    const p = planPush(s);
    expect(keys(p)).toEqual([`cr:${a.id}`]);
    expect(p.intents[0]!.record).toMatchObject({ entity: "CreditMemo", customerId: "58", itemId: "CI", cents: 2500, description: "Goodwill", note: `HOA Connect hc:${a.id}` });
    law(s);
  });

  it("credit taken back in full before it was written: nothing to write; used on a charge, it still is", () => {
    const given = alloc("cr", null, 2500);
    const s = base({ transactions: [tx("cr", { method: "credit_memo", intentId: "credit_ap1", cents: 2500 })], allocations: [given] });
    const back = { ...step(s, false).state, allocations: [given, alloc("cr", null, -2500)] };
    expect(planPush(back)).toMatchObject({ intents: [], notNeeded: [`cr:${given.id}`] });
    expect(planPush({ ...back, outbox: [] }).intents).toEqual([]);
    const used = { ...s, allocations: [given, alloc("cr", null, -2500), alloc("cr", "c9", 2500)] };
    expect(keys(planPush(used))).toEqual([`cr:${given.id}`]);
  });
});

describe("§4.4 fees and §4.5 payouts", () => {
  const sentPays = (s: PushState) => step(s).state;
  const auto = (over: Partial<OurPayout> = {}): OurPayout => ({
    id: "po1",
    cents: 0,
    status: "paid",
    day: "2027-02-14",
    livemode: false,
    automatic: true,
    routed: false,
    items: [],
    ...over,
  });

  it("automatic, itemised: one fee entry per payout, payments less money back less the payout", () => {
    const s = sentPays(base({ transactions: [tx("t1", { cents: 35000 }), tx("t2", { cents: 10000 })], allocations: [alloc("t1", null, 35000), alloc("t2", null, 10000)] }));
    const items = [
      { type: "payment", transactionId: "t1", cents: 35000 },
      { type: "payment", transactionId: "t2", cents: 10000 },
      { type: "refund", transactionId: "t2", cents: 2000 },
      { type: "application_fee", cents: 100 },
    ];
    const p = planPush({ ...s, payouts: [auto({ cents: 41500, items })] });
    expect(p.intents.map((i) => [i.kind, i.dedupeKey, i.cents])).toEqual([
      ["fee", "fee:po1", 1500],
      ["payout", "po:po1", 41500],
    ]);
    expect(only<QboJournalWrite>(p, "fee")[0]!.lines.map((l) => [l.posting, l.accountId, l.cents])).toEqual([
      ["debit", "FEE", 1500],
      ["credit", "CLR", 1500],
    ]);
    expect(only<QboTransferWrite>(p, "payout")[0]).toMatchObject({ fromAccountId: "CLR", toAccountId: "BK-OP", cents: 41500, day: "2027-02-14" });
    law({ ...s, payouts: [auto({ cents: 41500, items })] });
  });

  it("owners' fees came to more than Stripe's: the other way round; zero: no entry", () => {
    const items = [{ type: "payment", transactionId: "t1", cents: 35000 }];
    const neg = planPush(base({ payouts: [auto({ cents: 35200, items })] }));
    expect(only<QboJournalWrite>(neg, "fee")[0]!.lines.map((l) => [l.posting, l.accountId, l.cents])).toEqual([
      ["debit", "CLR", 200],
      ["credit", "FEE", 200],
    ]);
    expect(planPush(base({ payouts: [auto({ cents: 35000, items })] })).intents.map((i) => i.kind)).toEqual(["payout"]);
  });

  it("an item we can't name: the fee and the payout both wait", () => {
    const p = planPush(base({ payouts: [auto({ cents: 1000, items: [{ type: "payment", cents: 2200 }, { type: "adjustment", cents: -1200 }] })] }));
    expect(p.intents).toEqual([]);
    expect(p.waits.map((w) => [w.kind, w.reason, w.subject])).toEqual([
      ["payout", "payout_unknown_items", "1200"],
      ["fee", "payout_unknown_items", "1200"],
    ]);
  });

  it("routed or manual payout: one fee entry per payment, the day it settled; the payout is its transfer alone", () => {
    const routed: OurPayout = { id: "po2", cents: 33950, status: "paid", day: "2027-02-14", livemode: false, automatic: true, routed: true, fundIds: [RES], items: null };
    const s = base({ transactions: [tx("t1", { payoutId: "po2", netCents: 33950, settledDay: "2027-02-12" })], allocations: [alloc("t1", null, 35000)], payouts: [routed] });
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey, i.cents, i.day])).toEqual([
      ["payment", "pay:t1", 35000, "2027-02-10"],
      ["fee", "feep:t1", 1050, "2027-02-12"],
      ["payout", "po:po2", 33950, "2027-02-14"],
    ]);
    expect(only<QboTransferWrite>(p, "payout")[0]!.toAccountId).toBe("BK-RES");
    law(s);
    const manual = { ...routed, automatic: false, routed: false };
    expect(keys(planPush({ ...s, payouts: [manual] }))).toEqual(["pay:t1", "feep:t1", "po:po2"]);
  });

  it("a routed payout whose funds map to different banks waits, naming them", () => {
    const p = planPush(base({ payouts: [{ id: "po3", cents: 100, status: "paid", day: "2027-02-14", livemode: false, automatic: true, routed: true, fundIds: [OP, RES], items: null }] }));
    expect(p.waits).toEqual([expect.objectContaining({ kind: "payout", reason: "account_missing", role: "bank", subject: "Operating, Reserve" })]);
  });

  it("payouts not paid yet are not written", () => {
    expect(planPush(base({ payouts: [auto({ status: "in_transit", cents: 5 })] })).intents).toEqual([]);
  });
});

describe("§3.2 fund transfers", () => {
  const ft = (over: Partial<PushState["transfers"][number]> = {}) => ({ id: "f1", fromFundId: OP, toFundId: RES, cents: 50000, day: "2027-03-01", status: "done", kind: "fund_move" as const, reason: "Annual reserve", ...over });

  it("between two banks: a transfer", () => {
    const s = base({ transfers: [ft()] });
    const p = planPush(s);
    expect(p.intents[0]).toMatchObject({ kind: "fund_transfer", dedupeKey: "ft:f1", cents: 50000 });
    expect(p.intents[0]!.record).toEqual({ entity: "Transfer", day: "2027-03-01", fromAccountId: "BK-OP", toAccountId: "BK-RES", cents: 50000, note: "HOA Connect hc:f1. Annual reserve" });
    law(s);
  });

  it("inside one bank account: a journal entry with classes, nothing without", () => {
    const one = accounts.map((a) => (a.role === "bank" ? { ...a, qboId: "BK" } : a));
    const s = base({ transfers: [ft()], accounts: one });
    expect(planPush(s).intents).toEqual([]);
    const tracked = { ...s, link: { ...s.link, tracking: { classes: true } } };
    const p = planPush(tracked);
    expect(only<QboJournalWrite>(p, "fund_transfer")[0]!.lines.map((l) => [l.posting, l.accountId, l.classId])).toEqual([
      ["debit", "BK", "CL-RES"],
      ["credit", "BK", "CL-OP"],
    ]);
    law(tracked);
  });

  it("not done, before push_from, copied, or a bank move: nothing", () => {
    expect(planPush(base({ transfers: [ft({ status: "approved" }), ft({ id: "f2", day: "2026-12-01" }), ft({ id: "f3", origin: "quickbooks" }), ft({ id: "f4", kind: "bank_move" })] })).intents).toEqual([]);
  });
});

describe("§3.4 customers", () => {
  it("by the unit's confirmed match, then the member's when there is exactly one", () => {
    const s = base({
      charges: [charge("c1", { unitId: "u9", memberId: "m2" }), charge("c2", { unitId: "u9", memberId: "m3" })],
      customers: [...base().customers, { qboCustomerId: "60", unitId: "u8", memberId: "m3", status: "confirmed" }, { qboCustomerId: "61", unitId: "u7", memberId: "m3", status: "confirmed" }, { qboCustomerId: "62", unitId: "u9", memberId: null, status: "suggested" }],
    });
    const p = planPush(s);
    expect(keys(p)).toEqual(["inv:c1:59"]);
    expect(p.waits.map((w) => [w.source.id, w.reason])).toEqual([["c2", "customer_missing"]]);
  });

  it("Add to QuickBooks: a customer, which then takes the invoice", () => {
    let s = base({ charges: [charge("c1", { unitId: "u9", memberId: "m9", unitName: "9A" })], customerAsks: [{ unitId: "u9", displayName: "9A Reyes" }] });
    let p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.dedupeKey])).toEqual([["customer", "cust:u9"]]);
    expect(p.intents[0]!.record).toEqual({ entity: "Customer", displayName: "9A Reyes", note: "HOA Connect hc:u9" });
    expect(p.waits.map((w) => w.reason)).toEqual(["customer_missing"]);
    s = step(s).state;
    p = planPush(s);
    expect(keys(p)).toEqual(["inv:c1:Q-cust:u9"]);
    expect(p.notNeeded).toEqual(["wait:invoice:c1"]);
    law(s);
  });
});

describe("§3.3 order", () => {
  it("customer, invoice, update, payment, credit, money_back, invoice_void, fee, payout, fund_transfer; then day, then id", () => {
    let s = step(base({ charges: [charge("c-upd"), charge("c-void")], transactions: [tx("t-old")], allocations: [alloc("t-old", "c-upd", 35000)] })).state;
    s = {
      ...s,
      customerAsks: [{ unitId: "u9", displayName: "9A" }],
      charges: [charge("c-upd", { cents: 1 }), charge("c-void", { status: "canceled" }), charge("c-b", { day: "2027-02-02" }), charge("c-a", { day: "2027-02-02" }), charge("c-0", { day: "2027-01-05" })],
      transactions: [...s.transactions, tx("t1", { payoutId: "po2" }), tx("cr", { method: "credit_memo", intentId: "credit_1" })],
      allocations: [...s.allocations, alloc("cr", null, 100), alloc("t-old", "c-upd", -100, { kind: "refund", refundRef: "re" })],
      payouts: [{ id: "po2", cents: 33950, status: "paid", day: "2027-02-14", livemode: false, automatic: false, routed: true, fundIds: [OP], items: null }],
      transfers: [{ id: "f1", fromFundId: OP, toFundId: RES, cents: 5, day: "2027-01-02", status: "done" }],
    };
    const p = planPush(s);
    const kinds = p.intents.map((i) => i.kind);
    expect([...new Set(kinds)]).toEqual(KIND_ORDER);
    expect(p.intents.filter((i) => i.kind === "invoice").map((i) => i.source.id)).toEqual(["c-0", "c-a", "c-b"]);
  });
});

describe("§3.5 waits", () => {
  it("customer_missing, account_missing, invoice_waiting, possible_duplicate, payout_unknown_items", () => {
    const s = base({
      charges: [charge("c1", { unitId: "u9", memberId: "m9", unitName: "9A" }), charge("c2")],
      transactions: [tx("t1"), tx("t2", { unitId: "u2", memberId: "m2" }), tx("t3", { unitId: "u2", memberId: "m2", cents: 1 })],
      allocations: [alloc("t1", "c2", 35000)],
      holds: [{ reason: "possible_duplicate", status: "open", qboEntity: "Payment", qboId: "250", transactionId: "t3" }],
      payouts: [{ id: "po1", cents: 1, status: "paid", day: "2027-02-14", livemode: false, automatic: true, routed: false, items: [{ type: "topup", cents: 500 }] }],
      accounts: accounts.filter((a) => a.role !== "clearing"),
    });
    const p = planPush(s);
    const got = p.waits.map((w) => [w.kind, w.source.id, w.reason, w.role ?? null, w.subject ?? null]);
    expect(got).toEqual([
      ["invoice", "c1", "customer_missing", null, "9A"],
      ["payment", "t1", "account_missing", "clearing", null],
      ["payment", "t2", "account_missing", "clearing", null],
      ["payment", "t3", "possible_duplicate", null, null],
      ["payout", "po1", "payout_unknown_items", null, "500"],
      ["fee", "po1", "payout_unknown_items", null, "500"],
    ]);
    const withClearing = { ...s, accounts };
    const q = planPush(withClearing);
    expect(q.waits.find((w) => w.source.id === "t1")!.reason).toBe("invoice_waiting");
    expect(keys(q)).toContain("inv:c2:58");
    expect(keys(q)).toContain("pay:t2");
  });

  it("waits are stored once and cleared when they no longer hold", () => {
    let s = base({ transactions: [tx("t1")], accounts: accounts.filter((a) => a.role !== "clearing") });
    s = step(s).state;
    expect(s.outbox.map((r) => [r.dedupeKey, r.status, r.reason])).toEqual([["wait:payment:t1", "needs_person", "account_missing"]]);
    expect(planPush(s)).toMatchObject({ intents: [], notNeeded: [] });
    s = { ...s, accounts };
    const p = planPush(s);
    expect(keys(p)).toEqual(["pay:t1"]);
    expect(p.notNeeded).toEqual(["wait:payment:t1"]);
    law(s);
  });

  it("a possible duplicate settled `same` before ours was written: ours is not written", () => {
    const s = base({
      transactions: [tx("t1")],
      holds: [{ reason: "possible_duplicate", status: "settled", decision: "same", qboEntity: "Payment", qboId: "250", transactionId: "t1" }],
      outbox: [{ kind: "payment", sourceCollection: "payment_transactions", sourceId: "t1", dedupeKey: "pay:t1", status: "not_needed", payloadHash: "", qboId: "250" }],
    });
    expect(planPush(s).intents).toEqual([]);
  });
});

describe("restoring what was changed or deleted in QuickBooks", () => {
  it("an open hold pauses the charge; restore writes it again", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    const hold = { reason: "deleted_in_quickbooks" as const, status: "open" as const, qboEntity: "Invoice", qboId: "Q-inv:c1:58", chargeId: "c1" };
    expect(planPush({ ...s, holds: [hold], charges: [charge("c1", { cents: 1 })] }).intents).toEqual([]);
    s = { ...s, holds: [{ ...hold, status: "settled", decision: "restore" }] };
    expect(keys(planPush(s))).toEqual(["inv:c1:58:r1"]);
    s = step(s).state;
    expectLaw(s);
    // A later change updates the restored invoice.
    s = { ...s, charges: [charge("c1", { cents: 1 })] };
    expect(planPush(s).intents.map((i) => i.target)).toEqual(["inv:c1:58:r1"]);
  });

  it("a changed invoice restored: an update with our values", () => {
    let s = step(base({ charges: [charge("c1")] })).state;
    s = { ...s, holds: [{ reason: "changed_in_quickbooks", status: "settled", decision: "restore", qboEntity: "Invoice", qboId: "x", chargeId: "c1" }] };
    const p = planPush(s);
    expect(p.intents.map((i) => [i.kind, i.target])).toEqual([["invoice_update", "inv:c1:58"]]);
    expect(p.intents[0]!.dedupeKey).toMatch(/^invu:c1:[0-9a-f]{12}:r1$/);
    law(s);
  });

  it("a deleted payment restored: written again under pay:<id>:r1", () => {
    let s = step(base({ transactions: [tx("t1")] })).state;
    s = { ...s, holds: [{ reason: "deleted_in_quickbooks", status: "settled", decision: "restore", qboEntity: "Payment", qboId: "Q-pay:t1", transactionId: "t1" }] };
    expect(keys(planPush(s))).toEqual(["pay:t1:r1"]);
    law(s);
  });
});

describe("the law: plan, apply, plan = nothing, for every kind", () => {
  it("every kind, in one community, through a change", () => {
    let s = base({
      link: { ...base().link, tracking: { classes: true } },
      charges: [charge("c1"), charge("c2", { fundId: RES, cents: 5000 }), charge("c3", { cents: 7000 })],
      transactions: [tx("t1"), tx("t2", { method: "check", livemode: null, cents: 5000 }), tx("cr", { method: "credit_memo", intentId: "credit_1", cents: 2500 }), tx("t4", { payoutId: "po2", cents: 1000, netCents: 940 })],
      allocations: [alloc("t1", "c1", 35000), alloc("t2", "c2", 5000), alloc("cr", null, 2500), alloc("t4", null, 1000)],
      customerAsks: [{ unitId: "u9", displayName: "9A" }],
      accounts: [...accounts, { role: "undeposited", fundId: null, requestType: null, qboId: "UF" }],
      transfers: [{ id: "f1", fromFundId: OP, toFundId: RES, cents: 100, day: "2027-02-01", status: "done" }],
      payouts: [
        { id: "po1", cents: 34000, status: "paid", day: "2027-02-14", livemode: false, automatic: true, routed: false, items: [{ type: "payment", transactionId: "t1", cents: 35000 }] },
        { id: "po2", cents: 940, status: "paid", day: "2027-02-15", livemode: false, automatic: true, routed: true, fundIds: [OP], items: null },
      ],
    });
    const seen = new Set<PushKind>();
    for (let round = 0; round < 3; round++) {
      law(s);
      const r = step(s);
      r.plan.intents.forEach((i) => seen.add(i.kind));
      s = r.state;
    }
    // Every answer in: nothing is left to plan.
    expectLaw(s);
    s = {
      ...s,
      charges: [charge("c1", { cents: 36000 }), charge("c2", { fundId: RES, cents: 5000, status: "canceled" }), charge("c3", { cents: 7000, unitId: "u2", memberId: "m2" })],
      allocations: [...s.allocations.filter((a) => a.chargeId !== "c2"), alloc("t1", "c1", -1000, { kind: "refund", refundRef: "re_1", day: "2027-02-20" })],
    };
    for (let round = 0; round < 2; round++) {
      law(s);
      const r = step(s);
      r.plan.intents.forEach((i) => seen.add(i.kind));
      s = r.state;
    }
    expectLaw(s);
    expect([...seen].sort()).toEqual([...KIND_ORDER].sort());
  });

  it("deterministic: the same state plans the same intents", () => {
    const s = base({ charges: [charge("c2"), charge("c1")], transactions: [tx("t1")], allocations: [] });
    expect(planPush(s)).toEqual(planPush({ ...s, charges: [...s.charges].reverse() }));
  });
});
