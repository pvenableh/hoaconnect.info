/**
 * Group A of the derived ledger: money in and out beyond a plain payment.
 * L9 credit applied, L11 refunds, L13 disputes, L10 Stripe payouts, L23
 * unidentified money (docs/spec-fund-ledger.md §4).
 *
 * Derived from the CURRENT state of the rows (derive.ts). An event that undoes
 * something is never written as its own reversal here: a returned payment, a
 * failed payout, a voided deposit, an edited payment or a corrected allocation
 * simply changes what these functions derive, and `planPosting` posts the
 * reversal of the stored entry and the re-post (L12, L31, L32, L36, G10).
 *
 * Pure. A rule that cannot be posted from what is stored throws inside
 * `base.guarded`, which lists it as a gap; nothing is guessed.
 */
import { isCountedMoney } from "../../money/summary";
import { toCents, type DeriveBase, type SrcAllocation, type SrcTransaction } from "./derive";
import { paymentRuleFor, type BankRef, type DraftEntry, type PaymentMethod } from "./draft";
import { bankRowIdOf } from "./landed-bank";
import {
  postL9CreditApplied,
  postL10Payout,
  postL11Refund,
  postL13DisputeLost,
  postL13DisputeOpened,
  postL13DisputeWon,
  postL23Named,
  postL23Returned,
  postL23Unidentified,
  type CreditAppliedPart,
  type DisputedPart,
  type FundShare,
  type OwnerAllocation,
  type RefundPart,
} from "./rules-money";

/** The `payment_transactions` fields the core pass does not read. One row per transaction that has any of them. */
export interface PaymentExtraRow {
  id: string;
  /** Dollars. The gross amount (an unidentified payment has no allocations to sum). */
  amount?: unknown;
  /** The Stripe payout it arrived in. */
  payout?: string | { id?: string } | null;
  disputed?: "none" | "open" | "won" | "lost" | null;
  /** Dollars. The owner's fee given back by refunds, to date. */
  fee_refunded?: unknown;
  assigned_at?: string | null;
  /** `bank_row:<bank row id>` on a payment recorded from a bank row. */
  dedupe_key?: string | null;
  date_updated?: string | null;
  /** `ch_…`/`py_…`: a payout's refund item names it. */
  stripe_charge_id?: string | null;
}

/** A `stripe_payouts` row. */
export interface PayoutRow {
  id: string;
  status?: string | null;
  arrival_date?: string | null;
  bank_account?: string | { id?: string } | null;
  /** Dollars. */
  amount?: unknown;
  livemode?: boolean | null;
  /** A routed payout's `[{ fund, cents }]` (JSON, or a JSON string). */
  route_lines?: unknown;
  /** What it carried besides payments, `[{ type, cents, ref, charge }]` (payout-items.ts); known once `items_read_at` is set. */
  items?: unknown;
  items_read_at?: string | null;
}

/** The `bank_transactions` rows unidentified money was recorded from. */
export interface BankRowRef {
  id: string;
  account?: string | { id?: string } | null;
  date: string;
}

/** What a dispute's stages need that the transaction row does not keep (Stripe's dispute events). Optional. */
export interface DisputeInfo {
  transaction: string;
  opened_on?: string | null;
  closed_on?: string | null;
  fee_cents?: number;
  fee_returned_cents?: number;
}

export interface PaymentRows {
  transactions?: PaymentExtraRow[];
  payouts?: PayoutRow[];
  bankRows?: BankRowRef[];
  disputes?: DisputeInfo[];
}

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: Ref): string | null => (v && typeof v === "object" ? ((v.id as string | undefined) ?? null) : v ? String(v) : null);
const day = (v: string | null | undefined): string | null => (v ? String(v).slice(0, 10) : null);
const asArray = (raw: unknown): unknown[] => {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? v : [];
};
/** Rows in the order they were written. */
const byWritten = (a: { date?: string | null; id: string }, b: { date?: string | null; id: string }) =>
  (day(a.date) ?? "").localeCompare(day(b.date) ?? "") || a.id.localeCompare(b.id);

/** The bank row unidentified money was recorded from and its account, when both are known (L23). */
function unidentifiedRow(base: DeriveBase, rowById: ReadonlyMap<string, BankRowRef>, x: PaymentExtraRow): { row: BankRowRef; bank: BankRef } | null {
  const row = rowById.get(bankRowIdOf(x.dedupe_key) ?? "");
  const bank = row ? base.bankRef(idOf(row.account)) : null;
  return row && bank ? { row, bank } : null;
}

/**
 * The payments that post as L23 and were named later, each with the day it was named. The same tests as the L23 pass
 * below, so the charge's G9 line (derive.ts) and the naming entry always agree on which day the money reached the charge.
 */
export function namedLaterDays(base: DeriveBase, rows: PaymentRows): Map<string, string> {
  const out = new Map<string, string>();
  const rowById = new Map((rows.bankRows ?? []).map((b) => [b.id, b]));
  const txById = new Map(base.input.transactions.map((t) => [t.id, t]));
  for (const x of rows.transactions ?? []) {
    const t = txById.get(x.id);
    const on = day(x.assigned_at);
    if (!t || !on || t.unidentified || (t.origin ?? "app") !== "app" || t.method === "credit_memo") continue;
    if (!isCountedMoney({ transaction: t as never }, base.input.mode) || toCents(x.amount) <= 0) continue;
    if (unidentifiedRow(base, rowById, x)) out.set(t.id, on);
  }
  return out;
}

export function derivePayments(base: DeriveBase, rows: PaymentRows): void {
  const { input, ctx, guarded, skip, bankRef, landedBank, chargeById } = base;
  const txById = new Map(input.transactions.map((t) => [t.id, t]));
  const extraById = new Map((rows.transactions ?? []).map((x) => [x.id, x]));
  const bankRowById = new Map((rows.bankRows ?? []).map((b) => [b.id, b]));
  const disputeOf = new Map((rows.disputes ?? []).map((d) => [d.transaction, d]));
  const methodOf = (t: SrcTransaction) => String(t.method ?? "online");
  const isMemo = (t: SrcTransaction) => methodOf(t) === "credit_memo";
  const fromApp = (t: SrcTransaction) => (t.origin ?? "app") === "app";
  const counted = (t: SrcTransaction) => isCountedMoney({ transaction: t as never }, input.mode);
  const dueDay = (chargeId: string | null) => day(chargeById.get(chargeId ?? "")?.due_date);
  const memberOf = (a: SrcAllocation) => idOf(a.member as Ref) ?? idOf(chargeById.get(idOf(a.payment_request as Ref) ?? "")?.member as Ref) ?? "";

  const dropCoreEntry = (t: SrcTransaction) => {
    const rule = paymentRuleFor(methodOf(t) as PaymentMethod);
    const key = `${rule}:payment_transactions:${t.id}`;
    const i = base.entries.findIndex((e) => e.source_key === key);
    if (i >= 0) base.entries.splice(i, 1);
    const j = base.paymentEntries.findIndex((p) => p.t.id === t.id);
    if (j >= 0) base.paymentEntries.splice(j, 1);
  };

  // ── L23: unidentified money, named later, returned ────────────────────────
  for (const t of input.transactions) {
    const x = extraById.get(t.id);
    if (!x || !fromApp(t) || isMemo(t) || !counted(t)) continue;
    const unnamed = !!t.unidentified;
    const named = !unnamed && !!x.assigned_at;
    if (!unnamed && !named) continue;
    const from = unidentifiedRow(base, bankRowById, x);
    if (!from) {
      // A payment named later with no bank row posts as an ordinary L5/L7 (the core pass).
      if (unnamed) skip("unidentified money with no bank row (L23)");
      continue;
    }
    const { row, bank } = from;
    const cents = toCents(x.amount);
    if (cents <= 0) continue;
    const before = base.entries.length;
    guarded("L23", `payment_transactions/${t.id}`, () => postL23Unidentified({ id: t.id, date: day(row.date)! }, bank, cents, ctx));
    if (unnamed && t.status === "refunded") {
      guarded("L23", `payment_transactions/${t.id}`, () => postL23Returned({ id: t.id, returned_on: day(x.date_updated) ?? day(row.date)! }, bank, cents, ctx));
    }
    if (named) {
      const mine = base.paymentEntries.find((p) => p.t.id === t.id);
      const namedOn = day(x.assigned_at);
      if (!mine || !namedOn) {
        skip("unidentified money named but its payment did not post (L23)");
        continue;
      }
      const owner: OwnerAllocation[] = mine.allocs.map((a) => ({
        id: a.id,
        kind: a.kind as "payment" | "credit",
        fund: idOf(a.fund as Ref),
        amount_cents: toCents(a.amount),
        member: memberOf(a),
        charge: idOf(a.payment_request as Ref),
        unit: idOf(chargeById.get(idOf(a.payment_request as Ref) ?? "")?.unit as Ref),
        charge_due_posted: dueDay(idOf(a.payment_request as Ref)) ? namedOn >= dueDay(idOf(a.payment_request as Ref))! : undefined,
      }));
      guarded("L23", `payment_transactions/${t.id}`, () => postL23Named({ id: t.id, named_on: namedOn }, bank, owner, ctx));
      // Both halves posted: they replace the L5/L7 the core pass made for it. If one failed it stays a listed gap and the core entry stays.
      if (base.entries.length - before >= 2) dropCoreEntry(t);
    }
  }

  // ── L9: credit held put on charges ────────────────────────────────────────
  const applied = input.allocations.filter((a) => a.kind === "credit_applied").sort((a, b) => byWritten(a, b));
  const applications: SrcAllocation[][] = [];
  const openByTx = new Map<string, SrcAllocation[]>();
  for (const a of applied) {
    const tx = idOf(a.transaction as Ref);
    if (!tx) continue;
    const cur = openByTx.get(tx);
    // One application per transaction and day; a row carrying `application_key` starts a new one.
    if (!cur || day(cur[0]!.date) !== day(a.date) || (a as { application_key?: string | null }).application_key) {
      const next = [a];
      applications.push(next);
      openByTx.set(tx, next);
    } else cur.push(a);
  }
  for (const rowsOf of applications) {
    const first = rowsOf[0]!;
    const t = txById.get(idOf(first.transaction as Ref) ?? "");
    const on = day(first.date);
    if (!t || !on || !fromApp(t)) continue;
    // Credit from a credit memo is real credit (L14 posted it), though a memo is not counted money.
    if (!isMemo(t) && !counted(t)) continue;
    guarded("L9", `payment_allocations/${first.id}`, () => {
      const sum = rowsOf.reduce((s, a) => s + toCents(a.amount), 0);
      if (sum !== 0) throw new Error(`A credit application must net to zero, got ${sum} cents`);
      const parts: CreditAppliedPart[] = rowsOf
        .filter((a) => idOf(a.payment_request as Ref))
        .map((a) => {
          const c = chargeById.get(idOf(a.payment_request as Ref)!);
          return {
            charge: c?.id ?? idOf(a.payment_request as Ref)!,
            fund: idOf(a.fund as Ref),
            unit: idOf(c?.unit as Ref),
            amount_cents: toCents(a.amount),
            charge_due_posted: c?.due_date ? on >= day(c.due_date)! : undefined,
          };
        });
      if (!parts.length) return null;
      return postL9CreditApplied({ id: first.id, applied_on: on, member: memberOf(first) }, parts, ctx);
    });
  }

  // ── L11: refunds ──────────────────────────────────────────────────────────
  type Refund = { t: SrcTransaction; rows: SrcAllocation[]; on: string };
  const refundGroups = new Map<string, Refund>();
  for (const a of input.allocations) {
    if (a.kind !== "refund") continue;
    const t = txById.get(idOf(a.transaction as Ref) ?? "");
    const ref = (a as { refund_ref?: string | null }).refund_ref ?? "";
    // `fail:` rows undo a returned payment (L12, the payment's own entry goes); `dispute:` rows are L13's lost stage.
    if (!t || ref.startsWith("fail:") || ref.startsWith("dispute:")) continue;
    if (!fromApp(t) || isMemo(t) || !counted(t) || t.unidentified) continue;
    const key = `${t.id}|${ref || day(a.date)}`;
    const g = refundGroups.get(key) ?? { t, rows: [], on: day(a.date) ?? "" };
    g.rows.push(a);
    refundGroups.set(key, g);
  }
  const refundsByTx = new Map<string, Refund[]>();
  for (const g of refundGroups.values()) refundsByTx.set(g.t.id, [...(refundsByTx.get(g.t.id) ?? []), g]);

  const paidFromOf = (t: SrcTransaction): { account: "1060" } | { account: "1000"; bank: BankRef } => {
    const method = methodOf(t);
    if (method === "online") return { account: "1060" };
    if (method === "zelle" || method === "ach" || method === "wire" || method === "other") {
      return { account: "1000", bank: landedBank(t) };
    }
    const dep = input.deposits.find((d) => d.id === idOf(t.deposit as Ref) && d.status === "closed");
    const bank = dep ? bankRef(idOf(dep.bank_account as Ref)) : null;
    if (!bank) throw new Error(`a refunded ${method} payment that was never deposited was not paid from a bank account (L11 names only 1000)`);
    return { account: "1000", bank };
  };

  for (const [txId, groups] of refundsByTx) {
    groups.sort((a, b) => a.on.localeCompare(b.on) || a.rows[0]!.id.localeCompare(b.rows[0]!.id));
    const t = groups[0]!.t;
    const x = extraById.get(txId);
    const feeBack = methodOf(t) === "online" ? Math.min(toCents(x?.fee_refunded), toCents(t.convenience_fee)) : 0;
    if (methodOf(t) === "online" && toCents(t.platform_fee) > 0) skip("platform fee returned by Stripe on a refund is not stored (L11)");
    groups.forEach((g, i) => {
      const lastGroup = i === groups.length - 1;
      const first = [...g.rows].sort(byWritten)[0]!;
      guarded("L11", `payment_allocations/${first.id}`, () => {
        const parts: RefundPart[] = g.rows.map((a) => {
          const c = chargeById.get(idOf(a.payment_request as Ref) ?? "");
          return {
            refunded_kind: idOf(a.payment_request as Ref) ? "payment" : "credit",
            fund: idOf(a.fund as Ref),
            amount_cents: -toCents(a.amount),
            member: memberOf(a),
            charge: c?.id ?? idOf(a.payment_request as Ref),
            unit: idOf(c?.unit as Ref),
            charge_due_posted: c?.due_date ? g.on >= day(c.due_date)! : undefined,
          };
        });
        return postL11Refund({ id: first.id, refunded_on: g.on }, paidFromOf(t), parts, { owner_fee_refunded_cents: lastGroup ? feeBack : 0 }, ctx);
      });
    });
  }
  // The owner's fee given back with no refund row (the fee-only refund after the dues were refunded whole).
  for (const t of input.transactions) {
    const x = extraById.get(t.id);
    if (!x || refundsByTx.has(t.id) || methodOf(t) !== "online" || !fromApp(t) || !counted(t) || t.unidentified) continue;
    const feeBack = Math.min(toCents(x.fee_refunded), toCents(t.convenience_fee));
    if (feeBack <= 0) continue;
    const on = day(x.date_updated) ?? day(t.received_on) ?? day(t.date_created);
    if (!on) continue;
    guarded("L11", `payment_transactions/${t.id}`, () =>
      postL11Refund({ source_collection: "payment_transactions", id: t.id, refunded_on: on }, { account: "1060" }, [], { owner_fee_refunded_cents: feeBack }, ctx),
    );
  }

  // ── L13: disputes ─────────────────────────────────────────────────────────
  for (const x of rows.transactions ?? []) {
    const stage = x.disputed;
    if (stage !== "open" && stage !== "won" && stage !== "lost") continue;
    const t = txById.get(x.id);
    // A returned bank debit (ACH return) reaches us as a lost dispute on a failed payment: that is L12, not a dispute.
    if (!t || !fromApp(t) || isMemo(t) || !counted(t) || methodOf(t) !== "online") continue;
    const paid = base.paymentEntries.find((p) => p.t.id === t.id);
    if (!paid) {
      skip("disputed payment with no posted payment (L13)");
      continue;
    }
    const info = disputeOf.get(t.id);
    const taken = input.allocations.filter((a) => a.kind === "refund" && idOf(a.transaction as Ref) === t.id && ((a as { refund_ref?: string | null }).refund_ref ?? "").startsWith("dispute:"));
    const closedOn = info?.closed_on ?? (taken.length ? day([...taken].sort(byWritten)[0]!.date) : null) ?? day(x.date_updated);
    const openedOn = info?.opened_on ?? (stage === "open" ? day(x.date_updated) : closedOn);
    if (!info?.opened_on && stage !== "open") skip("dispute opened day is not stored; the day it closed was used (L13)");
    if (!openedOn) continue;
    if (info?.fee_cents == null) skip("dispute fee is not stored; posted as 0 (L13)");

    const byFund = new Map<string, number>();
    const sources = stage === "lost" && taken.length ? taken.map((a) => ({ fund: idOf(a.fund as Ref), cents: -toCents(a.amount) })) : paid.allocs.map((a) => ({ fund: idOf(a.fund as Ref), cents: toCents(a.amount) }));
    for (const s of sources) {
      const f = s.fund ?? input.operatingFund;
      byFund.set(f, (byFund.get(f) ?? 0) + s.cents);
    }
    const parts: DisputedPart[] = [...byFund].map(([fund, amount_cents]) => ({ fund, amount_cents }));
    const source = `payment_transactions/${t.id}`;
    guarded("L13", source, () => postL13DisputeOpened({ id: t.id }, openedOn, parts, info?.fee_cents ?? 0, ctx));
    if (stage === "won") {
      guarded("L13", source, () => postL13DisputeWon({ id: t.id }, closedOn ?? openedOn, parts, info?.fee_returned_cents ?? 0, ctx));
    } else if (stage === "lost") {
      guarded("L13", source, () => {
        if (!taken.length) throw new Error("a lost dispute has no dispute: refund rows to say what was taken back");
        const lostOn = closedOn ?? openedOn;
        const owner: OwnerAllocation[] = taken.map((a) => {
          const c = chargeById.get(idOf(a.payment_request as Ref) ?? "");
          return {
            id: a.id,
            kind: idOf(a.payment_request as Ref) ? "payment" : "credit",
            fund: idOf(a.fund as Ref),
            amount_cents: -toCents(a.amount),
            member: memberOf(a),
            charge: c?.id ?? idOf(a.payment_request as Ref),
            unit: idOf(c?.unit as Ref),
            charge_due_posted: c?.due_date ? lostOn >= day(c.due_date)! : undefined,
          };
        });
        return postL13DisputeLost({ id: t.id }, lostOn, owner, ctx);
      });
    }
  }

  // ── L10: Stripe payouts (after the entries whose 1060 they carry) ─────────
  const txsOfPayout = new Map<string, string[]>();
  for (const x of rows.transactions ?? []) {
    const p = idOf(x.payout as Ref);
    if (p) txsOfPayout.set(p, [...(txsOfPayout.get(p) ?? []), x.id]);
  }
  // Every refund posted against Stripe, with the payment it gave back. An L11 entry is keyed by its refund allocation,
  // so the payment is read through that allocation's transaction (or is the source itself, for a fee-only refund).
  const allocById = new Map(input.allocations.map((a) => [a.id, a]));
  const stripeRefunds = base.entries
    .filter((e) => e.rule === "L11" && e.kind === "event" && !!e.source_id)
    .map((entry) => {
      const alloc = entry.source_collection === "payment_allocations" ? allocById.get(entry.source_id!) : undefined;
      return {
        entry,
        tx: alloc ? idOf(alloc.transaction as Ref) : entry.source_collection === "payment_transactions" ? entry.source_id : null,
        ref: (alloc as { refund_ref?: string | null } | undefined)?.refund_ref ?? null,
        cents: entry.lines.reduce((s, l) => s + (l.account === "1060" ? l.amount_cents : 0), 0),
      };
    })
    .filter((r) => r.cents !== 0);
  /**
   * The refunds inside one payout. A refund leaves with the payout Stripe took it from, which is often a later one than
   * its payment's: once the payout's items are read they name it (`refund:<re_…>`, or the charge and the same amount for
   * one made in Stripe's dashboard). Before that, its own payments' refunds up to its arrival day; the total is checked either way.
   */
  const refundsIn = (p: PayoutRow, mine: ReadonlySet<string>, arrival: string): DraftEntry[] => {
    if (!p.items_read_at) return stripeRefunds.filter((r) => r.tx && mine.has(r.tx) && r.entry.entry_date <= arrival).map((r) => r.entry);
    const items = (asArray(p.items) as Array<{ type?: string; cents?: number; ref?: string | null; charge?: string | null }>).filter((i) => i && (i.type === "refund" || i.type === "payment_refund"));
    const left = new Set(stripeRefunds);
    const found: DraftEntry[] = [];
    for (const i of items) {
      const hit =
        [...left].find((r) => !!i.ref && r.ref === `refund:${i.ref}`) ??
        [...left].find((r) => !!i.charge && !!r.tx && extraById.get(r.tx)?.stripe_charge_id === i.charge && !r.ref?.startsWith("refund:") && r.cents === i.cents);
      if (!hit) continue; // The total then differs, and the payout is a listed gap.
      left.delete(hit);
      found.push(hit.entry);
    }
    return found;
  };
  for (const p of rows.payouts ?? []) {
    if (p.status !== "paid" || !p.arrival_date) continue;
    if (input.mode && p.livemode != null && (p.livemode ? "live" : "test") !== input.mode) continue;
    const arrival = day(p.arrival_date)!;
    guarded("L10", `stripe_payouts/${p.id}`, (): DraftEntry => {
      const bank = bankRef(idOf(p.bank_account as Ref));
      if (!bank) throw new Error("the payout has no bank account of the community's");
      const amount = toCents(p.amount);
      const shares = new Map<string, number>();
      const routed = asArray(p.route_lines) as Array<{ fund?: string; cents?: number }>;
      if (routed.length) {
        for (const l of routed) shares.set(l.fund ?? input.operatingFund, (shares.get(l.fund ?? input.operatingFund) ?? 0) + Math.round(Number(l.cents) || 0));
      } else {
        // What it settles: the 1060 of its payments' entries, disputes up to its arrival day, and the refunds inside it.
        const mine = new Set(txsOfPayout.get(p.id) ?? []);
        for (const e of base.entries) {
          if (e.kind !== "event" || e.source_collection !== "payment_transactions" || !e.source_id || !mine.has(e.source_id)) continue;
          if (e.rule !== "L4" && e.rule !== "L13") continue;
          if (e.rule !== "L4" && e.entry_date > arrival) continue;
          for (const l of e.lines) if (l.account === "1060") shares.set(l.fund, (shares.get(l.fund) ?? 0) + l.amount_cents);
        }
        for (const e of refundsIn(p, mine, arrival)) for (const l of e.lines) if (l.account === "1060") shares.set(l.fund, (shares.get(l.fund) ?? 0) + l.amount_cents);
      }
      const total = [...shares.values()].reduce((s, c) => s + c, 0);
      if (total !== amount) {
        throw new Error(`the payout's fund shares (${total} cents) do not add to its amount (${amount} cents): refunds, disputes or other items inside it are not accounted for (L10)`);
      }
      const list: FundShare[] = [...shares].filter(([, c]) => c !== 0).map(([fund, amount_cents]) => ({ fund, amount_cents }));
      return postL10Payout({ id: p.id, arrival_date: arrival, bank }, list, ctx);
    });
  }
}
