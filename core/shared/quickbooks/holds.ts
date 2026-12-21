/**
 * What the copy does with each object it reads, when HOA Connect also writes
 * (docs/spec-quickbooks-push.md §3.6). Pure.
 *
 * Payments, in order:
 * 1. Its id is one we wrote, or its note carries our marker → **ours**: the
 *    mirror skips it. Amount, customer or day changed from what we wrote →
 *    hold `changed_in_quickbooks`; voided or deleted → `deleted_in_quickbooks`.
 * 2. The same customer and cents, within 3 days either way of a payment of
 *    ours (written or waiting) that no other open hold claims → hold
 *    `possible_duplicate`, naming ours. While it is open, ours waits (push.ts).
 * 3. Paid through a QuickBooks invoice link while setup C has that method on → copy.
 * 4. The bookkeeper records offline payments → copy.
 * 5. Else → hold `recorded_in_quickbooks`.
 *
 * Invoices and credit memos: ours → rule 1; else in C → copy, in B → hold
 * `billed_in_quickbooks` (never billed to an owner by us).
 *
 * An object that already has a hold keeps it: open, it answers the same
 * reason (the writer's upsert by `hold_key` is a no-op); settled, the
 * decision answers (`separate` → copy, `ignore` → ignored, `same` and
 * `restore` → ours). Nothing is ever merged or dropped by the app.
 */
import type { QboCreditMemo, QboInvoice, QboPayment } from "./mirror";
import type { HoldReason } from "./push-words";
import { paymentKeyOf, type HoldLite, type LinkMode, type OutboxLite } from "./push";

export type { HoldReason } from "./push-words";
export type HoldDecision = "same" | "separate" | "ignore" | "restore";
export type IncomingEntity = "Payment" | "Invoice" | "CreditMemo";

/** Days either way a payment of ours may be from QuickBooks' and still be a possible duplicate. */
export const DUPLICATE_DAYS = 3;

/** The decisions a person is offered per reason. */
export const DECISIONS_FOR: Record<HoldReason, readonly HoldDecision[]> = {
  possible_duplicate: ["same", "separate"],
  recorded_in_quickbooks: ["separate", "ignore"],
  billed_in_quickbooks: ["ignore"],
  changed_in_quickbooks: ["restore"],
  deleted_in_quickbooks: ["restore"],
};

/** An object the copy read, in our words. */
export interface Incoming {
  entity: IncomingEntity;
  id: string;
  customerId: string | null;
  cents: number;
  day: string | null;
  note: string | null;
  voided: boolean;
  deleted: boolean;
  /** Paid through a QuickBooks invoice link (`TxnSource`). */
  intuitPayment: boolean;
}

/** What we wrote, from sent outbox rows (and rows a person settled as the same payment). */
export interface WrittenLite {
  qboEntity: string;
  qboId: string;
  sourceId: string;
  /** Null: not compared. */
  customerId?: string | null;
  cents: number;
  day: string | null;
}

/** A payment of ours, written or waiting. */
export interface OurPaymentLite {
  transactionId: string;
  customerId: string | null;
  cents: number;
  day: string;
  qboId?: string | null;
}

export interface ClassifyCtx {
  realm: string;
  mode: LinkMode;
  offlineRecorder: "app" | "bookkeeper";
  /** Setup C has the QuickBooks invoice-link method on. */
  intuitPayOn: boolean;
  written: WrittenLite[];
  ours: OurPaymentLite[];
  holds: HoldLite[];
}

export type Verdict = "ours" | "copy" | "ignored" | HoldReason;

export interface Classification {
  verdict: Verdict;
  /** `quickbooks_holds.hold_key`. */
  holdKey: string;
  /** Rule 1: our row it is (its id, by the record or the marker). */
  sourceId?: string;
  /** possible_duplicate: the payment of ours it may duplicate. */
  transactionId?: string;
  /** An open hold whose object is gone: the writer closes it. */
  close?: boolean;
}

const MARKER = /\bhc:([0-9A-Za-z][0-9A-Za-z_-]*)/;

/** The source id in a note we wrote (`HOA Connect hc:<id>`), or null. */
export const markerOf = (note: string | null | undefined): string | null => (note ? MARKER.exec(note)?.[1] ?? null : null);

export const holdKeyOf = (realm: string, entity: string, id: string): string => `${realm}:${entity}:${id}`;

const cents = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** Normalize an Intuit object (a CDC delete carries only `Id` and `status`). */
export function incomingOf(
  entity: IncomingEntity,
  o: (QboPayment | QboInvoice | QboCreditMemo) & { TxnSource?: unknown },
): Incoming {
  const deleted = String(o.status ?? "").toLowerCase() === "deleted";
  const note = o.PrivateNote ?? null;
  const total = cents(o.TotalAmt);
  return {
    entity,
    id: o.Id,
    customerId: o.CustomerRef?.value ?? null,
    cents: total,
    day: o.TxnDate ? String(o.TxnDate).slice(0, 10) : null,
    note,
    voided: !deleted && total === 0 && /\bvoided\b/i.test(note ?? ""),
    deleted,
    intuitPayment: /intuit/i.test(String(o.TxnSource ?? "")),
  };
}

const dayNumber = (d: string): number => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 86_400_000;
const daysApart = (a: string, b: string): number => Math.abs(dayNumber(a) - dayNumber(b));

/** The verdict and what it names. */
export function incomingVerdict(o: Incoming, ctx: ClassifyCtx): Classification {
  const holdKey = holdKeyOf(ctx.realm, o.entity, o.id);
  const gone = o.deleted || o.voided;

  // A hold already made for this object.
  const prior = ctx.holds.filter((h) => h.qboId === o.id && (h.qboEntity ?? o.entity) === o.entity);
  const settled = prior.find((h) => h.status === "settled");
  const open = prior.find((h) => h.status === "open");
  if (open) {
    if (gone && open.reason !== "deleted_in_quickbooks") return { verdict: "ours", holdKey, close: true, ...(open.transactionId ? { transactionId: open.transactionId } : {}) };
    return { verdict: open.reason, holdKey, ...(open.transactionId ? { transactionId: open.transactionId } : {}) };
  }
  if (settled) {
    if (settled.decision === "separate") return { verdict: "copy", holdKey };
    if (settled.decision === "ignore") return { verdict: "ignored", holdKey };
    if (settled.decision === "same" || (settled.decision === "restore" && gone)) return { verdict: "ours", holdKey };
  }

  // 1. Ours.
  const w = ctx.written.find((x) => x.qboEntity === o.entity && x.qboId === o.id);
  const marker = markerOf(o.note);
  if (w || marker) {
    const sourceId = w?.sourceId ?? marker!;
    if (gone) return { verdict: "deleted_in_quickbooks", holdKey, sourceId };
    if (w) {
      const changed =
        w.cents !== o.cents || (w.day != null && o.day != null && w.day !== o.day) || (w.customerId != null && o.customerId != null && w.customerId !== o.customerId);
      if (changed) return { verdict: "changed_in_quickbooks", holdKey, sourceId };
    }
    return { verdict: "ours", holdKey, sourceId };
  }
  if (gone) return { verdict: "copy", holdKey };

  if (o.entity !== "Payment") return { verdict: ctx.mode === "quickbooks_leads" ? "copy" : "billed_in_quickbooks", holdKey };

  // 2. A possible duplicate of a payment of ours.
  const claimed = new Set(
    ctx.holds.filter((h) => h.status === "open" && h.reason === "possible_duplicate" && h.transactionId && h.qboId !== o.id).map((h) => h.transactionId!),
  );
  if (o.customerId && o.day) {
    const match = ctx.ours
      .filter((p) => !claimed.has(p.transactionId) && p.qboId !== o.id)
      .filter((p) => p.customerId === o.customerId && p.cents === o.cents && daysApart(p.day, o.day!) <= DUPLICATE_DAYS)
      .sort((a, b) => daysApart(a.day, o.day!) - daysApart(b.day, o.day!) || (a.transactionId < b.transactionId ? -1 : 1))[0];
    if (match) return { verdict: "possible_duplicate", holdKey, transactionId: match.transactionId };
  }

  // 3–5.
  if (o.intuitPayment && ctx.mode === "quickbooks_leads" && ctx.intuitPayOn) return { verdict: "copy", holdKey };
  if (ctx.offlineRecorder === "bookkeeper") return { verdict: "copy", holdKey };
  return { verdict: "recorded_in_quickbooks", holdKey };
}

/** `"ours" | "copy" | HoldReason` (and `ignored` for a hold a person ignored). */
export function classifyIncoming(o: Incoming, ctx: ClassifyCtx): Verdict {
  return incomingVerdict(o, ctx).verdict;
}

/**
 * Classify a batch in order: a possible duplicate found for one object claims
 * our payment, so a second object does not claim it again.
 */
export function classifyAll(objects: readonly Incoming[], ctx: ClassifyCtx): Classification[] {
  const holds = [...ctx.holds];
  return objects.map((o) => {
    const c = incomingVerdict(o, { ...ctx, holds });
    if (c.verdict === "possible_duplicate" && !holds.some((h) => h.qboId === o.id && h.status === "open")) {
      holds.push({ reason: "possible_duplicate", status: "open", qboEntity: o.entity, qboId: o.id, transactionId: c.transactionId ?? null });
    }
    return c;
  });
}

// ---------------------------------------------------------------------------
// Settling.
// ---------------------------------------------------------------------------

export type SettleResult =
  | { ok: false; error: "not_offered" | "already_settled" }
  | {
      ok: true;
      /** The hold after: `same` on a payment we already wrote stays open until the copy sees theirs gone. */
      hold: { status: "open" | "settled"; decision: HoldDecision };
      /** Set this outbox row `not_needed` with QuickBooks' id (ours takes theirs). */
      outbox?: { dedupeKey: string; status: "not_needed"; qboId: string };
      /** The copy takes this object like any other. */
      copy: boolean;
      /** Ask the person to delete theirs in QuickBooks (its id). */
      deleteInQuickbooks?: string;
      /** Ours is written again (push.ts keys it `…:r<n>`). */
      restore: boolean;
    };

/** What a person's decision does (§3.6). The writer stores it; push.ts follows on the next pass. */
export function settleHold(hold: HoldLite, decision: HoldDecision, state: { outbox: readonly OutboxLite[] }): SettleResult {
  if (hold.status === "settled") return { ok: false, error: "already_settled" };
  if (!DECISIONS_FOR[hold.reason].includes(decision)) return { ok: false, error: "not_offered" };
  const isPayment = (hold.qboEntity ?? (hold.transactionId ? "Payment" : "")) === "Payment";
  if (decision === "restore" && isPayment && hold.reason !== "deleted_in_quickbooks") return { ok: false, error: "not_offered" };

  const settledAs = (extra: Partial<Extract<SettleResult, { ok: true }>> = {}): SettleResult => ({
    ok: true,
    hold: { status: "settled", decision },
    copy: false,
    restore: false,
    ...extra,
  });

  if (decision === "separate") return settledAs({ copy: true });
  if (decision === "ignore") return settledAs();
  if (decision === "restore") return settledAs({ restore: true });

  // same
  if (!hold.transactionId || !hold.qboId) return { ok: false, error: "not_offered" };
  const rows = state.outbox.filter((r) => r.kind === "payment" && r.sourceId === hold.transactionId && !r.dedupeKey.startsWith("wait:"));
  const live = rows.filter((r) => r.status !== "not_needed");
  const written = live.find((r) => r.status === "sent" || r.status === "sending" || r.status === "unknown");
  if (written) return { ok: true, hold: { status: "open", decision }, copy: false, restore: false, deleteInQuickbooks: hold.qboId };
  const key = live[0]?.dedupeKey ?? paymentKeyOf(hold.transactionId);
  return settledAs({ outbox: { dedupeKey: key, status: "not_needed", qboId: hold.qboId } });
}
