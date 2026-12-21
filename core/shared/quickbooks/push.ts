/**
 * What HOA Connect writes to QuickBooks (docs/spec-quickbooks-push.md §3, §4).
 * Pure: no Directus, no fetch, no clock. Money in integer cents.
 *
 * The writer (core/server/quickbooks/push.ts, Q.4) reads our rows, the outbox
 * and the holds into a `PushState`; `planPush` compares them and answers
 * what is still to be written (`intents`), what cannot be yet and why
 * (`waits`), and which outbox rows are no longer needed (`notNeeded`).
 *
 * The law of this module: applying the intents (an outbox row per intent,
 * `notNeeded` rows set to `not_needed`, waits stored as `wait:` rows) and
 * planning again plans nothing. `withPlanned` is that application.
 *
 * Outbox rows are given in the order they were made (Q.4 sorts by
 * `date_created`, then id), with `cents` from their `amount`: the latest
 * invoice update of a charge is the last, and what our written payments
 * applied to each invoice is replayed from them. An invoice is never written
 * below what QuickBooks applied to it; when a charge is waived or cut after
 * money was sent back, the difference is a credit memo with the charge's
 * item (`crw:`), so the customer's balance still matches the household's.
 *
 * Keys (`dedupe_key`):
 *   cust:<unit>                          a customer a person asked for
 *   inv:<charge>:<customer>[:r<n>][:<m>] an invoice; r<n> after the n-th restore of a deleted one,
 *                                        <m> when the charge comes back to a household whose invoice was voided
 *   invu:<charge>:<hash 12>[:<n>|:r<n>]  an update of the live invoice
 *   invv:<invoice key less "inv:">       a void of that invoice (the key names the invoice it voids)
 *   crw:<charge>:<n>                     a credit memo for what QuickBooks applied past what is owed now
 *   pay:<transaction>[:r<n>]             a payment
 *   back:<transaction>:<refund_ref>      money sent back
 *   cr:<allocation>                      a credit (setup B)
 *   fee:<payout> · feep:<transaction>    a processing fee entry
 *   po:<payout> · ft:<transfer>          a payout, a fund transfer
 *   wait:<kind>:<source>[:<more>]        a wait, stored so the screen has one list
 */
import { createHash } from "node:crypto";
import { originOf, type Origin } from "./origin";
import { PLAN_WAIT_REASONS, type AccountRole, type HoldReason, type PlanWaitReason } from "./push-words";

export type { AccountRole, HoldReason, WaitReason } from "./push-words";
export type { Origin } from "./origin";

// ---------------------------------------------------------------------------
// Records, in our words. Only the adapter (to-qbo.ts) knows Intuit's names.
// ---------------------------------------------------------------------------

export interface QboInvoiceLineWrite {
  itemId: string;
  cents: number;
  description: string;
  classId?: string;
}

export interface QboInvoiceWrite {
  entity: "Invoice";
  customerId: string;
  day: string;
  due: string | null;
  /** `HC-` + the first 12 hex of the charge id: at most 21 characters. */
  docNumber: string;
  lines: QboInvoiceLineWrite[];
  classId?: string;
  locationId?: string;
  note: string;
}

export interface QboInvoiceVoidWrite {
  entity: "InvoiceVoid";
  note: string;
}

export interface QboPaymentWrite {
  entity: "Payment";
  customerId: string;
  day: string;
  cents: number;
  /** Null: QuickBooks' own Undeposited Funds. */
  depositAccountId: string | null;
  /** One per invoice; what is left is unapplied on the customer. */
  lines: Array<{ invoiceId: string; cents: number }>;
  reference: string | null;
  note: string;
}

export interface QboCreditMemoWrite {
  entity: "CreditMemo";
  customerId: string;
  day: string;
  itemId: string;
  cents: number;
  description: string;
  classId?: string;
  locationId?: string;
  note: string;
}

export interface QboJournalLineWrite {
  posting: "debit" | "credit";
  accountId: string;
  cents: number;
  description: string;
  customerId?: string;
  classId?: string;
  locationId?: string;
}

export interface QboJournalWrite {
  entity: "JournalEntry";
  day: string;
  lines: QboJournalLineWrite[];
  note: string;
}

export interface QboTransferWrite {
  entity: "Transfer";
  day: string;
  fromAccountId: string;
  toAccountId: string;
  cents: number;
  note: string;
}

export interface QboCustomerWrite {
  entity: "Customer";
  displayName: string;
  note: string;
}

export type QboWrite =
  | QboCustomerWrite
  | QboInvoiceWrite
  | QboInvoiceVoidWrite
  | QboPaymentWrite
  | QboCreditMemoWrite
  | QboJournalWrite
  | QboTransferWrite;

// ---------------------------------------------------------------------------
// State, built by Q.4 from Directus rows.
// ---------------------------------------------------------------------------

export type PushKind =
  | "customer"
  | "invoice"
  | "invoice_update"
  | "invoice_void"
  | "payment"
  | "money_back"
  | "credit"
  | "fee"
  | "payout"
  | "fund_transfer";

/** §3.3: the order things are written in within a pass. */
export const KIND_ORDER: readonly PushKind[] = [
  "customer",
  "invoice",
  "invoice_update",
  "payment",
  "credit",
  "money_back",
  "invoice_void",
  "fee",
  "payout",
  "fund_transfer",
];

export type LinkMode = "app_leads" | "quickbooks_leads";
export type Environment = "production" | "sandbox" | "demo";

export interface PushLink {
  realm: string;
  mode: LinkMode;
  /** `quickbooks_links.offline_recorder`. */
  offlineRecorder: "app" | "bookkeeper";
  /** `quickbooks_links.push_from`; null: writing not started, nothing is planned. */
  pushFrom: string | null;
  environment: Environment;
  /** `quickbooks_links.tracking`. */
  tracking: { classes?: boolean; locations?: boolean } | null;
}

/** A `payment_requests` row. */
export interface OurCharge {
  id: string;
  memberId: string | null;
  unitId: string | null;
  /** "4B", for labels. */
  unitName?: string | null;
  /** Null: Operating. */
  fundId: string | null;
  requestType: string | null;
  title: string;
  /** `amount`, in cents. */
  cents: number;
  /** The invoice date: `period_start`, else the day of `date_created`. */
  day: string;
  due: string | null;
  status: string | null;
  origin?: Origin | null;
  source?: string | null;
  /** A copied charge's QuickBooks invoice. */
  qboId?: string | null;
}

/** A `payment_transactions` row. */
export interface OurTransaction {
  id: string;
  memberId: string | null;
  unitId: string | null;
  unitName?: string | null;
  /** Null reads online. */
  method: string | null;
  status: string | null;
  /** What it paid off: `amount` less `convenience_fee`, in cents. */
  cents: number;
  /** `net_amount` in cents: what reaches the Stripe balance. */
  netCents?: number | null;
  /** `received_on`, else the day of `date_created`. */
  day: string;
  /** `available_on`: the day the payment settled (per-payment fees). */
  settledDay?: string | null;
  livemode?: boolean | null;
  origin?: Origin | null;
  /** `stripe_payment_intent_id`. */
  intentId?: string | null;
  unidentified?: boolean;
  /** The funds whose bank account it landed in (Zelle, ACH, wire; landed.ts); empty: Operating. */
  landedFundIds?: string[] | null;
  /** The same answer without its bank line, and when that line was matched: a payment written before it kept the earlier account. */
  landedBeforeBankFundIds?: string[] | null;
  bankSeenAt?: string | null;
  payoutId?: string | null;
  reference?: string | null;
  description?: string | null;
}

/** A `payment_allocations` row. Refund rows are negative. */
export interface OurAllocation {
  id: string;
  transactionId: string;
  chargeId: string | null;
  kind: "payment" | "credit" | "credit_applied" | "refund";
  cents: number;
  day: string;
  refundRef?: string | null;
}

/** One balance transaction in a payout, normalized by Q.4. */
export interface PayoutItem {
  /** payment · refund · return · dispute · application_fee; anything else is unknown. */
  type: string;
  transactionId?: string | null;
  /** payment: what it paid off (as `OurTransaction.cents`); refund, return, dispute: the money sent back, positive. */
  cents: number;
}

/** A `stripe_payouts` row. */
export interface OurPayout {
  id: string;
  /** What reached the bank. */
  cents: number;
  status: string | null;
  /** `arrival_date`. */
  day: string;
  livemode?: boolean | null;
  automatic: boolean;
  /** `payout_account` is set. */
  routed: boolean;
  /** Routed: the funds that use its payout account. */
  fundIds?: string[];
  /** Null until Stripe itemised it. */
  items: PayoutItem[] | null;
}

/** A `fund_transfers` row. */
export interface OurTransfer {
  id: string;
  fromFundId: string;
  toFundId: string;
  cents: number;
  day: string | null;
  status: string | null;
  kind?: "fund_move" | "bank_move" | null;
  origin?: Origin | null;
  reason?: string | null;
}

/** A `quickbooks_customer_map` row. */
export interface CustomerMatch {
  qboCustomerId: string;
  unitId: string | null;
  memberId: string | null;
  status: string | null;
}

/** A `quickbooks_account_map` row. */
export interface AccountMapRow {
  role: AccountRole;
  fundId: string | null;
  requestType: string | null;
  qboId: string;
}
export type AccountMap = AccountMapRow[];

export type OutboxStatus = "waiting" | "sending" | "unknown" | "sent" | "needs_person" | "not_needed";

/** A `quickbooks_outbox` row. */
export interface OutboxLite {
  kind: PushKind;
  sourceCollection: string;
  sourceId: string;
  dedupeKey: string;
  status: OutboxStatus;
  payloadHash: string;
  reason?: string | null;
  qboId?: string | null;
  /** `sent_at`. */
  sentAt?: string | null;
  /** `amount` in cents: what the row wrote (an invoice's amount after it, a credit memo's). */
  cents?: number | null;
}

/** A `quickbooks_holds` row. */
export interface HoldLite {
  id?: string;
  reason: HoldReason;
  status: "open" | "settled";
  decision?: "same" | "separate" | "ignore" | "restore" | null;
  qboEntity?: string | null;
  qboId?: string | null;
  transactionId?: string | null;
  chargeId?: string | null;
}

/** A person clicked Add to QuickBooks for this unit. */
export interface CustomerAsk {
  unitId: string;
  /** "4B Reyes" (customerDisplayName). */
  displayName: string;
}

export interface PushState {
  link: PushLink;
  operatingFundId: string;
  /** For words: fund id → name. */
  fundNames?: Record<string, string>;
  charges: OurCharge[];
  transactions: OurTransaction[];
  allocations: OurAllocation[];
  payouts: OurPayout[];
  transfers: OurTransfer[];
  customers: CustomerMatch[];
  customerAsks?: CustomerAsk[];
  accounts: AccountMap;
  outbox: OutboxLite[];
  holds: HoldLite[];
}

export interface PushSource {
  collection: string;
  id: string;
}

export interface PushIntent {
  kind: PushKind;
  source: PushSource;
  dedupeKey: string;
  /** First 40 hex of SHA-256 of the key; sent as `requestid`. */
  requestId: string;
  label: string;
  cents: number;
  day: string;
  record: QboWrite;
  /** SHA-256 of the record. */
  hash: string;
  /** invoice_update, invoice_void: the key of the invoice row it changes (its `qbo_id` and `sync_token`). */
  target?: string;
}

export interface PushWait {
  source: PushSource;
  kind: PushKind;
  reason: PlanWaitReason;
  /** See push-words.ts WaitWordsInput. */
  subject?: string;
  role?: AccountRole;
  /** `wait:…`, the outbox row it is stored as. */
  dedupeKey: string;
}

export interface PushPlan {
  intents: PushIntent[];
  waits: PushWait[];
  /** Keys of outbox rows to set `not_needed`. */
  notNeeded: string[];
}

// ---------------------------------------------------------------------------
// Helpers.
// ---------------------------------------------------------------------------

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** `request_id`: the first 40 hex of SHA-256 of the key. */
export const requestIdOf = (dedupeKey: string): string => sha256(dedupeKey).slice(0, 40);

function stable(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(",")}}`;
}

/** `payload_hash`: SHA-256 of the record, keys sorted. */
export const hashOf = (record: QboWrite): string => sha256(stable(record));

/** `HC-` + the first 12 hex of the id. */
export const docNumberOf = (chargeId: string): string => `HC-${chargeId.replace(/[^0-9a-fA-F]/g, "").slice(0, 12).toLowerCase()}`;

/** The marker of §5, at the start of every note. */
export const noteOf = (sourceId: string, more?: string): string => `HOA Connect hc:${sourceId}${more ? `. ${more}` : ""}`;

/** "4B Reyes". */
export const customerDisplayName = (unitName: string, lastName?: string | null): string =>
  [unitName.trim(), (lastName ?? "").trim()].filter(Boolean).join(" ").slice(0, 100);

export const invoiceKeyOf = (chargeId: string, customerId: string, restore = 0): string =>
  `inv:${chargeId}:${customerId}${restore ? `:r${restore}` : ""}`;
/** The void of the invoice keyed `invoiceKey`. */
export const voidKeyOf = (invoiceKey: string): string => `invv:${invoiceKey.slice(4)}`;
export const paymentKeyOf = (transactionId: string, restore = 0): string => `pay:${transactionId}${restore ? `:r${restore}` : ""}`;

const ONLINE = (m: string | null | undefined) => !m || m === "online";
const TO_BANK = new Set(["zelle", "ach", "wire", "other"]);
const PAID_STATUSES = new Set(["succeeded", "refunded"]);
const PAYOUT_KNOWN = new Set(["payment", "refund", "return", "dispute", "application_fee"]);
const PAYOUT_BACK = new Set(["refund", "return", "dispute"]);
const UNSENT = new Set<OutboxStatus>(["waiting", "needs_person"]);

const day10 = (d: string | null | undefined): string => (d ? String(d).slice(0, 10) : "");
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const label = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160);

/** The livemode a link writes: production ↔ live; sandbox and demo ↔ test. */
export const livemodeFor = (env: Environment): boolean => env === "production";

/** The outbox status a wait is stored with. */
export const waitStatusOf = (reason: PlanWaitReason): OutboxStatus => (reason === "invoice_waiting" ? "waiting" : "needs_person");

/** Is this outbox row a stored wait (not a planned record)? */
export const isWaitRow = (r: Pick<OutboxLite, "dedupeKey">): boolean => r.dedupeKey.startsWith("wait:");

// ---------------------------------------------------------------------------
// The planner.
// ---------------------------------------------------------------------------

export function planPush(state: PushState): PushPlan {
  const L = state.link;
  const intents: PushIntent[] = [];
  const waits: PushWait[] = [];
  const notNeeded = new Set<string>();
  const rows = state.outbox;
  const byKey = new Map(rows.map((r) => [r.dedupeKey, r]));
  const planned = new Set<string>();
  const waitKeys = new Set<string>();
  const exists = (key: string) => byKey.has(key) || planned.has(key);

  const finish = (): PushPlan => {
    for (const r of rows) if (isWaitRow(r) && UNSENT.has(r.status) && !waitKeys.has(r.dedupeKey)) notNeeded.add(r.dedupeKey);
    const ord = (k: PushKind) => KIND_ORDER.indexOf(k);
    intents.sort((a, b) => ord(a.kind) - ord(b.kind) || cmp(a.day, b.day) || cmp(a.source.id, b.source.id) || cmp(a.dedupeKey, b.dedupeKey));
    return { intents, waits, notNeeded: [...notNeeded].sort() };
  };
  if (!L.pushFrom) return finish();
  const from = day10(L.pushFrom);
  const link = { push_from: from };
  const op = state.operatingFundId;
  const names = state.fundNames ?? {};
  const fundName = (id: string | null | undefined) => names[id ?? op] ?? id ?? op;

  const emit = (i: Omit<PushIntent, "requestId" | "hash">): boolean => {
    if (exists(i.dedupeKey)) return false;
    planned.add(i.dedupeKey);
    intents.push({ ...i, requestId: requestIdOf(i.dedupeKey), hash: hashOf(i.record) });
    return true;
  };
  const wait = (kind: PushKind, source: PushSource, reason: PlanWaitReason, extra: { subject?: string; role?: AccountRole; suffix?: string } = {}) => {
    const dedupeKey = `wait:${kind}:${source.id}${extra.suffix ? `:${extra.suffix}` : ""}`;
    if (waitKeys.has(dedupeKey)) return;
    waitKeys.add(dedupeKey);
    waits.push({
      source,
      kind,
      reason,
      dedupeKey,
      ...(extra.subject ? { subject: extra.subject } : {}),
      ...(extra.role ? { role: extra.role } : {}),
    });
  };

  // ---- Accounts and customers ----------------------------------------------
  const acct = (role: AccountRole, fundId?: string | null, type?: string | null): string | null => {
    const list = state.accounts.filter((a) => a.role === role);
    const f = fundId ?? op;
    if (role === "item") {
      return (
        list.find((a) => a.fundId === f && a.requestType === type)?.qboId ??
        list.find((a) => a.fundId === f && !a.requestType)?.qboId ??
        list.find((a) => !a.fundId && !a.requestType)?.qboId ??
        null
      );
    }
    if (role === "class" || role === "location" || role === "bank") return list.find((a) => a.fundId === f)?.qboId ?? null;
    return list.find((a) => !a.fundId)?.qboId ?? list[0]?.qboId ?? null;
  };
  const tracked = (fundId: string | null) => ({
    ...(L.tracking?.classes && acct("class", fundId) ? { classId: acct("class", fundId)! } : {}),
    ...(L.tracking?.locations && acct("location", fundId) ? { locationId: acct("location", fundId)! } : {}),
  });

  const confirmed = state.customers.filter((c) => c.status === "confirmed");
  const added = new Map<string, string>();
  for (const r of rows) if (r.kind === "customer" && r.status === "sent" && r.qboId && r.dedupeKey.startsWith("cust:")) added.set(r.dedupeKey.slice(5), r.qboId);
  const customerFor = (unitId: string | null, memberId: string | null): string | null => {
    if (unitId) {
      const u = confirmed.filter((c) => c.unitId === unitId).map((c) => c.qboCustomerId).sort(cmp);
      if (u.length) return u[0]!;
      if (added.has(unitId)) return added.get(unitId)!;
    }
    if (memberId) {
      const m = [...new Set(confirmed.filter((c) => c.memberId === memberId).map((c) => c.qboCustomerId))];
      if (m.length === 1) return m[0]!;
    }
    return null;
  };

  const restores = (id: string, reason: HoldReason, field: "chargeId" | "transactionId") =>
    state.holds.filter((h) => h[field] === id && h.reason === reason && h.status === "settled" && h.decision === "restore").length;
  const openHold = (id: string, field: "chargeId" | "transactionId", reasons: HoldReason[]) =>
    state.holds.some((h) => h[field] === id && h.status === "open" && reasons.includes(h.reason));

  const livemode = livemodeFor(L.environment);
  const allocsOf = new Map<string, OurAllocation[]>();
  const paidOn = new Map<string, number>();
  for (const a of state.allocations) {
    const list = allocsOf.get(a.transactionId) ?? [];
    list.push(a);
    allocsOf.set(a.transactionId, list);
    if (a.chargeId) paidOn.set(a.chargeId, (paidOn.get(a.chargeId) ?? 0) + a.cents);
  }

  // ---- Customers a person asked for (§3.4) ---------------------------------
  for (const ask of [...(state.customerAsks ?? [])].sort((a, b) => cmp(a.unitId, b.unitId))) {
    if (customerFor(ask.unitId, null)) continue;
    const name = ask.displayName.trim();
    if (!name) continue;
    emit({
      kind: "customer",
      source: { collection: "hoa_units", id: ask.unitId },
      dedupeKey: `cust:${ask.unitId}`,
      label: label(name),
      cents: 0,
      day: from,
      record: { entity: "Customer", displayName: name, note: noteOf(ask.unitId) },
    });
  }

  // ---- Invoices (setup B) ------------------------------------------------------
  /** Where a charge's cents are applied: an invoice of ours (`ref` is its row key) or one copied (`qbo:<id>`). */
  type InvoiceState = { state: "none" } | { state: "waiting" } | { state: "ready"; ref: string; qboId: string; cents: number };
  const invoiceOf = new Map<string, InvoiceState>();
  const charges = [...state.charges].sort((a, b) => cmp(a.day, b.day) || cmp(a.id, b.id));
  const chargeById = new Map(state.charges.map((c) => [c.id, c]));
  const originById = new Map(charges.map((c) => [c.id, originOf({ origin: c.origin, source: c.source, day: c.day }, link)]));
  const isCopied = (c: OurCharge): boolean => {
    const o = originById.get(c.id);
    return o === "quickbooks" || (!!c.qboId && (o !== "app" || L.mode !== "app_leads"));
  };
  const copiedCents = new Map<string, number>();
  for (const c of charges) if (c.qboId && isCopied(c) && c.status !== "canceled") copiedCents.set(c.qboId, (copiedCents.get(c.qboId) ?? 0) + c.cents);
  const rowIndex = new Map(rows.map((r, i) => [r.dedupeKey, i]));

  /** A payment's cents per charge: its positive `payment` allocations (they never change). */
  const paidBy = (txId: string): Array<[string, number]> => {
    const m = new Map<string, number>();
    for (const a of allocsOf.get(txId) ?? []) if (a.kind === "payment" && a.chargeId && a.cents > 0) m.set(a.chargeId, (m.get(a.chargeId) ?? 0) + a.cents);
    return [...m].sort((a, b) => cmp(a[0], b[0]));
  };

  // What our written payments applied to each invoice, replayed in the order
  // things were written: a line never takes more than the invoice's amount at
  // the time, less what earlier payments applied.
  const applied = new Map<string, number>();
  {
    const invCents = new Map<string, number>();
    const liveInv = new Map<string, string>();
    const lastPay = new Map<string, string>();
    for (const r of rows) if (r.kind === "payment" && !isWaitRow(r) && r.status !== "not_needed") lastPay.set(r.sourceId, r.dedupeKey);
    for (const r of rows) {
      if (isWaitRow(r) || r.status === "not_needed") continue;
      if (r.kind === "invoice") {
        invCents.set(r.dedupeKey, r.cents ?? 0);
        liveInv.set(r.sourceId, r.dedupeKey);
      } else if (r.kind === "invoice_update") {
        const k = liveInv.get(r.sourceId);
        if (k) invCents.set(k, r.cents ?? invCents.get(k) ?? 0);
      } else if (r.kind === "invoice_void") {
        if (liveInv.get(r.sourceId) === `inv:${r.dedupeKey.slice(5)}`) liveInv.delete(r.sourceId);
      } else if (r.kind === "payment" && lastPay.get(r.sourceId) === r.dedupeKey) {
        const groups = new Map<string, { want: number; cap: number }>();
        for (const [chargeId, want] of paidBy(r.sourceId)) {
          const c = chargeById.get(chargeId);
          let ref: string | undefined;
          let cap: number;
          if (c?.qboId && isCopied(c)) {
            ref = `qbo:${c.qboId}`;
            cap = copiedCents.get(c.qboId) ?? c.cents;
          } else {
            ref = liveInv.get(chargeId);
            cap = ref ? invCents.get(ref) ?? 0 : 0;
          }
          if (!ref) continue;
          const g = groups.get(ref) ?? { want: 0, cap };
          g.want += want;
          groups.set(ref, g);
        }
        for (const [ref, g] of [...groups].sort((a, b) => cmp(a[0], b[0]))) {
          const line = Math.min(g.want, Math.max(0, g.cap - (applied.get(ref) ?? 0)));
          if (line > 0) applied.set(ref, (applied.get(ref) ?? 0) + line);
        }
      }
    }
  }

  for (const c of charges) {
    const src: PushSource = { collection: "payment_requests", id: c.id };
    const origin = originById.get(c.id);
    if (isCopied(c)) {
      invoiceOf.set(c.id, c.qboId ? { state: "ready", ref: `qbo:${c.qboId}`, qboId: c.qboId, cents: copiedCents.get(c.qboId) ?? c.cents } : { state: "none" });
      continue;
    }
    if (L.mode !== "app_leads" || origin !== "app" || day10(c.day) < from || c.status === "draft") {
      invoiceOf.set(c.id, { state: "none" });
      continue;
    }
    const canceled = c.status === "canceled";
    const paid = Math.max(0, paidOn.get(c.id) ?? 0);
    const customer = customerFor(c.unitId, c.memberId);
    const nDel = restores(c.id, "deleted_in_quickbooks", "chargeId");
    const nChg = restores(c.id, "changed_in_quickbooks", "chargeId");
    // The invoice for this household; a fresh key when that one was voided or never sent (moved away and back).
    const baseKey = customer ? invoiceKeyOf(c.id, customer, nDel) : null;
    let candKey = baseKey;
    for (let n = 2; candKey && (exists(voidKeyOf(candKey)) || byKey.get(candKey)?.status === "not_needed"); n++) candKey = `${baseKey}:${n}`;
    // Waiver credit memos already written for it (an invoice is never cut below what QuickBooks applied).
    const memos = rows.filter((r) => r.kind === "credit" && r.sourceId === c.id && r.dedupeKey.startsWith("crw:") && r.status !== "not_needed");
    const memoCents = memos.reduce((s, r) => s + (r.cents ?? 0), 0);
    const appliedHere = candKey ? applied.get(candKey) ?? 0 : 0;
    const owed = canceled ? paid : c.cents;
    const keep = !canceled || paid > 0 || appliedHere > 0 || memoCents > 0;
    const wantKey = keep ? candKey : null;
    const cents = Math.max(owed + memoCents, appliedHere);
    const wantRow = wantKey ? byKey.get(wantKey) : undefined;
    invoiceOf.set(
      c.id,
      !keep
        ? { state: "none" }
        : wantKey && wantRow?.status === "sent" && wantRow.qboId
          ? { state: "ready", ref: wantKey, qboId: wantRow.qboId, cents }
          : { state: "waiting" },
    );
    // A person settles a change or deletion made in QuickBooks first.
    if (openHold(c.id, "chargeId", ["changed_in_quickbooks", "deleted_in_quickbooks"])) continue;

    // Updates of the invoice as it is now, in the order made. One not sent yet is dropped when it no longer says what we would write.
    const at = wantKey ? rowIndex.get(wantKey) ?? -1 : -1;
    const updates = rows.filter((r, i) => i > at && r.kind === "invoice_update" && !isWaitRow(r) && r.sourceId === c.id && r.status !== "not_needed");
    const dropUpdates = (hash: string | null) => {
      const lastSent = updates.reduce((last, r, i) => (r.status === "sent" ? i : last), -1);
      return updates.filter((r, i) => {
        // A lost answer stays the latest (QuickBooks may have it) until a later update is written over it.
        const stale = UNSENT.has(r.status) ? r.payloadHash !== hash : r.status === "unknown" && i < lastSent;
        if (stale) notNeeded.add(r.dedupeKey);
        return !stale;
      });
    };

    // Invoices no longer wanted: canceled with nothing paid, or moved to another household.
    const live = rows.filter((r) => r.kind === "invoice" && !isWaitRow(r) && r.sourceId === c.id && r.status !== "not_needed" && !exists(voidKeyOf(r.dedupeKey)));
    for (const r of live) {
      if (r.dedupeKey === wantKey) continue;
      if (!canceled && !customer) continue;
      if (wantKey && r.dedupeKey.split(":")[2] === customer) continue; // an earlier one, deleted in QuickBooks
      if (UNSENT.has(r.status) && !r.qboId) {
        notNeeded.add(r.dedupeKey);
        continue;
      }
      emit({
        kind: "invoice_void",
        source: src,
        dedupeKey: voidKeyOf(r.dedupeKey),
        label: label(`Void: ${chargeLabel(c)}`),
        cents: 0,
        day: day10(c.day),
        record: { entity: "InvoiceVoid", note: noteOf(c.id) },
        target: r.dedupeKey,
      });
    }
    if (!wantKey) {
      dropUpdates(null);
      if (!canceled && !customer) wait("invoice", src, "customer_missing", { subject: c.unitName ?? undefined });
      continue;
    }
    const fund = c.fundId ?? op;
    const itemId = acct("item", fund, c.requestType);
    if (!itemId) {
      wait("invoice", src, "account_missing", { role: "item", subject: fundName(fund) });
      continue;
    }
    const t = tracked(fund);
    const record: QboInvoiceWrite = {
      entity: "Invoice",
      customerId: customer!,
      day: day10(c.day),
      due: c.due ? day10(c.due) : null,
      docNumber: docNumberOf(c.id),
      lines: [{ itemId, cents, description: label(c.title), ...(t.classId ? { classId: t.classId } : {}) }],
      ...(t.classId ? { classId: t.classId } : {}),
      ...(t.locationId ? { locationId: t.locationId } : {}),
      note: noteOf(c.id),
    };
    const base = { source: src, label: label(chargeLabel(c)), cents, day: day10(c.day), record };
    if (!exists(wantKey)) emit({ kind: "invoice", dedupeKey: wantKey, ...base });
    // Not sent yet: it is sent as it is now, so nothing to update.
    else if (wantRow && UNSENT.has(wantRow.status) && !wantRow.qboId) dropUpdates(null);
    // A lost answer: settled (adopted or sent again) before anything is written over it.
    else if (wantRow && (wantRow.status === "sent" || wantRow.qboId)) {
      // Written: an update when what we would write now differs from the latest.
      const hash = hashOf(record);
      const latest = dropUpdates(hash).at(-1)?.payloadHash ?? wantRow.payloadHash;
      const h12 = hash.slice(0, 12);
      if (latest !== hash) {
        let key = `invu:${c.id}:${h12}`;
        // The first free suffix: the same one when the phase plans again without the row it is about to send.
        for (let n = 2; exists(key); n++) key = `invu:${c.id}:${h12}:${n}`;
        emit({ kind: "invoice_update", dedupeKey: key, target: wantKey, ...base });
      } else if (nChg > 0) {
        emit({ kind: "invoice_update", dedupeKey: `invu:${c.id}:${h12}:r${nChg}`, target: wantKey, ...base });
      }
    }
    // What QuickBooks applied past what is owed now (paid, sent back, then waived or cut): a credit memo for the rest.
    const short = cents - owed - memoCents;
    if (short > 0) {
      emit({
        kind: "credit",
        source: src,
        dedupeKey: `crw:${c.id}:${memos.length + 1}`,
        label: label(`Waived: ${chargeLabel(c)}`),
        cents: short,
        day: day10(c.day),
        record: { entity: "CreditMemo", customerId: customer!, day: day10(c.day), itemId, cents: short, description: label(`Waived: ${c.title}`), ...t, note: noteOf(c.id, "Waived") },
      });
    }
  }

  // ---- Payments ----------------------------------------------------------------
  interface PayInfo {
    key: string;
    tx: OurTransaction;
    deposit: { role: AccountRole; id: string | null; subject?: string };
  }
  const pays = new Map<string, PayInfo>();
  /** Where a payment's money went; `subject` names the funds whose mapping is missing or disagrees. */
  const depositFor = (t: OurTransaction): { role: AccountRole; id: string | null; subject?: string } => {
    if (ONLINE(t.method)) return { role: "clearing", id: acct("clearing") };
    if (!TO_BANK.has(String(t.method))) return { role: "undeposited", id: acct("undeposited") };
    const funds = t.landedFundIds?.length ? t.landedFundIds : [op];
    const ids = [...new Set(funds.map((f) => acct("bank", f)).filter((x): x is string => !!x))];
    return ids.length === 1 ? { role: "bank", id: ids[0]! } : { role: "bank", id: null, subject: funds.map(fundName).join(", ") };
  };
  const linesOf = (t: OurTransaction) => {
    const groups = new Map<string, { qboId: string; want: number; cap: number }>();
    const unapplied: string[] = [];
    let waiting = false;
    for (const [chargeId, centsOn] of paidBy(t.id)) {
      const inv = invoiceOf.get(chargeId) ?? { state: "none" as const };
      if (inv.state === "waiting") waiting = true;
      else if (inv.state === "ready") {
        const g = groups.get(inv.ref) ?? { qboId: inv.qboId, want: 0, cap: inv.cents };
        g.want += centsOn;
        groups.set(inv.ref, g);
      } else unapplied.push(chargeById.get(chargeId)?.title ?? chargeId);
    }
    return {
      waiting,
      unapplied,
      take: () => {
        const lines: Array<{ invoiceId: string; cents: number }> = [];
        for (const [ref, g] of [...groups].sort((a, b) => cmp(a[0], b[0]))) {
          const c = Math.min(g.want, Math.max(0, g.cap - (applied.get(ref) ?? 0)));
          if (c <= 0) continue;
          lines.push({ invoiceId: g.qboId, cents: c });
          applied.set(ref, (applied.get(ref) ?? 0) + c);
        }
        return lines;
      },
    };
  };

  const eligiblePayment = (t: OurTransaction): boolean => {
    if (t.method === "credit_memo") return false;
    if (originOf({ origin: t.origin, stripe_payment_intent_id: t.intentId, day: t.day }, link) !== "app") return false;
    if (day10(t.day) < from || !PAID_STATUSES.has(String(t.status))) return false;
    if (t.unidentified || !t.memberId) return false;
    if (ONLINE(t.method)) return t.livemode === livemode;
    if (t.livemode != null && t.livemode !== livemode) return false;
    return L.offlineRecorder === "app";
  };
  const txs = state.transactions
    .filter(eligiblePayment)
    .map((t) => ({ t, key: paymentKeyOf(t.id, restores(t.id, "deleted_in_quickbooks", "transactionId")) }))
    .sort((a, b) => cmp(day10(a.t.day), day10(b.t.day)) || cmp(a.t.id, b.t.id));
  for (const { t, key } of txs) {
    const src: PushSource = { collection: "payment_transactions", id: t.id };
    const deposit = depositFor(t);
    if (exists(key)) {
      pays.set(t.id, { key, tx: t, deposit });
      continue;
    }
    if (openHold(t.id, "transactionId", ["possible_duplicate"])) {
      wait("payment", src, "possible_duplicate");
      continue;
    }
    const customer = customerFor(t.unitId, t.memberId);
    if (!customer) {
      wait("payment", src, "customer_missing", { subject: t.unitName ?? undefined });
      continue;
    }
    if (deposit.role !== "undeposited" && !deposit.id) {
      wait("payment", src, "account_missing", { role: deposit.role, ...(deposit.subject ? { subject: deposit.subject } : {}) });
      continue;
    }
    const lines = linesOf(t);
    if (lines.waiting) {
      wait("payment", src, "invoice_waiting");
      continue;
    }
    const record: QboPaymentWrite = {
      entity: "Payment",
      customerId: customer,
      day: day10(t.day),
      cents: t.cents,
      depositAccountId: deposit.id,
      lines: lines.take(),
      reference: t.reference?.trim() || null,
      note: noteOf(t.id, lines.unapplied.length ? `Unapplied, for ${lines.unapplied.join("; ")}` : undefined).slice(0, 4000),
    };
    emit({ kind: "payment", source: src, dedupeKey: key, label: label(paymentLabel(t)), cents: t.cents, day: day10(t.day), record });
    pays.set(t.id, { key, tx: t, deposit });
  }

  // ---- Money sent back -----------------------------------------------------------
  /** The account a written payment went to: a bank line matched after it does not move it (plan §7 Q14). */
  const writtenTo = (key: string, t: OurTransaction, now: PayInfo["deposit"]): PayInfo["deposit"] => {
    const sent = byKey.get(key);
    const at = (x: string | null | undefined) => (x ? Date.parse(x) : NaN);
    if (sent?.status !== "sent" || !(at(sent.sentAt) < at(t.bankSeenAt))) return now;
    return depositFor({ ...t, landedFundIds: t.landedBeforeBankFundIds ?? [] });
  };
  for (const { key: payKey, tx: t, deposit: now } of [...pays.values()].sort((a, b) => cmp(a.tx.id, b.tx.id))) {
    const deposit = writtenTo(payKey, t, now);
    const groups = new Map<string, { cents: number; day: string }>();
    for (const a of allocsOf.get(t.id) ?? []) {
      if (a.kind !== "refund") continue;
      const ref = a.refundRef || "refund";
      const g = groups.get(ref) ?? { cents: 0, day: day10(a.day) };
      g.cents -= a.cents;
      if (day10(a.day) < g.day) g.day = day10(a.day);
      groups.set(ref, g);
    }
    for (const [ref, g] of [...groups].sort((a, b) => cmp(a[0], b[0]))) {
      if (g.cents <= 0) continue;
      const key = `back:${t.id}:${ref}`;
      if (exists(key)) continue;
      const src: PushSource = { collection: "payment_transactions", id: t.id };
      const customer = customerFor(t.unitId, t.memberId);
      const receivable = acct("receivable");
      if (!customer) {
        wait("money_back", src, "customer_missing", { subject: t.unitName ?? undefined, suffix: ref });
        continue;
      }
      if (!receivable) {
        wait("money_back", src, "account_missing", { role: "receivable", suffix: ref });
        continue;
      }
      if (!deposit.id) {
        wait("money_back", src, "account_missing", { role: deposit.role, suffix: ref, ...(deposit.subject ? { subject: deposit.subject } : {}) });
        continue;
      }
      emit({
        kind: "money_back",
        source: src,
        dedupeKey: key,
        label: label(`Money sent back: ${paymentLabel(t)}`),
        cents: g.cents,
        day: g.day,
        record: {
          entity: "JournalEntry",
          day: g.day,
          lines: [
            { posting: "debit", accountId: receivable, cents: g.cents, description: "Money sent back", customerId: customer },
            { posting: "credit", accountId: deposit.id, cents: g.cents, description: "Money sent back" },
          ],
          note: noteOf(t.id, `Money sent back (${ref})`),
        },
      });
    }
  }

  // ---- Credits (setup B) ---------------------------------------------------------
  if (L.mode === "app_leads") {
    for (const t of [...state.transactions].sort((a, b) => cmp(a.id, b.id))) {
      if (t.method !== "credit_memo" || !PAID_STATUSES.has(String(t.status)) || day10(t.day) < from) continue;
      if (originOf({ origin: t.origin, stripe_payment_intent_id: t.intentId, day: t.day }, link) !== "app") continue;
      // Taken back in full before it was written: nothing to write.
      const takenBack = (allocsOf.get(t.id) ?? []).reduce((sum, a) => sum + a.cents, 0) <= 0;
      for (const a of [...(allocsOf.get(t.id) ?? [])].sort((x, y) => cmp(x.id, y.id))) {
        if (a.kind !== "credit" || a.cents <= 0) continue;
        const key = `cr:${a.id}`;
        const row = byKey.get(key);
        if (takenBack && (!row || (UNSENT.has(row.status) && !row.qboId))) {
          if (row) notNeeded.add(key);
          continue;
        }
        if (exists(key)) continue;
        const src: PushSource = { collection: "payment_allocations", id: a.id };
        const customer = customerFor(t.unitId, t.memberId);
        const itemId = acct("credit_item");
        if (!customer) {
          wait("credit", src, "customer_missing", { subject: t.unitName ?? undefined });
          continue;
        }
        if (!itemId) {
          wait("credit", src, "account_missing", { role: "credit_item" });
          continue;
        }
        const d = day10(a.day) || day10(t.day);
        emit({
          kind: "credit",
          source: src,
          dedupeKey: key,
          label: label(`Credit${t.unitName ? `, Unit ${t.unitName}` : ""}`),
          cents: a.cents,
          day: d,
          record: {
            entity: "CreditMemo",
            customerId: customer,
            day: d,
            itemId,
            cents: a.cents,
            description: label(t.description || "Credit"),
            ...tracked(op),
            note: noteOf(a.id),
          },
        });
      }
    }
  }

  // ---- Fees and payouts (§4.4, §4.5) -----------------------------------------
  const payouts = new Map(state.payouts.map((p) => [p.id, p]));
  const itemised = (p: OurPayout) => p.automatic && !p.routed;
  const feeEntry = (cents: number, d: string, note: string, fee: string, clearing: string): QboJournalWrite => {
    const abs = Math.abs(cents);
    return {
      entity: "JournalEntry",
      day: d,
      lines:
        cents > 0
          ? [
              { posting: "debit", accountId: fee, cents: abs, description: "Processing fees" },
              { posting: "credit", accountId: clearing, cents: abs, description: "Processing fees" },
            ]
          : [
              { posting: "debit", accountId: clearing, cents: abs, description: "Owners' fees over processing fees" },
              { posting: "credit", accountId: fee, cents: abs, description: "Owners' fees over processing fees" },
            ],
      note,
    };
  };
  // Per payment, when its payout is routed or manual.
  for (const { tx: t } of [...pays.values()].sort((a, b) => cmp(a.tx.id, b.tx.id))) {
    if (!ONLINE(t.method) || !t.payoutId || t.netCents == null) continue;
    const p = payouts.get(t.payoutId);
    if (!p || itemised(p)) continue;
    const cents = t.cents - t.netCents;
    const key = `feep:${t.id}`;
    if (!cents || exists(key)) continue;
    const src: PushSource = { collection: "payment_transactions", id: t.id };
    const fee = acct("fee");
    const clearing = acct("clearing");
    if (!fee || !clearing) {
      wait("fee", src, "account_missing", { role: fee ? "clearing" : "fee" });
      continue;
    }
    const d = day10(t.settledDay) || day10(t.day);
    emit({ kind: "fee", source: src, dedupeKey: key, label: label(`Fees: ${paymentLabel(t)}`), cents, day: d, record: feeEntry(cents, d, noteOf(t.id, "Processing fees"), fee, clearing) });
  }
  for (const p of [...state.payouts].sort((a, b) => cmp(day10(a.day), day10(b.day)) || cmp(a.id, b.id))) {
    if (p.status !== "paid" || p.livemode !== livemode || day10(p.day) < from) continue;
    const src: PushSource = { collection: "stripe_payouts", id: p.id };
    const d = day10(p.day);
    const unknown = itemised(p) ? (p.items ?? []).filter((i) => !PAYOUT_KNOWN.has(i.type)).reduce((s, i) => s + Math.abs(i.cents), 0) : 0;
    if (unknown > 0) {
      if (!exists(`po:${p.id}`)) wait("payout", src, "payout_unknown_items", { subject: String(unknown) });
      if (!exists(`fee:${p.id}`)) wait("fee", src, "payout_unknown_items", { subject: String(unknown) });
      continue;
    }
    const clearing = acct("clearing");
    // The payout.
    if (!exists(`po:${p.id}`)) {
      let bank: string | null = null;
      let bankWait: string | null = null;
      if (p.routed) {
        const funds = [...new Set(p.fundIds ?? [])].sort(cmp);
        const ids = [...new Set(funds.map((f) => acct("bank", f)))];
        if (!funds.length || ids.some((x) => !x) || ids.length !== 1) bankWait = (funds.length ? funds : [op]).map(fundName).join(", ");
        else bank = ids[0]!;
      } else {
        bank = acct("bank", op);
        if (!bank) bankWait = fundName(op);
      }
      if (!clearing) wait("payout", src, "account_missing", { role: "clearing" });
      else if (!bank) wait("payout", src, "account_missing", { role: "bank", subject: bankWait ?? undefined });
      else
        emit({
          kind: "payout",
          source: src,
          dedupeKey: `po:${p.id}`,
          label: label(`Stripe payout`),
          cents: p.cents,
          day: d,
          record: { entity: "Transfer", day: d, fromAccountId: clearing, toAccountId: bank, cents: p.cents, note: noteOf(p.id, "Stripe payout") },
        });
    }
    // Its fee, when Stripe itemised it.
    if (itemised(p) && p.items && !exists(`fee:${p.id}`)) {
      const inn = p.items.filter((i) => i.type === "payment").reduce((s, i) => s + i.cents, 0);
      const back = p.items.filter((i) => PAYOUT_BACK.has(i.type)).reduce((s, i) => s + Math.abs(i.cents), 0);
      const cents = inn - back - p.cents;
      if (cents) {
        const fee = acct("fee");
        if (!fee || !clearing) wait("fee", src, "account_missing", { role: fee ? "clearing" : "fee" });
        else
          emit({
            kind: "fee",
            source: src,
            dedupeKey: `fee:${p.id}`,
            label: label("Processing fees, Stripe payout"),
            cents,
            day: d,
            record: feeEntry(cents, d, noteOf(p.id, "Processing fees"), fee, clearing),
          });
      }
    }
  }

  // ---- Fund transfers ------------------------------------------------------------
  for (const f of [...state.transfers].sort((a, b) => cmp(day10(a.day), day10(b.day)) || cmp(a.id, b.id))) {
    if (f.status !== "done" || !f.day || day10(f.day) < from || f.origin === "quickbooks" || f.kind === "bank_move") continue;
    const key = `ft:${f.id}`;
    if (exists(key) || f.cents <= 0) continue;
    const src: PushSource = { collection: "fund_transfers", id: f.id };
    const fromBank = acct("bank", f.fromFundId);
    const toBank = acct("bank", f.toFundId);
    if (!fromBank || !toBank) {
      const missing = [!fromBank ? f.fromFundId : null, !toBank ? f.toFundId : null].filter(Boolean).map(fundName);
      wait("fund_transfer", src, "account_missing", { role: "bank", subject: missing.join(", ") });
      continue;
    }
    const d = day10(f.day);
    const words = label(`Transfer from ${fundName(f.fromFundId)} to ${fundName(f.toFundId)}`);
    if (fromBank !== toBank) {
      emit({
        kind: "fund_transfer",
        source: src,
        dedupeKey: key,
        label: words,
        cents: f.cents,
        day: d,
        record: { entity: "Transfer", day: d, fromAccountId: fromBank, toAccountId: toBank, cents: f.cents, note: noteOf(f.id, f.reason ? label(f.reason) : undefined) },
      });
      continue;
    }
    const a = tracked(f.fromFundId);
    const b = tracked(f.toFundId);
    if (a.classId === b.classId && a.locationId === b.locationId) continue; // Inside one bank account, nothing to tell apart.
    emit({
      kind: "fund_transfer",
      source: src,
      dedupeKey: key,
      label: words,
      cents: f.cents,
      day: d,
      record: {
        entity: "JournalEntry",
        day: d,
        lines: [
          { posting: "debit", accountId: toBank, cents: f.cents, description: words, ...b },
          { posting: "credit", accountId: fromBank, cents: f.cents, description: words, ...a },
        ],
        note: noteOf(f.id, f.reason ? label(f.reason) : undefined),
      },
    });
  }

  return finish();
}

function chargeLabel(c: OurCharge): string {
  return c.unitName ? `${c.title}, Unit ${c.unitName}` : c.title;
}

function paymentLabel(t: OurTransaction): string {
  const what = ONLINE(t.method) ? "Online payment" : t.method === "check" ? "Check" : t.method === "cash" ? "Cash" : t.method === "money_order" ? "Money order" : "Bank payment";
  return t.unitName ? `${what}, Unit ${t.unitName}` : what;
}

// ---------------------------------------------------------------------------
// Applying a plan to the outbox (what Q.4's upserts amount to).
// ---------------------------------------------------------------------------

/**
 * The outbox after a plan is stored: a `waiting` row per intent, `not_needed`
 * on the rows named, and each wait upserted as a `wait:` row with its reason.
 */
export function withPlanned(outbox: readonly OutboxLite[], plan: PushPlan): OutboxLite[] {
  const drop = new Set(plan.notNeeded);
  const next = outbox.map((r) => (drop.has(r.dedupeKey) ? { ...r, status: "not_needed" as const } : { ...r }));
  const at = new Map(next.map((r, i) => [r.dedupeKey, i]));
  for (const i of plan.intents) {
    if (at.has(i.dedupeKey)) continue;
    at.set(i.dedupeKey, next.length);
    next.push({
      kind: i.kind,
      sourceCollection: i.source.collection,
      sourceId: i.source.id,
      dedupeKey: i.dedupeKey,
      status: "waiting",
      payloadHash: i.hash,
      reason: null,
      qboId: null,
      cents: i.cents,
    });
  }
  for (const w of plan.waits) {
    const row: OutboxLite = {
      kind: w.kind,
      sourceCollection: w.source.collection,
      sourceId: w.source.id,
      dedupeKey: w.dedupeKey,
      status: waitStatusOf(w.reason),
      payloadHash: "",
      reason: w.reason,
      qboId: null,
      cents: null,
    };
    const idx = at.get(w.dedupeKey);
    if (idx === undefined) {
      at.set(w.dedupeKey, next.length);
      next.push(row);
    } else next[idx] = row;
  }
  return next;
}

/** Is this reason one the planner makes (as opposed to the writer)? */
export const isPlanWait = (reason: string | null | undefined): reason is PlanWaitReason =>
  !!reason && (PLAN_WAIT_REASONS as readonly string[]).includes(reason);

/** "42 invoices, $14,700.00": counts and cents per kind, for the first-pass preview. */
export function planSummary(plan: Pick<PushPlan, "intents">): Partial<Record<PushKind, { count: number; cents: number }>> {
  const out: Partial<Record<PushKind, { count: number; cents: number }>> = {};
  for (const i of plan.intents) {
    const s = (out[i.kind] ??= { count: 0, cents: 0 });
    s.count += 1;
    s.cents += i.cents;
  }
  return out;
}
