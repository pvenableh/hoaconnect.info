/**
 * The QuickBooks mirror (docs/spec-quickbooks.md §5, Decided 1, 4, 5). Pure, in
 * integer cents. QuickBooks leads: every row here is a read-only copy of a
 * QuickBooks object, never written back, and nothing the app does changes it.
 *
 * Sync direction, one way per object:
 * - An invoice becomes one charge per (invoice, fund): a line's class wins,
 *   then its item, else Operating (counted as unmapped). Discounts spread over
 *   the funds pro rata; whatever the lines miss of `TotalAmt` (tax, rounding)
 *   lands in Operating, so the charges always sum to the invoice.
 * - A payment becomes one transaction. The amount it applies to each invoice
 *   is spread over that invoice's charges in the community's apply order;
 *   what is not applied is the member's credit (one `credit` line), so its
 *   allocations sum to `TotalAmt`.
 * - A credit memo becomes one transaction, `method: credit_memo`, held whole
 *   as credit. QuickBooks applies it through a payment's `CreditMemo` lines;
 *   those become `credit_applied` rows under the credit memo's transaction
 *   (they net to zero), funding that payment's invoices before its cash.
 * - A voided or deleted invoice cancels its charges; a voided, deleted or
 *   changed payment or credit memo reverses its rows and, while it still
 *   exists, books them again under the next version.
 *
 * Booking units. A transaction's rows are booked in units: the transaction's
 * own (`<key>`) and, on a credit memo, one per payment that applies it
 * (`<credit memo key>:via:<payment id>`). A unit is booked as a whole and
 * numbered (`v<seq>`, +1 each booking); its reversal carries
 * `refund_ref = <unit>:v<seq>` (core/shared/funds/dedupe.ts). A unit is only
 * rebooked when its source changed, a charge it pays changed, or a charge it
 * pays is now over-allocated; otherwise its rows stay, so a second run of the
 * same input plans nothing.
 *
 * Beside our rows (docs/spec-quickbooks-push.md §4.2): a charge or
 * transaction row whose `origin` is `app` is HOA Connect's. The mirror never
 * updates, voids or reallocates it, and skips QuickBooks' copy of it (the
 * object HOA Connect wrote). A copied payment's invoice resolves to our charge
 * by its `qbo_id` (the row's `invoiceKey`). Allocations of our payments on a
 * copied charge (`MirrorState.appAllocations`) count when what it still owes
 * is worked out; when an invoice is cut below what was paid through us, the
 * extra stays on our payment and is listed in `appOverpaid` (a hold
 * `changed_in_quickbooks`, Q.4).
 */
import { allocatePayment, applyOrderCompare, DEFAULT_APPLY_ORDER, type ApplyOrder } from "../funds/allocate";
import {
  qboAllocationDedupeKey,
  qboBookingRef,
  qboIntentId,
  qboKey,
  type QboEntity,
} from "../funds/dedupe";
import { cents } from "../money/charge-corrections";

// ---------------------------------------------------------------------------
// Intuit's shapes (QuickBooks Online Accounting API, the fields we read).
// ---------------------------------------------------------------------------

export interface QboRef {
  value: string;
  name?: string;
}

export interface QboMetaData {
  CreateTime?: string;
  LastUpdatedTime?: string;
}

export interface QboAddress {
  Id?: string;
  Line1?: string;
  Line2?: string;
  Line3?: string;
  City?: string;
  CountrySubDivisionCode?: string;
  PostalCode?: string;
  Country?: string;
}

export interface QboCustomer {
  Id: string;
  SyncToken?: string;
  DisplayName: string;
  Title?: string;
  GivenName?: string;
  MiddleName?: string;
  FamilyName?: string;
  CompanyName?: string;
  FullyQualifiedName?: string;
  PrimaryEmailAddr?: { Address?: string };
  PrimaryPhone?: { FreeFormNumber?: string };
  BillAddr?: QboAddress;
  ShipAddr?: QboAddress;
  Active?: boolean;
  Job?: boolean;
  ParentRef?: QboRef;
  BillWithParent?: boolean;
  Balance?: number;
  MetaData?: QboMetaData;
  /** CDC: `"Deleted"` on a deleted object. */
  status?: string;
}

export interface QboSalesItemLineDetail {
  ItemRef?: QboRef;
  ClassRef?: QboRef;
  Qty?: number;
  UnitPrice?: number;
  TaxCodeRef?: QboRef;
  ServiceDate?: string;
}

export interface QboDiscountLineDetail {
  PercentBased?: boolean;
  DiscountPercent?: number;
  DiscountAccountRef?: QboRef;
  ClassRef?: QboRef;
}

export interface QboLine {
  Id?: string;
  LineNum?: number;
  Description?: string;
  Amount?: number;
  DetailType: "SalesItemLineDetail" | "SubTotalLineDetail" | "DiscountLineDetail" | "DescriptionOnly" | "GroupLineDetail" | string;
  SalesItemLineDetail?: QboSalesItemLineDetail;
  DiscountLineDetail?: QboDiscountLineDetail;
  GroupLineDetail?: { GroupItemRef?: QboRef; Quantity?: number; Line?: QboLine[] };
  SubTotalLineDetail?: Record<string, unknown>;
}

export interface QboLinkedTxn {
  TxnId: string;
  TxnType: "Invoice" | "CreditMemo" | "JournalEntry" | string;
  TxnLineId?: string;
}

export interface QboInvoice {
  Id: string;
  SyncToken?: string;
  DocNumber?: string;
  TxnDate?: string;
  DueDate?: string;
  CustomerRef: QboRef;
  Line?: QboLine[];
  TotalAmt?: number;
  Balance?: number;
  /** Transaction-level class (class tracking "one per transaction"). */
  ClassRef?: QboRef;
  /** Location. */
  DepartmentRef?: QboRef;
  TxnTaxDetail?: { TotalTax?: number };
  PrivateNote?: string;
  CustomerMemo?: { value?: string };
  LinkedTxn?: QboLinkedTxn[];
  MetaData?: QboMetaData;
  status?: string;
}

export interface QboPaymentLine {
  Amount?: number;
  LinkedTxn?: QboLinkedTxn[];
}

export interface QboPayment {
  Id: string;
  SyncToken?: string;
  TxnDate?: string;
  CustomerRef: QboRef;
  TotalAmt?: number;
  UnappliedAmt?: number;
  PaymentRefNum?: string;
  PaymentMethodRef?: QboRef;
  DepositToAccountRef?: QboRef;
  Line?: QboPaymentLine[];
  PrivateNote?: string;
  MetaData?: QboMetaData;
  status?: string;
}

export interface QboCreditMemo {
  Id: string;
  SyncToken?: string;
  DocNumber?: string;
  TxnDate?: string;
  CustomerRef: QboRef;
  Line?: QboLine[];
  TotalAmt?: number;
  RemainingCredit?: number;
  Balance?: number;
  ClassRef?: QboRef;
  PrivateNote?: string;
  CustomerMemo?: { value?: string };
  MetaData?: QboMetaData;
  status?: string;
}

// ---------------------------------------------------------------------------
// Context and drafts.
// ---------------------------------------------------------------------------

export type RequestType = "monthly_dues" | "assessment" | "late_fee" | "other";
export type HoldReason = "customer_unmatched" | "before_cutover" | "invoice_not_mirrored";
export type TxMethod = "check" | "ach" | "cash" | "money_order" | "wire" | "other" | "credit_memo";

/** A `quickbooks_customer_map` row, by QuickBooks customer id. */
export interface CustomerLink {
  memberId: string | null;
  unitId: string | null;
  status?: "unmatched" | "suggested" | "confirmed" | "ignored" | string | null;
}

/** `quickbooks_fund_map`, by QuickBooks id. A null fund is Operating (mapped); a missing entry is unmapped. */
export interface FundMapping {
  classes?: Record<string, { fundId: string | null }>;
  items?: Record<string, { fundId: string | null; requestType?: RequestType | null }>;
}

export interface MirrorCtx {
  realm: string;
  operatingFundId: string;
  /** Nothing dated before it is imported (company change). */
  cutoverDate?: string | null;
  customers: Record<string, CustomerLink>;
  funds?: FundMapping;
  /** For charge titles on invoices that span funds. */
  fundNames?: Record<string, string>;
  order?: ApplyOrder;
}

/** One charge to write: one per (invoice, fund). */
export interface ChargeDraft {
  key: string;
  invoiceKey: string;
  realm: string;
  invoiceId: string;
  /** Resolved: Operating's id when the lines map to Operating. */
  fundId: string;
  memberId: string;
  unitId: string | null;
  requestType: RequestType;
  title: string;
  description: string | null;
  amountCents: number;
  dueDate: string | null;
  txnDate: string | null;
  source: "quickbooks";
  sourceId: string;
  updatedAt: string | null;
  syncToken: string | null;
  unmappedLines: number;
}

export interface InvoiceDraft {
  entity: "Invoice";
  key: string;
  qboId: string;
  updatedAt: string | null;
  syncToken: string | null;
  status: "live" | "voided" | "held";
  held?: HoldReason;
  charges: ChargeDraft[];
  unmappedLines: number;
}

/** A payment or credit memo, normalized: what its transaction is booked from. */
export interface TxDraft {
  entity: "Payment" | "CreditMemo";
  key: string;
  realm: string;
  qboId: string;
  /** `stripe_payment_intent_id`, the transaction's replay key. */
  intentId: string;
  updatedAt: string | null;
  syncToken: string | null;
  status: "live" | "voided" | "held";
  held?: HoldReason;
  memberId: string | null;
  unitId: string | null;
  date: string | null;
  amountCents: number;
  method: TxMethod;
  reference: string | null;
  description: string | null;
  /** Payment: cents applied per invoice, from its `LinkedTxn` lines. */
  invoiceApps: Array<{ invoiceId: string; cents: number }>;
  /** Payment: credit memo cents it applies (QuickBooks' `CreditMemo` lines). */
  creditMemoApps: Array<{ creditMemoId: string; cents: number }>;
}

export type MirrorDraft = InvoiceDraft | TxDraft;

/** One allocation line, keyed by the charge's mirror key (the worker resolves ids). */
export interface MirrorLine {
  kind: "payment" | "credit" | "credit_applied" | "refund";
  chargeKey: string | null;
  fundId: string;
  cents: number;
}

export interface PlannedLine extends MirrorLine {
  dedupeKey: string;
}

// ---------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------

/** The mirror key of a QuickBooks object; with `fundId`, of one invoice's charge in that fund. */
export const mirrorKey = (realm: string, entity: QboEntity, id: string, fundId?: string): string => qboKey(realm, entity, id, fundId);

const day = (d: string | null | undefined): string | null => (d ? String(d).slice(0, 10) : null);

/** Numeric ids compare as numbers (QuickBooks ids are numeric strings), others as strings. */
function cmpId(a: string, b: string): number {
  const na = /^\d+$/.test(a) ? Number(a) : NaN;
  const nb = /^\d+$/.test(b) ? Number(b) : NaN;
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether `a` is strictly newer than `b`. A missing stamp is never newer; anything beats none. */
function newer(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!b) return true;
  if (!a) return false;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) return ta > tb;
  return a > b;
}

/** QuickBooks voids by zeroing the amounts and writing "Voided" in the private note. */
function isVoided(o: { TotalAmt?: number; PrivateNote?: string }): boolean {
  return cents(o.TotalAmt) === 0 && /\bvoided\b/i.test(o.PrivateNote ?? "");
}

function heldBy(ctx: MirrorCtx, customerId: string | undefined, txnDate: string | null): HoldReason | null {
  const cut = day(ctx.cutoverDate);
  if (cut && txnDate && txnDate < cut) return "before_cutover";
  const link = customerId ? ctx.customers[customerId] : undefined;
  if (!link || link.status !== "confirmed" || !link.memberId) return "customer_unmatched";
  return null;
}

/** Split `total` over `weights` in proportion, largest remainder, earlier first on ties. */
function spread(total: number, weights: number[]): number[] {
  const w = weights.map((x) => Math.max(0, x));
  const sum = w.reduce((s, x) => s + x, 0);
  if (sum <= 0 || total <= 0) return w.map(() => 0);
  const t = Math.min(total, sum);
  const raw = w.map((x) => (t * x) / sum);
  const out = raw.map((x) => Math.floor(x));
  let left = t - out.reduce((s, x) => s + x, 0);
  const order = raw.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (out[i]! < w[i]!) {
      out[i]! += 1;
      left -= 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Invoices → charges.
// ---------------------------------------------------------------------------

interface FlatLine {
  kind: "sale" | "discount";
  cents: number;
  classId: string | null;
  itemId: string | null;
}

function flatten(lines: QboLine[] | undefined, out: FlatLine[] = []): FlatLine[] {
  for (const l of lines ?? []) {
    if (l.DetailType === "SalesItemLineDetail") {
      out.push({
        kind: "sale",
        cents: cents(l.Amount),
        classId: l.SalesItemLineDetail?.ClassRef?.value ?? null,
        itemId: l.SalesItemLineDetail?.ItemRef?.value ?? null,
      });
    } else if (l.DetailType === "GroupLineDetail") {
      const inner = l.GroupLineDetail?.Line;
      if (inner?.length) flatten(inner, out);
      else out.push({ kind: "sale", cents: cents(l.Amount), classId: null, itemId: l.GroupLineDetail?.GroupItemRef?.value ?? null });
    } else if (l.DetailType === "DiscountLineDetail") {
      out.push({ kind: "discount", cents: Math.abs(cents(l.Amount)), classId: l.DiscountLineDetail?.ClassRef?.value ?? null, itemId: null });
    }
    // SubTotalLineDetail and DescriptionOnly carry no money of their own.
  }
  return out;
}

function invoiceDraft(inv: QboInvoice, ctx: MirrorCtx): InvoiceDraft {
  const key = mirrorKey(ctx.realm, "Invoice", inv.Id);
  const base = {
    entity: "Invoice" as const,
    key,
    qboId: inv.Id,
    updatedAt: inv.MetaData?.LastUpdatedTime ?? null,
    syncToken: inv.SyncToken ?? null,
  };
  const txnDate = day(inv.TxnDate);
  if (isVoided(inv)) return { ...base, status: "voided", charges: [], unmappedLines: 0 };
  const held = heldBy(ctx, inv.CustomerRef?.value, txnDate);
  if (held) return { ...base, status: "held", held, charges: [], unmappedLines: 0 };

  const op = ctx.operatingFundId;
  const classes = ctx.funds?.classes ?? {};
  const items = ctx.funds?.items ?? {};
  const txnClass = inv.ClassRef?.value ?? null;
  const groups = new Map<string, { cents: number; best: number; type: RequestType }>();
  const group = (fundId: string) => {
    let g = groups.get(fundId);
    if (!g) {
      g = { cents: 0, best: -1, type: "other" };
      groups.set(fundId, g);
    }
    return g;
  };
  let unmapped = 0;
  const flat = flatten(inv.Line);

  for (const l of flat) {
    if (l.kind !== "sale") continue;
    const cls = l.classId ?? txnClass;
    const item = l.itemId ? items[l.itemId] : undefined;
    let fundId: string;
    if (cls && classes[cls]) fundId = classes[cls]!.fundId ?? op;
    else if (item) fundId = item.fundId ?? op;
    else {
      fundId = op;
      if (l.cents !== 0) unmapped += 1;
    }
    const g = group(fundId);
    g.cents += l.cents;
    if (l.cents > g.best) {
      g.best = l.cents;
      g.type = item?.requestType ?? "other";
    }
  }

  const shrink = (amount: number) => {
    const list = [...groups.values()];
    const parts = spread(amount, list.map((g) => g.cents));
    list.forEach((g, i) => (g.cents -= parts[i]!));
  };
  for (const l of flat) {
    if (l.kind !== "discount" || l.cents <= 0) continue;
    const cls = l.classId ?? null;
    const target = cls && classes[cls] ? groups.get(classes[cls]!.fundId ?? op) : undefined;
    if (target && target.cents >= l.cents) target.cents -= l.cents;
    else shrink(l.cents);
  }

  // Tax, rounding, lines we do not read: the charges must sum to the invoice.
  const total = inv.TotalAmt == null ? [...groups.values()].reduce((s, g) => s + g.cents, 0) : cents(inv.TotalAmt);
  const diff = total - [...groups.values()].reduce((s, g) => s + g.cents, 0);
  if (diff > 0) group(op).cents += diff;
  else if (diff < 0) shrink(-diff);

  const link = ctx.customers[inv.CustomerRef.value]!;
  const live = [...groups.entries()].filter(([, g]) => g.cents > 0);
  const doc = inv.DocNumber || inv.Id;
  const charges: ChargeDraft[] = live.map(([fundId, g]) => {
    const fundName = ctx.fundNames?.[fundId] ?? (fundId === op ? "Operating" : null);
    return {
      key: mirrorKey(ctx.realm, "Invoice", inv.Id, fundId),
      invoiceKey: key,
      realm: ctx.realm,
      invoiceId: inv.Id,
      fundId,
      memberId: link.memberId!,
      unitId: link.unitId ?? null,
      requestType: g.type,
      title: live.length > 1 && fundName ? `Invoice ${doc} · ${fundName}` : `Invoice ${doc}`,
      description: inv.CustomerMemo?.value?.trim() || null,
      amountCents: g.cents,
      dueDate: day(inv.DueDate) ?? txnDate,
      txnDate,
      source: "quickbooks",
      sourceId: inv.Id,
      updatedAt: base.updatedAt,
      syncToken: base.syncToken,
      unmappedLines: unmapped,
    };
  });
  return { ...base, status: "live", charges, unmappedLines: unmapped };
}

/**
 * One charge per (invoice, fund), or why the invoice is held. A voided invoice
 * has no charges (`voided: true`).
 */
export function invoiceToCharges(
  inv: QboInvoice,
  ctx: MirrorCtx,
): { charges: ChargeDraft[]; unmappedLines: number; voided?: true } | { held: "customer_unmatched" | "before_cutover" } {
  const d = invoiceDraft(inv, ctx);
  if (d.status === "held") return { held: d.held as "customer_unmatched" | "before_cutover" };
  if (d.status === "voided") return { charges: [], unmappedLines: 0, voided: true };
  return { charges: d.charges, unmappedLines: d.unmappedLines };
}

// ---------------------------------------------------------------------------
// Payments and credit memos → transactions.
// ---------------------------------------------------------------------------

function methodOf(ref: QboRef | undefined): TxMethod {
  const n = (ref?.name ?? "").toLowerCase();
  if (/che(ck|que)/.test(n) && !/e-?check/.test(n)) return "check";
  if (/\bcash\b/.test(n)) return "cash";
  if (/money\s*order/.test(n)) return "money_order";
  if (/\bwire\b/.test(n)) return "wire";
  if (/\bach\b|e-?check|bank transfer|direct debit/.test(n)) return "ach";
  return "other";
}

function txBase(
  entity: "Payment" | "CreditMemo",
  o: { Id: string; SyncToken?: string; TxnDate?: string; CustomerRef: QboRef; TotalAmt?: number; PrivateNote?: string; MetaData?: QboMetaData },
  ctx: MirrorCtx,
): TxDraft {
  const date = day(o.TxnDate);
  const link = ctx.customers[o.CustomerRef?.value];
  const voided = isVoided(o);
  const held = voided ? null : heldBy(ctx, o.CustomerRef?.value, date);
  return {
    entity,
    key: mirrorKey(ctx.realm, entity, o.Id),
    realm: ctx.realm,
    qboId: o.Id,
    intentId: qboIntentId(ctx.realm, entity, o.Id),
    updatedAt: o.MetaData?.LastUpdatedTime ?? null,
    syncToken: o.SyncToken ?? null,
    status: voided ? "voided" : held ? "held" : "live",
    ...(held ? { held } : {}),
    memberId: link?.memberId ?? null,
    unitId: link?.unitId ?? null,
    date,
    amountCents: Math.max(0, cents(o.TotalAmt)),
    method: "other",
    reference: null,
    description: o.PrivateNote?.trim() || null,
    invoiceApps: [],
    creditMemoApps: [],
  };
}

function paymentDraft(p: QboPayment, ctx: MirrorCtx): TxDraft {
  const d = txBase("Payment", p, ctx);
  d.method = methodOf(p.PaymentMethodRef);
  d.reference = p.PaymentRefNum?.trim() || null;
  if (d.status === "voided") return d;
  const inv = new Map<string, number>();
  const cm = new Map<string, number>();
  for (const line of p.Line ?? []) {
    const amt = Math.max(0, cents(line.Amount));
    const lt = (line.LinkedTxn ?? []).find((t) => t.TxnType === "Invoice" || t.TxnType === "CreditMemo");
    if (!lt || amt <= 0) continue;
    const m = lt.TxnType === "Invoice" ? inv : cm;
    m.set(lt.TxnId, (m.get(lt.TxnId) ?? 0) + amt);
  }
  d.invoiceApps = [...inv].map(([invoiceId, c]) => ({ invoiceId, cents: c })).sort((a, b) => cmpId(a.invoiceId, b.invoiceId));
  d.creditMemoApps = [...cm].map(([creditMemoId, c]) => ({ creditMemoId, cents: c })).sort((a, b) => cmpId(a.creditMemoId, b.creditMemoId));
  return d;
}

function creditMemoDraft(c: QboCreditMemo, ctx: MirrorCtx): TxDraft {
  const d = txBase("CreditMemo", c, ctx);
  d.method = "credit_memo";
  d.reference = c.DocNumber?.trim() || null;
  return d;
}

/** A charge as booking reads it. */
export interface ChargeLite {
  key: string;
  invoiceKey: string;
  fundId: string;
  amountCents: number;
  /** Defaults to the whole amount. */
  remainingCents?: number;
  dueDate: string | null;
  requestType: string | null;
  canceled?: boolean;
}

interface BookDeps {
  realm: string;
  order: ApplyOrder;
  operatingFundId: string;
  chargesOf: (invoiceKey: string) => ChargeLite[];
  remaining: Map<string, number>;
  /** Credit a credit memo still holds for this payment; null when it is not mirrored (its lines are then skipped). */
  creditAvailable: (creditMemoKey: string, wanted: number) => number | null;
  useCredit: (creditMemoKey: string, cents: number) => void;
}

interface PaymentBooking {
  base: MirrorLine[];
  apps: Array<{ creditMemoKey: string; lines: MirrorLine[] }>;
}

/**
 * Book one payment: spread each invoice's amount over its charges (apply
 * order, at most what each still owes), fund the picks with the credit memos
 * it applies first, then cash; the cash picks are capped at the payment and
 * the rest of the payment is credit. Mutates `deps.remaining`.
 */
function bookPayment(d: TxDraft, deps: BookDeps): PaymentBooking {
  const { order, operatingFundId: op, remaining } = deps;
  const meta = new Map<string, ChargeLite>();
  const picks = new Map<string, number>();
  for (const app of d.invoiceApps) {
    const invKey = mirrorKey(deps.realm, "Invoice", app.invoiceId);
    const open = deps
      .chargesOf(invKey)
      .filter((c) => !c.canceled)
      .map((c) => {
        meta.set(c.key, c);
        return { id: c.key, fundId: c.fundId, remainingCents: remaining.get(c.key) ?? 0, dueDate: c.dueDate, requestType: c.requestType, createdAt: null };
      });
    const { lines } = allocatePayment({ amountCents: app.cents, charges: open, order, operatingFundId: op });
    for (const l of lines) {
      if (!l.chargeId) continue;
      picks.set(l.chargeId, (picks.get(l.chargeId) ?? 0) + l.amountCents);
      remaining.set(l.chargeId, (remaining.get(l.chargeId) ?? 0) - l.amountCents);
    }
  }
  const cmp = applyOrderCompare(order);
  const list = [...picks]
    .map(([key, c]) => ({ key, cents: c, m: meta.get(key)! }))
    .sort((a, b) =>
      cmp(
        { id: a.key, dueDate: a.m.dueDate, requestType: a.m.requestType, createdAt: null },
        { id: b.key, dueDate: b.m.dueDate, requestType: b.m.requestType, createdAt: null },
      ),
    );

  const apps: PaymentBooking["apps"] = [];
  for (const cm of d.creditMemoApps) {
    const cmKey = mirrorKey(deps.realm, "CreditMemo", cm.creditMemoId);
    const avail = deps.creditAvailable(cmKey, cm.cents);
    if (avail == null) continue;
    let want = Math.min(cm.cents, Math.max(0, avail));
    const lines: MirrorLine[] = [];
    let taken = 0;
    for (const p of list) {
      if (want <= 0) break;
      const t = Math.min(p.cents, want);
      if (t <= 0) continue;
      p.cents -= t;
      want -= t;
      taken += t;
      lines.push({ kind: "credit_applied", chargeKey: p.key, fundId: p.m.fundId, cents: t });
    }
    if (taken > 0) {
      lines.push({ kind: "credit_applied", chargeKey: null, fundId: op, cents: -taken });
      apps.push({ creditMemoKey: cmKey, lines });
      deps.useCredit(cmKey, taken);
    }
  }

  // Cash: never more than the payment (QuickBooks' own lines should agree;
  // if they do not, the latest picks give way and those charges stay owed).
  let over = list.reduce((s, p) => s + p.cents, 0) - d.amountCents;
  for (let i = list.length - 1; i >= 0 && over > 0; i--) {
    const p = list[i]!;
    const t = Math.min(p.cents, over);
    p.cents -= t;
    over -= t;
    remaining.set(p.key, (remaining.get(p.key) ?? 0) + t);
  }
  const base: MirrorLine[] = list.filter((p) => p.cents > 0).map((p) => ({ kind: "payment", chargeKey: p.key, fundId: p.m.fundId, cents: p.cents }));
  const credit = d.amountCents - base.reduce((s, l) => s + l.cents, 0);
  if (credit > 0) base.push({ kind: "credit", chargeKey: null, fundId: op, cents: credit });
  return { base, apps };
}

type TxResult =
  | {
      tx: TxDraft;
      picks: Array<{ chargeKey: string; cents: number }>;
      unappliedCents: number;
      creditMemoPicks: Array<{ creditMemoKey: string; picks: Array<{ chargeKey: string; cents: number }> }>;
    }
  | { held: HoldReason };

/**
 * A payment's transaction and its split: `picks` are the cash lines (for
 * `allocateExplicit`), `unappliedCents` the credit, `creditMemoPicks` what
 * each credit memo it applies pays. `charges` are the open charges of the
 * invoices it pays (with what they still owe); credit memos are trusted for
 * the amount the payment applies unless `creditAvailable` says otherwise.
 */
export function paymentToTransaction(
  p: QboPayment,
  ctx: MirrorCtx & { charges?: ChargeLite[]; creditAvailable?: Record<string, number> },
): TxResult {
  const d = paymentDraft(p, ctx);
  if (d.status === "held") return { held: d.held! };
  if (d.status === "voided") return { tx: d, picks: [], unappliedCents: 0, creditMemoPicks: [] };
  const charges = ctx.charges ?? [];
  const avail = new Map(Object.entries(ctx.creditAvailable ?? {}));
  const booked = bookPayment(d, {
    realm: ctx.realm,
    order: ctx.order ?? DEFAULT_APPLY_ORDER,
    operatingFundId: ctx.operatingFundId,
    chargesOf: (k) => charges.filter((c) => c.invoiceKey === k),
    remaining: new Map(charges.map((c) => [c.key, c.remainingCents ?? c.amountCents])),
    creditAvailable: (k, wanted) => (avail.has(k) ? avail.get(k)! : wanted),
    useCredit: (k, n) => {
      if (avail.has(k)) avail.set(k, avail.get(k)! - n);
    },
  });
  const pick = (ls: MirrorLine[]) => ls.filter((l) => l.chargeKey && l.cents > 0).map((l) => ({ chargeKey: l.chargeKey!, cents: l.cents }));
  return {
    tx: d,
    picks: pick(booked.base),
    unappliedCents: booked.base.filter((l) => l.kind === "credit").reduce((s, l) => s + l.cents, 0),
    creditMemoPicks: booked.apps.map((a) => ({ creditMemoKey: a.creditMemoKey, picks: pick(a.lines) })),
  };
}

/** A credit memo's transaction: `method: credit_memo`, held whole as credit until a payment applies it. */
export function creditMemoToTransaction(c: QboCreditMemo, ctx: MirrorCtx): TxResult {
  const d = creditMemoDraft(c, ctx);
  if (d.status === "held") return { held: d.held! };
  if (d.status === "voided") return { tx: d, picks: [], unappliedCents: 0, creditMemoPicks: [] };
  return { tx: d, picks: [], unappliedCents: d.amountCents, creditMemoPicks: [] };
}

/** Normalize a page or a change set. Objects CDC marks `Deleted` come back as keys. */
export function toDrafts(
  batch: { invoices?: QboInvoice[]; payments?: QboPayment[]; creditMemos?: QboCreditMemo[] },
  ctx: MirrorCtx,
): { drafts: MirrorDraft[]; deletedKeys: string[] } {
  const drafts: MirrorDraft[] = [];
  const deletedKeys: string[] = [];
  const take = <T extends { Id: string; status?: string }>(list: T[] | undefined, entity: QboEntity, f: (o: T) => MirrorDraft) => {
    for (const o of list ?? []) {
      if (String(o.status ?? "").toLowerCase() === "deleted") deletedKeys.push(mirrorKey(ctx.realm, entity, o.Id));
      else drafts.push(f(o));
    }
  };
  take(batch.invoices, "Invoice", (o) => invoiceDraft(o, ctx));
  take(batch.creditMemos, "CreditMemo", (o) => creditMemoDraft(o, ctx));
  take(batch.payments, "Payment", (o) => paymentDraft(o, ctx));
  return { drafts, deletedKeys };
}

// ---------------------------------------------------------------------------
// Planning.
// ---------------------------------------------------------------------------

export type CancelCause = "voided" | "deleted" | "held" | "changed";

/** Who made a row: the mirror (`quickbooks`), or HOA Connect (`app`). Null and absent read as the mirror's. */
export type RowOrigin = "app" | "quickbooks" | null;

/** A charge as stored: the mirror's, or ours (`origin: app`, keyed by the invoice we wrote). */
export interface MirrorChargeRow extends Omit<ChargeDraft, "source"> {
  /** `payment_requests.source`, as read from the row. */
  source: ChargeDraft["source"] | string | null;
  origin?: RowOrigin;
  canceled: boolean;
  canceledBy?: CancelCause | null;
}

/** A transaction as stored: the draft it was last written from (kept in its metadata). */
export interface MirrorTxRow {
  draft: TxDraft;
  state: "live" | "voided" | "deleted" | "held";
  origin?: RowOrigin;
}

/** One booking unit's current rows (empty once reversed). */
export interface MirrorUnitRow {
  key: string;
  transactionKey: string;
  /** The payment for a `via` unit; the transaction itself otherwise. */
  ownerKey: string;
  seq: number;
  date: string | null;
  memberId: string | null;
  lines: MirrorLine[];
}

export interface MirrorState {
  charges: MirrorChargeRow[];
  transactions: MirrorTxRow[];
  units: MirrorUnitRow[];
  /** What our payments (origin `app`) hold on these charges, by charge key. */
  appAllocations?: Array<{ chargeKey: string; cents: number }>;
}

export interface Reallocation {
  unitKey: string;
  transactionKey: string;
  ownerKey: string;
  memberId: string | null;
  reverse: { seq: number; refundRef: string; date: string | null; lines: PlannedLine[] } | null;
  book: { seq: number; date: string | null; lines: PlannedLine[] } | null;
}

export interface MirrorPlan {
  creates: { charges: ChargeDraft[]; transactions: TxDraft[] };
  updates: { charges: ChargeDraft[]; transactions: TxDraft[] };
  voids: {
    charges: Array<{ key: string; reason: string; cause: CancelCause; updatedAt: string | null }>;
    transactions: Array<{ key: string; reason: string; state: "voided" | "deleted" | "held"; draft: TxDraft | null }>;
  };
  reallocations: Reallocation[];
  held: Array<{ key: string; reason: HoldReason }>;
  /** Drafts not newer than what is stored, and QuickBooks' copies of our rows. */
  skipped: string[];
  /** Copied charges our payments hold more on than the invoice now asks. */
  appOverpaid: Array<{ chargeKey: string; cents: number }>;
  counts: { created: number; updated: number; voided: number; held: number; unmapped: number };
}

export interface PlanCtx {
  operatingFundId: string;
  order?: ApplyOrder;
}

const REASON: Record<CancelCause, string> = {
  voided: "Voided in QuickBooks",
  deleted: "Deleted in QuickBooks",
  held: "Held: the QuickBooks customer is not matched",
  changed: "Changed in QuickBooks",
};

const entityOf = (key: string): string => key.split(":")[2] ?? "";

const chargeDiffers = (a: Omit<ChargeDraft, "source">, b: ChargeDraft) =>
  a.amountCents !== b.amountCents ||
  a.fundId !== b.fundId ||
  a.memberId !== b.memberId ||
  a.unitId !== b.unitId ||
  a.requestType !== b.requestType ||
  a.title !== b.title ||
  a.description !== b.description ||
  a.dueDate !== b.dueDate;

const appsSig = (d: TxDraft) =>
  JSON.stringify([d.invoiceApps.map((a) => [a.invoiceId, a.cents]), d.creditMemoApps.map((a) => [a.creditMemoId, a.cents])]);

const txDiffers = (a: TxDraft, b: TxDraft) =>
  a.amountCents !== b.amountCents ||
  a.memberId !== b.memberId ||
  a.unitId !== b.unitId ||
  a.date !== b.date ||
  a.method !== b.method ||
  a.reference !== b.reference ||
  a.description !== b.description ||
  appsSig(a) !== appsSig(b);

function normLines(lines: MirrorLine[]): MirrorLine[] {
  const m = new Map<string, MirrorLine>();
  for (const l of lines) {
    const k = `${l.kind}|${l.chargeKey ?? ""}|${l.fundId}`;
    const cur = m.get(k);
    if (cur) cur.cents += l.cents;
    else m.set(k, { ...l });
  }
  return [...m.values()].filter((l) => l.cents !== 0).sort((a, b) => {
    const ka = `${a.kind}|${a.chargeKey ?? ""}|${a.fundId}`;
    const kb = `${b.kind}|${b.chargeKey ?? ""}|${b.fundId}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

const sameLines = (a: MirrorLine[], b: MirrorLine[]) => JSON.stringify(normLines(a)) === JSON.stringify(normLines(b));

/**
 * What to write so the mirror matches QuickBooks: charge creates, updates and
 * cancels; transaction creates, updates and voids; and per booking unit, the
 * rows to reverse and book. Drafts no newer than what is stored are skipped
 * (held rows are always looked at again: matching a customer releases them).
 * Deleted objects come as mirror keys. Deterministic: the same state and input
 * give the same plan, and the state the plan leads to plans nothing.
 */
export function planUpserts(existing: MirrorState, incoming: MirrorDraft[], deletedKeys: string[], ctx: PlanCtx): MirrorPlan {
  const op = ctx.operatingFundId;
  const order = ctx.order ?? DEFAULT_APPLY_ORDER;
  const plan: MirrorPlan = {
    creates: { charges: [], transactions: [] },
    updates: { charges: [], transactions: [] },
    voids: { charges: [], transactions: [] },
    reallocations: [],
    held: [],
    skipped: [],
    appOverpaid: [],
    counts: { created: 0, updated: 0, voided: 0, held: 0, unmapped: 0 },
  };
  const deleted = new Set(deletedKeys);
  const ours = (r: { origin?: RowOrigin } | undefined) => r?.origin === "app";
  const appPaid = new Map<string, number>();
  for (const a of existing.appAllocations ?? []) appPaid.set(a.chargeKey, (appPaid.get(a.chargeKey) ?? 0) + a.cents);
  const app = (key: string) => appPaid.get(key) ?? 0;

  // Latest draft per key.
  const latest = new Map<string, MirrorDraft>();
  for (const d of incoming) {
    const cur = latest.get(d.key);
    if (!cur || !newer(cur.updatedAt, d.updatedAt)) latest.set(d.key, d);
  }
  const drafts = [...latest.values()].filter((d) => !deleted.has(d.key)).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  // ---- Charges ------------------------------------------------------------
  const charges = new Map(existing.charges.map((c) => [c.key, { ...c }]));
  const byInvoice = new Map<string, MirrorChargeRow[]>();
  for (const c of charges.values()) {
    const list = byInvoice.get(c.invoiceKey) ?? [];
    list.push(c);
    byInvoice.set(c.invoiceKey, list);
  }
  const dirtyInvoices = new Set<string>();
  const cancel = (row: MirrorChargeRow, cause: CancelCause, updatedAt: string | null) => {
    if (ours(row)) return;
    if (row.canceled && row.canceledBy === cause) return;
    if (row.canceled && cause !== "deleted") return;
    plan.voids.charges.push({ key: row.key, reason: REASON[cause], cause, updatedAt });
    charges.set(row.key, { ...row, canceled: true, canceledBy: cause, updatedAt: updatedAt ?? row.updatedAt });
    dirtyInvoices.add(row.invoiceKey);
  };

  for (const d of drafts) {
    if (d.entity !== "Invoice") continue;
    const rows = byInvoice.get(d.key) ?? [];
    if (rows.some((r) => r.canceledBy === "deleted" || ours(r))) {
      plan.skipped.push(d.key);
      continue;
    }
    const stamped = rows.filter((r) => !(r.canceled && r.canceledBy === "held"));
    const stamp = stamped.reduce<string | null>((m, r) => (m && !newer(r.updatedAt, m) ? m : r.updatedAt), null);
    if (stamped.length && !newer(d.updatedAt, stamp)) {
      plan.skipped.push(d.key);
      continue;
    }
    if (d.status === "held") {
      plan.held.push({ key: d.key, reason: d.held! });
      for (const r of rows) if (!r.canceled) cancel(r, "held", r.updatedAt);
      continue;
    }
    plan.counts.unmapped += d.unmappedLines;
    const want = d.status === "voided" ? [] : d.charges;
    const wantKeys = new Set(want.map((c) => c.key));
    for (const c of want) {
      const row = charges.get(c.key);
      if (!row) {
        plan.creates.charges.push(c);
        charges.set(c.key, { ...c, canceled: false, canceledBy: null });
        dirtyInvoices.add(c.invoiceKey);
      } else if (row.canceled || chargeDiffers(row, c)) {
        plan.updates.charges.push(c);
        charges.set(c.key, { ...c, canceled: false, canceledBy: null });
        dirtyInvoices.add(c.invoiceKey);
      }
    }
    for (const r of rows) if (!wantKeys.has(r.key)) cancel(r, d.status === "voided" ? "voided" : "changed", d.updatedAt);
  }
  for (const k of [...deleted].sort()) {
    if (entityOf(k) !== "Invoice") continue;
    for (const r of byInvoice.get(k) ?? []) cancel(r, "deleted", r.updatedAt);
  }

  const chargesByInvoice = new Map<string, MirrorChargeRow[]>();
  for (const c of charges.values()) {
    const list = chargesByInvoice.get(c.invoiceKey) ?? [];
    list.push(c);
    chargesByInvoice.set(c.invoiceKey, list);
  }
  for (const list of chargesByInvoice.values()) list.sort((a, b) => (a.key < b.key ? -1 : 1));
  const activeCharge = (key: string | null) => {
    const c = key ? charges.get(key) : undefined;
    return c && !c.canceled ? c : null;
  };

  // ---- Transactions ---------------------------------------------------------
  const txs = new Map(existing.transactions.map((t) => [t.draft.key, { ...t }]));
  const dirtyTx = new Set<string>();
  const goneTx = (key: string, state: "voided" | "deleted" | "held", draft: TxDraft, reason: string) => {
    const row = txs.get(key);
    if (ours(row)) return;
    if (row?.state === "live") {
      plan.voids.transactions.push({ key, reason, state, draft: state === "deleted" ? null : draft });
      dirtyTx.add(key);
    }
    if (row) txs.set(key, { draft, state });
  };
  for (const d of drafts) {
    if (d.entity === "Invoice") continue;
    const row = txs.get(d.key);
    if (ours(row) || row?.state === "deleted" || (row && row.state !== "held" && !newer(d.updatedAt, row.draft.updatedAt))) {
      plan.skipped.push(d.key);
      continue;
    }
    let status = d.status;
    let held = d.held;
    if (status === "live" && d.entity === "Payment") {
      const missing = d.invoiceApps.some((a) => !(chargesByInvoice.get(mirrorKey(d.realm, "Invoice", a.invoiceId)) ?? []).length);
      if (missing) {
        status = "held";
        held = "invoice_not_mirrored";
      }
    }
    if (status === "held") {
      plan.held.push({ key: d.key, reason: held! });
      goneTx(d.key, "held", d, `Held in QuickBooks sync: ${held}`);
      continue;
    }
    if (status === "voided") {
      goneTx(d.key, "voided", d, REASON.voided);
      continue;
    }
    if (!row) {
      plan.creates.transactions.push(d);
      dirtyTx.add(d.key);
    } else if (row.state !== "live" || txDiffers(row.draft, d)) {
      plan.updates.transactions.push(d);
      dirtyTx.add(d.key);
    }
    txs.set(d.key, { draft: d, state: "live" });
  }
  for (const k of [...deleted].sort()) {
    const row = txs.get(k);
    if (row) goneTx(k, "deleted", row.draft, REASON.deleted);
  }

  // ---- Units --------------------------------------------------------------
  const live = [...txs.values()].filter((t) => t.state === "live" && !ours(t)).map((t) => t.draft);
  const liveKeys = new Set(live.map((t) => t.key));
  interface Want {
    key: string;
    transactionKey: string;
    ownerKey: string;
    memberId: string | null;
    date: string | null;
  }
  const wanted = new Map<string, Want>();
  const viaKey = (cmKey: string, paymentId: string) => `${cmKey}:via:${paymentId}`;
  for (const t of live) {
    wanted.set(t.key, { key: t.key, transactionKey: t.key, ownerKey: t.key, memberId: t.memberId, date: t.date });
    if (t.entity !== "Payment") continue;
    for (const a of t.creditMemoApps) {
      const cmKey = mirrorKey(t.realm, "CreditMemo", a.creditMemoId);
      if (!liveKeys.has(cmKey)) continue;
      const cm = txs.get(cmKey)!.draft;
      const k = viaKey(cmKey, t.qboId);
      wanted.set(k, { key: k, transactionKey: cmKey, ownerKey: t.key, memberId: cm.memberId, date: t.date });
    }
  }
  const units = new Map(existing.units.map((u) => [u.key, u]));

  // Groups: a payment with its `via` units; a credit memo's own unit alone.
  const dirty = new Set<string>(dirtyTx);
  for (const t of live) {
    if (t.entity !== "Payment") continue;
    if (t.invoiceApps.some((a) => dirtyInvoices.has(mirrorKey(t.realm, "Invoice", a.invoiceId)))) dirty.add(t.key);
    if (t.creditMemoApps.some((a) => dirtyTx.has(mirrorKey(t.realm, "CreditMemo", a.creditMemoId)))) dirty.add(t.key);
  }
  const allUnits = () => [...new Set([...units.keys(), ...wanted.keys()])];
  const ownerOf = (k: string) => units.get(k)?.ownerKey ?? wanted.get(k)!.ownerKey;
  const txOf = (k: string) => units.get(k)?.transactionKey ?? wanted.get(k)!.transactionKey;
  for (const u of units.values()) {
    const invalid = u.lines.some((l) => {
      if (!l.chargeKey) return l.fundId !== op;
      const c = activeCharge(l.chargeKey);
      return !c || c.fundId !== l.fundId;
    });
    if (invalid) dirty.add(u.ownerKey);
  }
  const close = () => {
    // A credit memo whose own unit is rebooked takes every payment applying it along.
    for (const k of allUnits()) if (k !== ownerOf(k) && dirty.has(txOf(k))) dirty.add(ownerOf(k));
  };
  close();
  const isClean = (u: MirrorUnitRow) => !dirty.has(u.ownerKey) && !dirty.has(u.transactionKey) && wanted.has(u.key);
  for (;;) {
    const held = new Map<string, number>();
    for (const u of units.values()) {
      if (!isClean(u)) continue;
      for (const l of u.lines) if (l.chargeKey) held.set(l.chargeKey, (held.get(l.chargeKey) ?? 0) + l.cents);
    }
    let grew = false;
    for (const [key, sum] of held) {
      const c = activeCharge(key);
      if (c && sum + app(key) <= c.amountCents) continue;
      for (const u of units.values()) {
        if (isClean(u) && u.lines.some((l) => l.chargeKey === key)) {
          dirty.add(u.ownerKey);
          grew = true;
        }
      }
    }
    close();
    if (!grew) break;
  }

  // What clean units already hold.
  const remaining = new Map<string, number>();
  for (const c of charges.values()) if (!c.canceled) remaining.set(c.key, Math.max(0, c.amountCents - app(c.key)));
  const creditHeld = new Map<string, number>();
  for (const u of units.values()) {
    if (!isClean(u)) continue;
    for (const l of u.lines) {
      if (l.chargeKey) remaining.set(l.chargeKey, (remaining.get(l.chargeKey) ?? 0) - l.cents);
      else creditHeld.set(u.transactionKey, (creditHeld.get(u.transactionKey) ?? 0) + l.cents);
    }
  }

  // Book: credit memos first (their credit funds the payments), then payments; oldest first.
  const byDate = (a: TxDraft, b: TxDraft) => {
    const da = a.date ?? "";
    const db = b.date ?? "";
    return da !== db ? (da < db ? -1 : 1) : cmpId(a.qboId, b.qboId);
  };
  const booked = new Map<string, MirrorLine[]>();
  for (const t of live.filter((x) => x.entity === "CreditMemo" && dirty.has(x.key)).sort(byDate)) {
    const lines: MirrorLine[] = t.amountCents > 0 ? [{ kind: "credit", chargeKey: null, fundId: op, cents: t.amountCents }] : [];
    booked.set(t.key, lines);
    creditHeld.set(t.key, (creditHeld.get(t.key) ?? 0) + t.amountCents);
  }
  const deps: BookDeps = {
    realm: "",
    order,
    operatingFundId: op,
    chargesOf: (k) => chargesByInvoice.get(k) ?? [],
    remaining,
    creditAvailable: (k) => (liveKeys.has(k) ? creditHeld.get(k) ?? 0 : null),
    useCredit: (k, n) => creditHeld.set(k, (creditHeld.get(k) ?? 0) - n),
  };
  for (const t of live.filter((x) => x.entity === "Payment" && dirty.has(x.key)).sort(byDate)) {
    const b = bookPayment(t, { ...deps, realm: t.realm });
    booked.set(t.key, b.base);
    for (const a of b.apps) booked.set(viaKey(a.creditMemoKey, t.qboId), a.lines);
  }

  // Reallocations: every unit of a dirty group whose rows change.
  for (const k of allUnits().sort()) {
    const owner = ownerOf(k);
    const old = units.get(k);
    const w = wanted.get(k);
    if (!dirty.has(owner) && !dirty.has(txOf(k)) && w) continue;
    const next = normLines(w ? booked.get(k) ?? [] : []);
    const prev = normLines(old?.lines ?? []);
    const date = w?.date ?? old?.date ?? null;
    if (sameLines(prev, next) && (!next.length || old?.date === date)) continue;
    const seq = old?.seq ?? 0;
    const via = k !== txOf(k);
    plan.reallocations.push({
      unitKey: k,
      transactionKey: txOf(k),
      ownerKey: owner,
      memberId: w?.memberId ?? old?.memberId ?? null,
      reverse: prev.length
        ? {
            seq,
            refundRef: qboBookingRef(k, seq),
            date: old!.date,
            lines: prev.map((l) => {
              const line: MirrorLine = { kind: via ? "credit_applied" : "refund", chargeKey: l.chargeKey, fundId: l.fundId, cents: -l.cents };
              return { ...line, dedupeKey: qboAllocationDedupeKey(k, seq, "reverse", line) };
            }),
          }
        : null,
      book: next.length
        ? { seq: seq + 1, date, lines: next.map((l) => ({ ...l, dedupeKey: qboAllocationDedupeKey(k, seq + 1, "book", l) })) }
        : null,
    });
  }

  for (const [key, paid] of [...appPaid].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const c = charges.get(key);
    if (!c || ours(c) || paid <= 0) continue;
    const over = paid - (c.canceled ? 0 : c.amountCents);
    if (over > 0) plan.appOverpaid.push({ chargeKey: key, cents: over });
  }

  plan.counts.created = plan.creates.charges.length + plan.creates.transactions.length;
  plan.counts.updated = plan.updates.charges.length + plan.updates.transactions.length;
  plan.counts.voided = plan.voids.charges.length + plan.voids.transactions.length;
  plan.counts.held = plan.held.length;
  return plan;
}

/** Whether a plan writes nothing. */
export const planIsEmpty = (p: MirrorPlan): boolean =>
  !p.creates.charges.length &&
  !p.creates.transactions.length &&
  !p.updates.charges.length &&
  !p.updates.transactions.length &&
  !p.voids.charges.length &&
  !p.voids.transactions.length &&
  !p.reallocations.length;

/** The state a plan leads to (what the worker's writes amount to). */
export function applyPlan(state: MirrorState, plan: MirrorPlan): MirrorState {
  const charges = new Map(state.charges.map((c) => [c.key, { ...c }]));
  for (const c of [...plan.creates.charges, ...plan.updates.charges]) charges.set(c.key, { ...c, canceled: false, canceledBy: null });
  for (const v of plan.voids.charges) {
    const c = charges.get(v.key);
    if (c) charges.set(v.key, { ...c, canceled: true, canceledBy: v.cause, updatedAt: v.updatedAt ?? c.updatedAt });
  }
  const txs = new Map(state.transactions.map((t) => [t.draft.key, { ...t }]));
  for (const d of [...plan.creates.transactions, ...plan.updates.transactions]) txs.set(d.key, { draft: d, state: "live" });
  for (const v of plan.voids.transactions) {
    const t = txs.get(v.key);
    if (t) txs.set(v.key, { draft: v.draft ?? t.draft, state: v.state });
  }
  const units = new Map(state.units.map((u) => [u.key, { ...u }]));
  for (const r of plan.reallocations) {
    const old = units.get(r.unitKey);
    const strip = (ls: PlannedLine[]) => ls.map(({ kind, chargeKey, fundId, cents: c }) => ({ kind, chargeKey, fundId, cents: c }));
    units.set(r.unitKey, {
      key: r.unitKey,
      transactionKey: r.transactionKey,
      ownerKey: r.ownerKey,
      memberId: r.memberId,
      seq: r.book?.seq ?? old?.seq ?? 0,
      date: r.book?.date ?? old?.date ?? null,
      lines: r.book ? strip(r.book.lines) : [],
    });
  }
  return {
    charges: [...charges.values()],
    transactions: [...txs.values()],
    units: [...units.values()],
    ...(state.appAllocations ? { appAllocations: state.appAllocations } : {}),
  };
}
