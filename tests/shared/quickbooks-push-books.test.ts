/**
 * The planner against a small in-memory QuickBooks
 * (core/shared/quickbooks/push.ts; docs/spec-quickbooks-push.md §3, §4.3,
 * §4.4). Seeded random sequences of charge, pay, part pay, refund, return,
 * waive, credit, move and payout, in setup B with HOA Connect recording.
 * After each step the writer runs until nothing is left; then each
 * customer's balance equals the household's, no invoice is applied past its
 * amount, and clearing is zero once every payout has landed.
 */
import { describe, expect, it } from "vitest";
import {
  planPush,
  withPlanned,
  type AccountMapRow,
  type OurAllocation,
  type OurCharge,
  type OurPayout,
  type OurTransaction,
  type PayoutItem,
  type PushIntent,
  type PushState,
} from "#core/shared/quickbooks/push";

/** Every kind written across the seeds. */
const seenKinds = new Set<string>();
const OP = "op";
const RES = "res";
const HOMES = [
  { unit: "u1", member: "m1", customer: "C1" },
  { unit: "u2", member: "m2", customer: "C2" },
  { unit: "u3", member: "m3", customer: "C3" },
];
const ACCOUNTS: AccountMapRow[] = [
  { role: "item", fundId: OP, requestType: null, qboId: "I-OP" },
  { role: "item", fundId: RES, requestType: null, qboId: "I-RES" },
  { role: "credit_item", fundId: null, requestType: null, qboId: "CI" },
  { role: "receivable", fundId: null, requestType: null, qboId: "AR" },
  { role: "clearing", fundId: null, requestType: null, qboId: "CLR" },
  { role: "fee", fundId: null, requestType: null, qboId: "FEE" },
  { role: "undeposited", fundId: null, requestType: null, qboId: "UF" },
  { role: "bank", fundId: OP, requestType: null, qboId: "BK-OP" },
  { role: "bank", fundId: RES, requestType: null, qboId: "BK-RES" },
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small QuickBooks: what the intents amount to. */
class Books {
  private seq = 100;
  invoices = new Map<string, { customer: string; cents: number; applied: number; voided: boolean }>();
  payments = new Map<string, { customer: string; cents: number }>();
  credits = new Map<string, { customer: string; cents: number }>();
  /** Customer → receivable moved by journal entries (debit +). */
  arByCustomer = new Map<string, number>();
  accounts = new Map<string, number>();

  private add(acct: string, c: number) {
    this.accounts.set(acct, (this.accounts.get(acct) ?? 0) + c);
  }

  write(i: PushIntent, targetId: string | null): string {
    const id = `Q${++this.seq}`;
    const r = i.record;
    switch (r.entity) {
      case "Customer":
        return id;
      case "Invoice": {
        const cents = r.lines.reduce((s, l) => s + l.cents, 0);
        if (i.kind === "invoice_update") {
          const inv = this.invoices.get(targetId!)!;
          expect(inv.voided, "an update of a voided invoice").toBe(false);
          inv.cents = cents;
          inv.customer = r.customerId;
          return targetId!;
        }
        this.invoices.set(id, { customer: r.customerId, cents, applied: 0, voided: false });
        return id;
      }
      case "InvoiceVoid": {
        const inv = this.invoices.get(targetId!)!;
        expect(inv.applied, "a void of a paid invoice").toBe(0);
        inv.voided = true;
        return targetId!;
      }
      case "Payment": {
        for (const l of r.lines) {
          const inv = this.invoices.get(l.invoiceId);
          expect(inv, `invoice ${l.invoiceId}`).toBeTruthy();
          expect(inv!.voided).toBe(false);
          expect(inv!.customer).toBe(r.customerId);
          expect(inv!.applied + l.cents, "applied past the invoice's amount").toBeLessThanOrEqual(inv!.cents);
          inv!.applied += l.cents;
        }
        expect(r.lines.reduce((s, l) => s + l.cents, 0)).toBeLessThanOrEqual(r.cents);
        this.payments.set(id, { customer: r.customerId, cents: r.cents });
        this.add(r.depositAccountId ?? "UF-QB", r.cents);
        return id;
      }
      case "CreditMemo":
        this.credits.set(id, { customer: r.customerId, cents: r.cents });
        return id;
      case "JournalEntry": {
        const dr = r.lines.filter((l) => l.posting === "debit").reduce((s, l) => s + l.cents, 0);
        const cr = r.lines.filter((l) => l.posting === "credit").reduce((s, l) => s + l.cents, 0);
        expect(dr, "a balanced entry").toBe(cr);
        for (const l of r.lines) {
          const signed = l.posting === "debit" ? l.cents : -l.cents;
          this.add(l.accountId, signed);
          if (l.accountId === "AR") {
            expect(l.customerId, "receivable lines name the customer").toBeTruthy();
            this.arByCustomer.set(l.customerId!, (this.arByCustomer.get(l.customerId!) ?? 0) + signed);
          }
        }
        return id;
      }
      case "Transfer":
        this.add(r.fromAccountId, -r.cents);
        this.add(r.toAccountId, r.cents);
        return id;
    }
  }

  balance(customer: string): number {
    let b = this.arByCustomer.get(customer) ?? 0;
    for (const inv of this.invoices.values()) if (inv.customer === customer && !inv.voided) b += inv.cents;
    for (const p of this.payments.values()) if (p.customer === customer) b -= p.cents;
    for (const c of this.credits.values()) if (c.customer === customer) b -= c.cents;
    return b;
  }
}

function simulate(seed: number, steps: number) {
  const rand = rng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const routed = seed % 2 === 0;
  let day = 0;
  const today = () => {
    const d = new Date(Date.UTC(2027, 0, 2 + day));
    return d.toISOString().slice(0, 10);
  };
  const ids = { c: 0, t: 0, a: 0, re: 0, po: 0 };
  const charges: OurCharge[] = [];
  const txs: OurTransaction[] = [];
  const allocs: OurAllocation[] = [];
  const payouts: OurPayout[] = [];
  let pendingStripe: PayoutItem[] = [];
  let pendingNet = 0;
  let pendingTx: string[] = [];
  const books = new Books();
  let state: PushState = {
    link: { realm: "9130", mode: "app_leads", offlineRecorder: "app", pushFrom: "2027-01-01", environment: "sandbox", tracking: null },
    operatingFundId: OP,
    charges,
    transactions: txs,
    allocations: allocs,
    payouts,
    transfers: [],
    customers: HOMES.map((h) => ({ qboCustomerId: h.customer, unitId: h.unit, memberId: h.member, status: "confirmed" })),
    accounts: ACCOUNTS,
    outbox: [],
    holds: [],
  };
  const homeOf = (unit: string | null) => HOMES.find((h) => h.unit === unit)!;
  const netOn = (chargeId: string) => allocs.filter((a) => a.chargeId === chargeId).reduce((s, a) => s + a.cents, 0);
  const owedOn = (c: OurCharge) => (c.status === "canceled" ? 0 : c.cents - netOn(c.id));
  const open = () => charges.filter((c) => c.status !== "canceled" && owedOn(c) > 0);
  const alloc = (a: Omit<OurAllocation, "id" | "day">) => allocs.push({ ...a, id: `a${++ids.a}`, day: today() });

  /** The writer: plan, store, send, until nothing is left. */
  function write() {
    for (let round = 0; round < 6; round++) {
      state = { ...state, charges: [...charges], transactions: [...txs], allocations: [...allocs], payouts: [...payouts] };
      const plan = planPush(state);
      let outbox = withPlanned(state.outbox, plan);
      if (!plan.intents.length) {
        expect(plan.waits.filter((w) => w.reason !== "invoice_waiting"), `seed ${seed}: waits`).toEqual([]);
        state = { ...state, outbox };
        // Plan, apply, plan = nothing.
        expect(planPush(state).intents).toEqual([]);
        return;
      }
      for (const i of plan.intents) {
        seenKinds.add(i.dedupeKey.startsWith("crw:") ? "waiver" : i.kind);
        const target = i.target ? outbox.find((r) => r.dedupeKey === i.target)?.qboId ?? null : null;
        const qboId = books.write(i, target);
        outbox = outbox.map((r) => (r.dedupeKey === i.dedupeKey ? { ...r, status: "sent", qboId } : r));
      }
      state = { ...state, outbox };
    }
    throw new Error(`seed ${seed}: the writer did not settle`);
  }

  function pay(home: (typeof HOMES)[number], list: Array<{ c: OurCharge; cents: number }>) {
    const online = rand() < 0.6;
    const id = `t${++ids.t}`;
    const cents = list.reduce((s, x) => s + x.cents, 0);
    if (cents <= 0) return;
    const conv = online && rand() < 0.3 ? Math.round(cents * 0.03) : 0;
    const stripeFee = Math.round((cents + conv) * 0.029) + 30;
    const net = cents + conv - stripeFee;
    txs.push({
      id,
      memberId: home.member,
      unitId: home.unit,
      method: online ? null : pick(["check", "cash", "ach"]),
      status: "succeeded",
      cents,
      netCents: online ? net : null,
      day: today(),
      livemode: online ? false : null,
      intentId: online ? `pi_${id}` : `offline_${id}`,
    });
    for (const x of list) alloc({ transactionId: id, chargeId: x.c.id, kind: "payment", cents: x.cents });
    if (online) {
      pendingStripe.push({ type: "payment", transactionId: id, cents });
      pendingNet += net;
      pendingTx.push(id);
    }
  }

  function sendBack(full: boolean) {
    const candidates = txs.filter((t) => t.method !== "credit_memo" && allocs.some((a) => a.transactionId === t.id && a.chargeId && a.kind === "payment"));
    if (!candidates.length) return;
    const t = pick(candidates);
    const ref = `re_${++ids.re}`;
    let total = 0;
    const byCharge = new Map<string, number>();
    for (const a of allocs) if (a.transactionId === t.id && a.chargeId) byCharge.set(a.chargeId, (byCharge.get(a.chargeId) ?? 0) + a.cents);
    for (const [chargeId, held] of byCharge) {
      if (held <= 0) continue;
      const c = full ? held : Math.max(1, Math.floor(held * rand()));
      alloc({ transactionId: t.id, chargeId, kind: "refund", cents: -c, refundRef: ref });
      total += c;
    }
    if (!total) return;
    if (t.method == null) pendingStripe.push({ type: full ? "return" : "refund", transactionId: t.id, cents: total });
    if (t.method == null) pendingNet -= total;
    if (total >= t.cents) t.status = "refunded";
  }

  function payout() {
    if (!pendingStripe.length) return;
    const id = `po${++ids.po}`;
    payouts.push({
      id,
      cents: pendingNet,
      status: "paid",
      day: today(),
      livemode: false,
      automatic: true,
      routed,
      fundIds: routed ? [OP] : undefined,
      items: routed ? null : pendingStripe,
    });
    for (const t of txs) if (pendingTx.includes(t.id)) t.payoutId = id;
    pendingStripe = [];
    pendingNet = 0;
    pendingTx = [];
  }

  const ops = ["charge", "charge", "pay", "part", "refund", "return", "waive", "credit", "move", "payout"] as const;
  for (let i = 0; i < steps; i++) {
    day += 1;
    const op = pick([...ops]);
    if (op === "charge") {
      const h = pick(HOMES);
      charges.push({
        id: `c${++ids.c}`,
        memberId: h.member,
        unitId: h.unit,
        fundId: rand() < 0.3 ? RES : null,
        requestType: "monthly_dues",
        title: `Dues ${ids.c}`,
        cents: 1000 + Math.floor(rand() * 49000),
        day: today(),
        due: today(),
        status: "active",
      });
    } else if (op === "pay" || op === "part") {
      const list = open();
      if (!list.length) continue;
      const first = pick(list);
      const home = homeOf(first.unitId);
      const mine = list.filter((c) => c.unitId === first.unitId).slice(0, op === "pay" ? 2 : 1);
      pay(
        home,
        mine.map((c) => ({ c, cents: op === "pay" ? owedOn(c) : Math.max(1, Math.floor(owedOn(c) / 2)) })),
      );
    } else if (op === "refund") sendBack(false);
    else if (op === "return") sendBack(true);
    else if (op === "waive") {
      const list = open();
      if (list.length) pick(list).status = "canceled";
    } else if (op === "credit") {
      const h = pick(HOMES);
      const id = `t${++ids.t}`;
      const cents = 100 + Math.floor(rand() * 5000);
      txs.push({ id, memberId: h.member, unitId: h.unit, method: "credit_memo", status: "succeeded", cents, day: today(), intentId: `credit_${id}` });
      alloc({ transactionId: id, chargeId: null, kind: "credit", cents });
    } else if (op === "move") {
      const list = charges.filter((c) => c.status !== "canceled" && !allocs.some((a) => a.chargeId === c.id));
      if (!list.length) continue;
      const c = pick(list);
      const to = pick(HOMES.filter((h) => h.unit !== c.unitId));
      c.unitId = to.unit;
      c.memberId = to.member;
    } else payout();
    write();
  }
  day += 1;
  payout();
  write();

  // The household's balance, as the app keeps it.
  const household = (unit: string) => {
    let b = 0;
    for (const c of charges) if (c.unitId === unit) b += c.status === "canceled" ? Math.max(0, netOn(c.id)) : c.cents;
    for (const t of txs) {
      if (t.unitId !== unit) continue;
      const refunded = -allocs.filter((a) => a.transactionId === t.id && a.kind === "refund").reduce((s, a) => s + a.cents, 0);
      b -= t.cents - refunded;
    }
    return b;
  };
  return { books, household, state };
}

describe("books: a small QuickBooks fed by the intents", () => {
  for (let seed = 1; seed <= 24; seed++) {
    it(`seed ${seed} (${seed % 2 === 0 ? "routed payouts, fees per payment" : "automatic payouts, fees per payout"})`, () => {
      const { books, household } = simulate(seed, 60);
      for (const h of HOMES) expect(books.balance(h.customer), `seed ${seed}: ${h.unit}`).toBe(household(h.unit));
      expect(books.accounts.get("CLR") ?? 0, `seed ${seed}: clearing once payouts land`).toBe(0);
    });
  }

  it("the seeds wrote every kind a household's books use", () => {
    expect([...seenKinds].sort()).toEqual(["credit", "fee", "invoice", "invoice_update", "invoice_void", "money_back", "payment", "payout", "waiver"]);
  });
});
