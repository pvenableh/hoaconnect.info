/**
 * My account (docs/spec-payments-owner.md §5.1, package 2.4): one household's
 * ledger. Pure. The lines come from `buildStatement`, the same builder the
 * statement PDF and the books check use, with approved waivers and bank
 * payments on their way added; this file says which of those rows go in, names
 * them, and folds one payment's lines into one row for the screen.
 */
import { cents } from "./charge-corrections";
import { isOfflineMethod, METHOD_LABELS } from "../receivables/record";
import { savedMethodName } from "../billing/saved-methods";
import type { OwnerBalance } from "./owner-balance";
import { chargeIdsOfTransaction, type PendingTxLike } from "../billing/pending-payments";
import {
  buildStatement,
  type AllocRow,
  type Statement,
  type StatementCharge,
  type StatementFee,
  type StatementFund,
  type StatementKeep,
  type StatementLine,
  type StatementPending,
  type StatementWaiver,
} from "../receivables/statement";

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v) || null;
const day = (d: unknown) => (d ? String(d).slice(0, 10) : "");

/** A `money_approvals` row. */
export interface WaiverApproval {
  charge?: unknown;
  kind?: string | null;
  state?: string | null;
  /** Dollars; empty for a full waiver. */
  amount?: unknown;
  decided_at?: string | null;
}

/**
 * The waivers the statement shows. A partial one lowered its charge. A full one
 * canceled it, and the unpaid late fees with it (decision 4,
 * docs/spec-charge-corrections.md): each of those shows and is taken off.
 */
export function waiversOf(approvals: readonly WaiverApproval[], charges: readonly StatementCharge[]): StatementWaiver[] {
  const byId = new Map(charges.map((c) => [c.id, c]));
  const out: StatementWaiver[] = [];
  for (const a of approvals) {
    if (a.kind !== "waive" || a.state !== "approved") continue;
    const charge = byId.get(idOf(a.charge) ?? "");
    if (!charge) continue;
    const date = day(a.decided_at);
    const fees = () => charges.filter((f) => f.requestType === "late_fee" && f.sourceId === charge.id && f.status === "canceled");
    if (a.amount != null && a.amount !== "") {
      out.push({ chargeId: charge.id, amount: a.amount, date });
      // A full waiver of a part-paid charge: the charge reads paid, and its
      // unpaid late fees went with it (a fee waived on its own has its own row).
      if (charge.status !== "paid") continue;
      for (const c of fees()) {
        if (!approvals.some((o) => o.kind === "waive" && o.state === "approved" && idOf(o.charge) === c.id)) {
          out.push({ chargeId: c.id, amount: c.amount, date, full: true });
        }
      }
      continue;
    }
    if (charge.status !== "canceled") continue;
    for (const c of [charge, ...fees()]) out.push({ chargeId: c.id, amount: c.amount, date, full: true });
  }
  return out;
}

/** A plan as the statement reads it (`payment_plans`). */
export interface PlanMoveSource {
  approved_at?: string | null;
  /** What approval moved, per covered charge (spec-payment-plans §3.5); json, maybe as text. */
  moved?: unknown;
}

/**
 * The "Moved to payment plan" rows: what each approved plan took off a charge,
 * on the day it was approved. A charge nothing was paid on was canceled, so it
 * shows and is taken off again, as a full waiver does.
 */
export function planMovesOf(plans: readonly PlanMoveSource[], charges: readonly StatementCharge[]): StatementWaiver[] {
  const byId = new Map(charges.map((c) => [c.id, c]));
  return plans.flatMap((p) => {
    let moved = p.moved;
    if (typeof moved === "string") {
      try {
        moved = JSON.parse(moved);
      } catch {
        return [];
      }
    }
    if (!p.approved_at || !Array.isArray(moved)) return [];
    return (moved as Array<{ charge?: unknown; cents?: unknown }>).flatMap((m) => {
      const c = byId.get(String(m.charge ?? ""));
      return c ? [{ chargeId: c.id, amount: Number(m.cents) / 100, date: day(p.approved_at), full: c.status === "canceled", plan: true }] : [];
    });
  });
}

export interface PendingTx extends PendingTxLike {
  id: string;
  amount?: unknown;
  convenience_fee?: unknown;
  date_created?: string | null;
  pending_since?: string | null;
}

export function pendingOf(rows: readonly PendingTx[]): StatementPending[] {
  return rows
    .filter((t) => t.status === "pending")
    .map((t) => ({
      transactionId: t.id,
      date: day(t.pending_since) || day(t.date_created),
      amount: (cents(t.amount) - cents(t.convenience_fee)) / 100,
      chargeIds: chargeIdsOfTransaction(t),
    }));
}

/** The statement My account reads: waivers and pending payments included. */
export function accountStatement(input: {
  charges: StatementCharge[];
  allocations: AllocRow[];
  fees?: StatementFee[];
  approvals: readonly WaiverApproval[];
  /** Approved payment plans: their "moved" rows (7.1b). */
  plans?: readonly PlanMoveSource[];
  pending: readonly PendingTx[];
  keep?: (line: StatementKeep) => boolean;
  from: string;
  to: string;
  operatingFundId: string;
}): Statement {
  const { approvals, plans, pending, ...rest } = input;
  return buildStatement({ ...rest, waivers: [...waiversOf(approvals, input.charges), ...planMovesOf(plans ?? [], input.charges)], pending: pendingOf(pending) });
}

/** The payment on an allocation row, as the routes read it. */
export interface AccountTx {
  id: string;
  method?: string | null;
  reference?: string | null;
  stripe_payment_method?: string | null;
  stripe_payment_method_id?: string | null;
  last4?: string | null;
  convenience_fee?: unknown;
  /** `method_brand`: the card brand or bank name the webhook kept from the charge. */
  metadata?: unknown;
}

/** "Chase ••6789", "Visa ••4242", "Check 1042". Empty when the row says nothing. */
export function methodWords(tx: AccountTx | null | undefined, brandOf: (stripeMethodId: string) => string | null | undefined): string {
  if (!tx) return "";
  if (isOfflineMethod(tx.method)) return [METHOD_LABELS[tx.method], tx.reference?.trim()].filter(Boolean).join(" ");
  const type = tx.stripe_payment_method;
  if (type !== "card" && type !== "us_bank_account") return "";
  const kept = tx.metadata && typeof tx.metadata === "object" ? (tx.metadata as Record<string, unknown>).method_brand : null;
  const brand = (tx.stripe_payment_method_id ? brandOf(tx.stripe_payment_method_id) : null) || (typeof kept === "string" ? kept : null);
  return savedMethodName({ type, brand, last4: tx.last4 ?? null });
}

export interface AutopayRecordRow {
  method_label?: string | null;
  authorized_at?: string | null;
  ended_at?: string | null;
}

/** A line of My account: the statement's, named for the screen, plus autopay events. */
export interface AccountLine extends Omit<StatementLine, "kind"> {
  kind: StatementLine["kind"] | "autopay";
  unitLabel: string | null;
  fundName: string;
  methodLabel?: string;
}

export interface AccountOption {
  id: string;
  label: string;
}

export interface MyAccount {
  year: number;
  years: number[];
  from: string;
  to: string;
  /** Said when the period was asked from before the community's start date (D-77). */
  startNote?: string | null;
  subject: string;
  units: AccountOption[];
  funds: Array<{ id: string; name: string }>;
  /** The caller's managed owners ("For Jane Smith · Unit 4B"); `payer` is the one shown. */
  payers: AccountOption[];
  payer: string | null;
  openingCents: number;
  lines: AccountLine[];
  closingCents: number;
  creditCents: number;
  byFund: Array<StatementFund & { name: string }>;
  operatingFundId: string;
  fundNames: Record<string, string>;
  testMode: boolean;
  /** The three balance lines (§5A): the whole account, unfiltered. */
  balance: OwnerBalance;
}

/** Autopay turning on and off, as information lines that move nothing. */
export function withAutopayLines(lines: AccountLine[], records: readonly AutopayRecordRow[], from: string, to: string, openingCents: number): AccountLine[] {
  const starts = new Set(records.map((r) => r.authorized_at).filter(Boolean));
  const events: Array<{ date: string; label: string }> = [];
  for (const r of records) {
    const method = r.method_label ? ` · ${r.method_label}` : "";
    if (r.authorized_at) events.push({ date: day(r.authorized_at), label: `Autopay turned on${method}` });
    // Signing up again ends the agreement before it: that is not "turned off".
    if (r.ended_at && !starts.has(r.ended_at)) events.push({ date: day(r.ended_at), label: `Autopay turned off${method}` });
  }
  const out = [...lines];
  for (const e of events.filter((e) => e.date >= from && e.date <= to).sort((a, b) => a.date.localeCompare(b.date))) {
    let at = out.findIndex((l) => l.date > e.date);
    if (at < 0) at = out.length;
    out.splice(at, 0, {
      date: e.date, kind: "autopay", label: e.label, fundId: "", fundName: "", unitLabel: null,
      amountCents: 0, balanceCents: at ? out[at - 1]!.balanceCents : openingCents, chargeId: null,
    });
  }
  return out;
}

/** One row of the ledger on screen: a payment's lines folded into one. */
export interface LedgerRow {
  key: string;
  date: string;
  kind: AccountLine["kind"];
  label: string;
  unitLabel: string | null;
  fundName: string;
  amountCents: number;
  balanceCents: number;
  feeCents: number;
  /** Credit moved onto a charge: it changes no balance. */
  creditCents: number;
  pendingCents: number;
  status?: "on_its_way" | "returned";
  chargeId: string | null;
  transactionId: string | null;
}

const uniq = (values: string[]) => [...new Set(values.filter(Boolean))].join(", ");

/**
 * The lines as rows, oldest first. Per payment: what it put on charges is one
 * row ("Payment · Chase ••6789", its fee beside it), what it left as credit is
 * another. Credit applied to a charge is one row that moves nothing (under a
 * unit or fund filter only the charge's side is there, so it shows as money).
 */
export function ledgerRows(lines: readonly AccountLine[]): LedgerRow[] {
  const rows: Array<LedgerRow & { funds: string[]; units: string[] }> = [];
  const byKey = new Map<string, (typeof rows)[number]>();
  const paidTx = new Set(lines.filter((l) => l.kind === "payment" && l.chargeId && l.transactionId).map((l) => l.transactionId));
  lines.forEach((l, i) => {
    const tx = l.transactionId ?? null;
    const money = l.kind === "payment" || l.kind === "refund";
    let key = `${i}`;
    if (tx && l.status !== "on_its_way") {
      if (money && l.chargeId) key = `${l.kind}:${tx}`;
      else if (l.kind === "credit_applied") key = `credit:${tx}:${l.date}`;
      // The fee rides on its payment's row; with no such row it is its own.
      else if (l.kind === "fee" && paidTx.has(tx)) key = `payment:${tx}`;
    }
    const fee = l.kind === "fee" ? (l.feeCents ?? 0) : 0;
    let row = byKey.get(key);
    if (!row) {
      let label = l.label;
      if (l.kind === "payment" && l.status !== "on_its_way" && l.chargeId && l.methodLabel) label = `Payment · ${l.methodLabel}`;
      // A credit memo's line already says why ("Credit · Pool closed in June").
      if (l.kind === "credit" && !l.creditMemo) label = l.methodLabel ? `${l.methodLabel} · credit` : "Held as credit";
      row = {
        key, date: l.date, kind: l.kind, label, unitLabel: null, fundName: "", units: [], funds: [],
        amountCents: 0, balanceCents: l.balanceCents, feeCents: 0, creditCents: 0, pendingCents: 0,
        chargeId: l.chargeId, transactionId: tx, ...(l.status ? { status: l.status } : {}),
      };
      byKey.set(key, row);
      rows.push(row);
    }
    row.amountCents += l.amountCents;
    row.balanceCents = l.balanceCents;
    row.feeCents += fee;
    row.pendingCents += l.pendingCents ?? 0;
    if (l.kind === "credit_applied") {
      row.creditCents += l.amountCents < 0 ? -l.amountCents : 0;
      if (l.chargeId) {
        row.chargeId = l.chargeId;
        row.label = l.label;
      }
    }
    if (l.kind !== "fee") {
      if (l.unitLabel) row.units.push(l.unitLabel);
      if (l.fundName) row.funds.push(l.fundName);
    }
  });
  return rows.map(({ funds, units, ...r }) => ({
    ...r,
    unitLabel: uniq(units) || null,
    fundName: uniq(funds),
    creditCents: r.kind === "credit_applied" && r.amountCents === 0 ? r.creditCents : 0,
  }));
}

/** Money paid in the period, cash basis: what came in, less what went back. Credit applied is not paid twice, and a credit memo is not paid at all. */
export function paidSummary(lines: readonly StatementLine[], kindOf: (chargeId: string) => string) {
  const byFund = new Map<string, number>();
  let heldCents = 0;
  let feeCents = 0;
  let interestCents = 0;
  let collectionCents = 0;
  for (const l of lines) {
    if (l.kind === "fee") feeCents += l.feeCents ?? 0;
    if (!["payment", "credit", "refund"].includes(l.kind) || l.status === "on_its_way" || l.creditMemo) continue;
    const paid = -l.amountCents;
    if (!l.chargeId) {
      heldCents += paid;
      continue;
    }
    byFund.set(l.fundId, (byFund.get(l.fundId) ?? 0) + paid);
    const kind = kindOf(l.chargeId);
    if (kind === "interest") interestCents += paid;
    if (kind === "collection_cost") collectionCents += paid;
  }
  const totalCents = [...byFund.values()].reduce((t, c) => t + c, heldCents);
  return { byFund, heldCents, totalCents, feeCents, interestCents, collectionCents };
}

/** The account as the statement the PDF draws: the same lines, without the autopay notes. */
export function statementOfAccount(a: Pick<MyAccount, "openingCents" | "lines" | "byFund" | "closingCents" | "creditCents">): Statement {
  return {
    opening: a.openingCents,
    lines: a.lines.filter((l): l is AccountLine & StatementLine => l.kind !== "autopay"),
    byFund: a.byFund,
    closing: a.closingCents,
    creditCents: a.creditCents,
  };
}
