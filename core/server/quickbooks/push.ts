/**
 * Writing to QuickBooks (docs/spec-quickbooks-push.md §5): a phase of the sync
 * pass (sync.ts `runSyncPass`), under the same lease, after a copy that
 * finished without error. Never a route's work: a payment path that knows
 * nothing of QuickBooks cannot be blocked by it, and a failure here never
 * fails the copy, a payment or a route.
 *
 * 1. **Read** the state in one batched read per round (at most three): our
 *    rows dated on or after `push_from`, what their allocations reach, the
 *    outbox (in the order made: `date_created`, then id), the holds, the maps.
 *    The whole state is read each phase (a community's year is a few hundred
 *    rows); no cursor is kept.
 * 2. **Plan** (core/shared/quickbooks/push.ts `planPush`) and store: a
 *    `waiting` outbox row per intent (a duplicate key is a no-op), each wait
 *    upserted as a `wait:` row with `waitStatusOf(reason)`, rows no longer
 *    needed set `not_needed`, and `origin: app` stamped on our rows queued.
 * 3. **Send** (only with `push_state: on`; `paused` queues and sends nothing),
 *    one at a time, at most PUSH_MAX_PER_PASS, while the budget holds: a
 *    filtered update claims the row (`status` and `attempts` unchanged since
 *    read) as `sending` with a 2-minute lease; the record is planned again
 *    with the unsent rows left out (the outbox keeps only its hash); sent, the
 *    row keeps QuickBooks' id and token and our row gets `qbo_realm`,
 *    `qbo_id` and `origin`.
 *
 * A lost answer (OutcomeUnknown, a timeout, a lease run out) leaves the row
 * `unknown` with `next_try` = when it was tried. It is sent again (same
 * `request_id`) only by a phase whose copy started after that: the copy
 * adopts it first if it met our marker (sync.ts, `adoptWritten`).
 *
 * Retries: 429, and a failure before the write was sent, wait 1, 5, 20, 60
 * minutes, then hourly; a 5xx answer to a write is a lost answer (above) and
 * stops the phase; a refusal is
 * `needs_person` (`closed_period` for Intuit's 6210, else `refused:<code>`:
 * Intuit's words are not stored, the outbox has no field for them); a stale
 * `SyncToken` reads the invoice once and tries once more (a new request id:
 * an update or void done twice changes nothing), then holds
 * `changed_in_quickbooks`; a 401 leaves every row as it was and the link
 * becomes `failing`.
 */
import * as sdk from "@directus/sdk";
import type { AccountingAdapter, AccountingPush, AccountingRef, ConnectionAdapter } from "#core/shared/connections/categories";
import {
  KIND_ORDER,
  isWaitRow,
  planPush,
  requestIdOf,
  waitStatusOf,
  type AccountMapRow,
  type CustomerMatch,
  type Environment,
  type HoldLite,
  type OurAllocation,
  type OurCharge,
  type OurPayout,
  type OurTransaction,
  type OurTransfer,
  type OutboxLite,
  type OutboxStatus,
  type PayoutItem,
  type PushIntent,
  type PushKind,
  type PushPlan,
  type PushState,
} from "#core/shared/quickbooks/push";
import type { ClassifyCtx, OurPaymentLite, WrittenLite } from "#core/shared/quickbooks/holds";
import type { HoldReason } from "#core/shared/quickbooks/push-words";
import { originOf } from "#core/shared/quickbooks/origin";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { withConnection, type SealedConnectionRow } from "#core/server/connections/call";
import { OutcomeUnknown, PushRefused, RateLimited } from "#core/server/connections/quickbooks";
import type { ConnectionKeys } from "#core/server/utils/connection-secrets";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { quickbooksPushOn } from "#core/server/utils/quickbooks";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { landedFundIds } from "#core/shared/quickbooks/landed";
import type { PayToAccount } from "#core/shared/payments/pay-to";

// ── Limits ──────────────────────────────────────────────────────────────────

export const PUSH_MAX_PER_PASS = 100;
/** A row's lease while `sending`. */
export const SEND_LEASE_MS = 2 * 60_000;
/** 429 and 5xx: minutes before the n-th retry; hourly after. */
export const RETRY_MINUTES: readonly number[] = [1, 5, 20, 60];
/** No send starts with less than this left of the pass (sync.ts PAGE_RESERVE_MS). */
export const SEND_RESERVE_MS = 2_000;
const ID_CHUNK = 150;

// ── Directus ────────────────────────────────────────────────────────────────

type Row = Record<string, any>;
const req = (cmd: unknown): Promise<any> => getTypedDirectus().request(cmd as any);
// Looked up at call time: a test's partial mock of the SDK still loads this file.
const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItems = (...a: unknown[]) => (sdk as any).createItems(...a);
const updateItems = (...a: unknown[]) => (sdk as any).updateItems(...a);
const updateItemsBatch = (...a: unknown[]) => (sdk as any).updateItemsBatch(...a);

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;
const day10 = (v: unknown): string | null => (typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : null);
const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

// ── The link ────────────────────────────────────────────────────────────────

/** `quickbooks_links` fields the push reads (named only while QUICKBOOKS_PUSH=1). */
export const PUSH_LINK_FIELDS = ["offline_recorder", "push_from", "push_state", "tracking"] as const;

export interface PushLinkRow {
  id: string;
  realm_id: string;
  environment?: string | null;
  mode?: string | null;
  status?: string | null;
  offline_recorder?: string | null;
  push_from?: string | null;
  push_state?: string | null;
  tracking?: unknown;
}

const modeOf = (l: PushLinkRow) => (l.mode === "app_leads" ? "app_leads" : l.mode === "quickbooks_leads" ? "quickbooks_leads" : null);

/**
 * Is HOA Connect writing for this link (on or paused)? Then the copy sorts
 * what it reads (holds.ts) and the phase plans. Never with the flag off.
 */
export function pushWriting(l: PushLinkRow | null | undefined): boolean {
  return !!l && quickbooksPushOn() && !!modeOf(l) && !!day10(l.push_from) && (l.push_state === "on" || l.push_state === "paused") && l.status !== "frozen" && l.status !== "confirming";
}

/** May the phase send now (§5: `push_state: on`, status live)? */
export function pushSending(l: PushLinkRow): boolean {
  return pushWriting(l) && l.push_state === "on";
}

export interface PushCtx {
  orgId: string;
  link: PushLinkRow;
  operatingFundId: string;
  fundNames: Record<string, string>;
}

// ── Reading the state ───────────────────────────────────────────────────────

export const OUTBOX_FIELDS = [
  "id", "kind", "source_collection", "source_id", "dedupe_key", "request_id", "payload_hash", "amount", "day", "label",
  "status", "reason", "attempts", "next_try", "lease_until", "qbo_entity", "qbo_id", "sync_token", "sent_at", "date_created",
] as const;
export const HOLD_FIELDS = [
  "id", "hold_key", "reason", "qbo_entity", "qbo_id", "qbo_customer_id", "label", "amount", "day", "transaction", "charge", "status", "decision",
] as const;
const ACCOUNT_FIELDS = ["id", "role", "fund", "request_type", "qbo_id"];
const CUSTOMER_FIELDS = ["id", "qbo_customer_id", "unit", "member", "status"];
const CHARGE_FIELDS = ["id", "member", "unit", "fund", "request_type", "title", "amount", "period_start", "date_created", "due_date", "status", "origin", "source", "qbo_id"];
const txFields = () => [
  "id", "member", "unit", "status", "amount", "convenience_fee", "net_amount", "available_on", "livemode", "origin", "stripe_payment_intent_id",
  "unidentified", "payout", "description", "date_created", "qbo_id",
  ...(receivablesFieldsOn() ? ["method", "reference", "received_on", "deposit"] : []),
];
const ALLOC_FIELDS = ["id", "transaction", "payment_request", "kind", "amount", "date", "date_created", "refund_ref"];
const PAYOUT_FIELDS = ["id", "amount", "status", "arrival_date", "livemode", "automatic", "payout_account", "items", "items_read_at", "qbo_id"];
const TRANSFER_FIELDS = ["id", "from_fund", "to_fund", "amount", "date", "status", "kind", "origin", "reason", "qbo_id"];

/** What the phase reads, as rows and as the planner's state. */
export interface PushRead {
  state: PushState;
  /** Outbox rows by id, in the order made. */
  outbox: Row[];
  holds: Row[];
  /** Our rows by collection and id (for `origin` stamps). */
  rows: Record<string, Map<string, Row>>;
}

const REFUND_ITEM = new Set(["refund", "payment_refund", "payment_failure_refund"]);
const RETURN_ITEM = new Set(["payment_reversal", "return"]);
/** A stored payout item (core/shared/billing/payout-items.ts) in the planner's words. */
function payoutItemOf(i: Row): PayoutItem | null {
  const t = String(i?.type ?? "");
  if (t === "destination_payment") return null;
  const c = Math.abs(Number(i?.cents ?? Math.round(Number(i?.amount ?? 0) * 100)) || 0);
  const type = REFUND_ITEM.has(t) ? "refund" : RETURN_ITEM.has(t) ? "return" : /dispute|adjustment/.test(t) ? "dispute" : t.startsWith("application_fee") ? "application_fee" : t;
  return { type, cents: c };
}

const outboxLite = (r: Row): OutboxLite => ({
  kind: r.kind as PushKind,
  sourceCollection: String(r.source_collection ?? ""),
  sourceId: String(r.source_id ?? ""),
  dedupeKey: String(r.dedupe_key),
  status: (r.status ?? "waiting") as OutboxStatus,
  payloadHash: String(r.payload_hash ?? ""),
  reason: r.reason ?? null,
  qboId: r.qbo_id ?? null,
  sentAt: r.sent_at ?? null,
  cents: r.amount == null ? null : cents(r.amount),
});

const holdLite = (h: Row): HoldLite => ({
  id: String(h.id),
  reason: h.reason as HoldReason,
  status: h.status === "settled" ? "settled" : "open",
  decision: h.decision ?? null,
  qboEntity: h.qbo_entity ?? null,
  qboId: h.qbo_id == null ? null : String(h.qbo_id),
  transactionId: idOf(h.transaction),
  chargeId: idOf(h.charge),
});

const byMade = (a: Row, b: Row) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")) || String(a.id).localeCompare(String(b.id));

/** The planner's state for one link: at most three batched reads. */
export async function readPushState(ctx: PushCtx): Promise<PushRead> {
  const { orgId, link } = ctx;
  const from = day10(link.push_from) ?? "9999-12-31";
  const org = { organization: { _eq: orgId } };
  const recv = receivablesFieldsOn();
  const ways = paymentOptionsOn();
  const first = await readItemsBatch({
    outbox: { collection: "quickbooks_outbox", filter: { link: { _eq: link.id } }, fields: [...OUTBOX_FIELDS], sort: ["date_created", "id"], limit: -1 },
    holds: { collection: "quickbooks_holds", filter: { link: { _eq: link.id } }, fields: [...HOLD_FIELDS], limit: -1 },
    accounts: { collection: "quickbooks_account_map", filter: { link: { _eq: link.id } }, fields: ACCOUNT_FIELDS, limit: -1 },
    customers: { collection: "quickbooks_customer_map", filter: { link: { _eq: link.id } }, fields: CUSTOMER_FIELDS, limit: -1 },
    charges: { collection: "payment_requests", filter: { _and: [org, { _or: [{ date_created: { _gte: from } }, { period_start: { _gte: from } }] }] }, fields: CHARGE_FIELDS, limit: -1 },
    txs: {
      collection: "payment_transactions",
      filter: { _and: [org, { _or: [{ date_created: { _gte: from } }, ...(recv ? [{ received_on: { _gte: from } }] : [])] }] },
      fields: txFields(),
      limit: -1,
    },
    payouts: { collection: "stripe_payouts", filter: { _and: [org, { arrival_date: { _gte: from } }] }, fields: PAYOUT_FIELDS, limit: -1 },
    transfers: { collection: "fund_transfers", filter: { _and: [org, { date: { _gte: from } }] }, fields: TRANSFER_FIELDS, limit: -1 },
    units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "payout_account", ...(ways ? ["pay_to"] : [])], limit: -1 },
    // Where a Zelle, ACH or wire is sent, and the bank accounts it can reach (landed.ts).
    ...(ways ? { payTos: { collection: "pay_to_accounts", filter: org, fields: ["id", "bank_account", "is_default", "status"], limit: -1 } } : {}),
    ...(recv ? { bankAccounts: { collection: "bank_accounts", filter: org, fields: ["id", "fund"], limit: -1 } } : {}),
  } as Record<string, ReadSpec>);

  const charges = new Map<string, Row>(((first.charges ?? []) as Row[]).map((r) => [String(r.id), r]));
  const txs = new Map<string, Row>(((first.txs ?? []) as Row[]).map((r) => [String(r.id), r]));
  const payouts = (first.payouts ?? []) as Row[];

  // Round 2: the allocations of our payments and on our charges; the payments in each payout.
  const second: Record<string, ReadSpec> = {};
  chunks([...txs.keys()], ID_CHUNK).forEach((part, i) => {
    second[`at${i}`] = { collection: "payment_allocations", filter: { _and: [org, { transaction: { _in: part } }] }, fields: ALLOC_FIELDS, limit: -1 };
  });
  chunks([...charges.keys()], ID_CHUNK).forEach((part, i) => {
    second[`ac${i}`] = { collection: "payment_allocations", filter: { _and: [org, { payment_request: { _in: part } }] }, fields: ALLOC_FIELDS, limit: -1 };
  });
  chunks(payouts.map((p) => String(p.id)), ID_CHUNK).forEach((part, i) => {
    second[`pt${i}`] = { collection: "payment_transactions", filter: { _and: [org, { payout: { _in: part } }] }, fields: txFields(), limit: -1 };
  });
  // The payments sent to a bank: their deposit, their bank line, the notice they answered.
  const sent = [...txs.values()].filter((t) => recv && ["zelle", "ach", "wire", "other"].includes(String(t.method)));
  chunks([...new Set(sent.map((t) => idOf(t.deposit)).filter((id): id is string => !!id))], ID_CHUNK).forEach((part, i) => {
    second[`dp${i}`] = { collection: "payment_deposits", filter: { _and: [org, { id: { _in: part } }] }, fields: ["id", "bank_account"], limit: -1 };
    second[`bl${i}`] = { collection: "bank_transactions", filter: { _and: [org, { deposit: { _in: part } }, { removed_at: { _null: true } }] }, fields: ["id", "account", "deposit", "matched_at"], limit: -1 };
  });
  if (ways) {
    chunks(sent.map((t) => String(t.id)), ID_CHUNK).forEach((part, i) => {
      second[`nt${i}`] = { collection: "payment_notices", filter: { _and: [org, { status: { _eq: "matched" } }, { transaction: { _in: part } }] }, fields: ["id", "transaction", "pay_to"], limit: -1 };
    });
  }
  const allocs = new Map<string, Row>();
  const depositAccount = new Map<string, string>();
  const lineAccount = new Map<string, string>();
  const lineMatchedAt = new Map<string, string>();
  const noticePayTo = new Map<string, string>();
  const note = (into: Map<string, string>, key: unknown, value: unknown) => {
    const k = idOf(key);
    const v = idOf(value);
    if (k && v) into.set(k, v);
  };
  if (Object.keys(second).length) {
    const got = await readItemsBatch(second);
    for (const [k, rows] of Object.entries(got)) {
      for (const r of (rows ?? []) as Row[]) {
        if (k.startsWith("pt")) {
          if (!txs.has(String(r.id))) txs.set(String(r.id), r);
        } else if (k.startsWith("dp")) note(depositAccount, r.id, r.bank_account);
        else if (k.startsWith("bl")) {
          note(lineAccount, r.deposit, r.account);
          note(lineMatchedAt, r.deposit, r.matched_at);
        }
        else if (k.startsWith("nt")) note(noticePayTo, r.transaction, r.pay_to);
        else allocs.set(String(r.id), r);
      }
    }
  }
  // Round 3: charges our payments paid that are dated before `push_from` (or copied).
  const missing = [...new Set([...allocs.values()].map((a) => idOf(a.payment_request)).filter((id): id is string => !!id && !charges.has(id)))];
  if (missing.length) {
    const third: Record<string, ReadSpec> = {};
    chunks(missing, ID_CHUNK).forEach((part, i) => {
      third[`c${i}`] = { collection: "payment_requests", filter: { _and: [org, { id: { _in: part } }] }, fields: CHARGE_FIELDS, limit: -1 };
    });
    for (const rows of Object.values(await readItemsBatch(third))) for (const r of (rows ?? []) as Row[]) charges.set(String(r.id), r);
  }

  const unitName = new Map(((first.units ?? []) as Row[]).map((u) => [String(u.id), u.unit_number == null ? null : String(u.unit_number)]));
  const funds = (first.funds ?? []) as Row[];
  const landing = {
    operatingFundId: ctx.operatingFundId,
    funds: funds.map((f) => ({ id: String(f.id), pay_to: idOf(f.pay_to) })),
    payTos: ((first.payTos ?? []) as Row[]).map((a): PayToAccount => ({ id: String(a.id), bank_account: idOf(a.bank_account), is_default: !!a.is_default, status: a.status ?? null })),
    bankAccounts: ((first.bankAccounts ?? []) as Row[]).map((a) => ({ id: String(a.id), fund: idOf(a.fund) })),
  };
  const chargeFunds = new Map<string, Array<string | null>>();
  for (const a of allocs.values()) {
    const tx = idOf(a.transaction);
    const charge = charges.get(idOf(a.payment_request) ?? "");
    if (tx && charge) chargeFunds.set(tx, [...(chargeFunds.get(tx) ?? []), idOf(charge.fund)]);
  }
  const landedOf = (t: Row) => {
    const deposit = idOf(t.deposit) ?? "";
    const evidence = { ...landing, noticePayToId: noticePayTo.get(String(t.id)) ?? null, chargeFundIds: chargeFunds.get(String(t.id)) ?? [] };
    const bankAccountId = depositAccount.get(deposit) ?? lineAccount.get(deposit) ?? null;
    return {
      landedFundIds: landedFundIds({ ...evidence, bankAccountId }),
      // A payment written before its bank line was matched went where the rest said (plan §7 Q14).
      ...(bankAccountId ? { landedBeforeBankFundIds: landedFundIds(evidence), bankSeenAt: lineMatchedAt.get(deposit) ?? null } : {}),
    };
  };
  const ourCharges: OurCharge[] = [...charges.values()].map((c) => ({
    id: String(c.id),
    memberId: idOf(c.member),
    unitId: idOf(c.unit),
    unitName: unitName.get(idOf(c.unit) ?? "") ?? null,
    fundId: idOf(c.fund),
    requestType: c.request_type ?? null,
    title: String(c.title ?? ""),
    cents: cents(c.amount),
    day: day10(c.period_start) ?? day10(c.date_created) ?? from,
    due: day10(c.due_date),
    status: c.status ?? null,
    origin: c.origin ?? null,
    source: c.source ?? null,
    qboId: c.qbo_id == null ? null : String(c.qbo_id),
  }));
  const ourTxs: OurTransaction[] = [...txs.values()].map((t) => ({
    id: String(t.id),
    memberId: idOf(t.member),
    unitId: idOf(t.unit),
    unitName: unitName.get(idOf(t.unit) ?? "") ?? null,
    method: recv ? (t.method ?? null) : null,
    status: t.status ?? null,
    cents: cents(t.amount) - cents(t.convenience_fee),
    netCents: t.net_amount == null ? null : cents(t.net_amount),
    day: day10(t.received_on) ?? day10(t.date_created) ?? from,
    settledDay: day10(t.available_on),
    livemode: t.livemode ?? null,
    origin: t.origin ?? null,
    intentId: t.stripe_payment_intent_id ?? null,
    unidentified: t.unidentified === true,
    ...landedOf(t),
    payoutId: idOf(t.payout),
    reference: t.reference ?? null,
    description: t.description ?? null,
  }));
  const ourAllocs: OurAllocation[] = [...allocs.values()]
    .filter((a) => idOf(a.transaction))
    .map((a) => ({
      id: String(a.id),
      transactionId: idOf(a.transaction)!,
      chargeId: idOf(a.payment_request),
      kind: a.kind,
      cents: cents(a.amount),
      day: day10(a.date) ?? day10(a.date_created) ?? from,
      refundRef: a.refund_ref ?? null,
    }));
  const ourPayouts: OurPayout[] = payouts.map((p) => {
    const account = idOf(p.payout_account);
    const payments = ourTxs.filter((t) => t.payoutId === String(p.id)).map((t) => ({ type: "payment", transactionId: t.id, cents: t.cents }));
    const stored = Array.isArray(p.items) ? (p.items as Row[]) : [];
    return {
      id: String(p.id),
      cents: cents(p.amount),
      status: p.status ?? null,
      day: day10(p.arrival_date) ?? from,
      livemode: p.livemode ?? null,
      automatic: p.automatic !== false,
      routed: !!account,
      fundIds: account ? funds.filter((f) => idOf(f.payout_account) === account).map((f) => String(f.id)) : [],
      items: p.items_read_at ? [...payments, ...(stored.map(payoutItemOf).filter(Boolean) as PayoutItem[])] : null,
    };
  });
  const ourTransfers: OurTransfer[] = ((first.transfers ?? []) as Row[]).map((f) => ({
    id: String(f.id),
    fromFundId: idOf(f.from_fund) ?? ctx.operatingFundId,
    toFundId: idOf(f.to_fund) ?? ctx.operatingFundId,
    cents: cents(f.amount),
    day: day10(f.date),
    status: f.status ?? null,
    kind: f.kind ?? null,
    origin: f.origin ?? null,
    reason: f.reason ?? null,
  }));
  const outbox = ((first.outbox ?? []) as Row[]).slice().sort(byMade);
  const holds = (first.holds ?? []) as Row[];
  const state: PushState = {
    link: {
      realm: link.realm_id,
      mode: modeOf(link) ?? "quickbooks_leads",
      offlineRecorder: link.offline_recorder === "bookkeeper" ? "bookkeeper" : "app",
      pushFrom: day10(link.push_from),
      environment: (link.environment === "production" || link.environment === "sandbox" ? link.environment : "demo") as Environment,
      tracking: link.tracking && typeof link.tracking === "object" ? (link.tracking as { classes?: boolean; locations?: boolean }) : null,
    },
    operatingFundId: ctx.operatingFundId,
    fundNames: { ...Object.fromEntries(funds.map((f) => [String(f.id), String(f.name ?? "")])), ...ctx.fundNames },
    charges: ourCharges,
    transactions: ourTxs,
    allocations: ourAllocs,
    payouts: ourPayouts,
    transfers: ourTransfers,
    customers: ((first.customers ?? []) as Row[]).map(
      (c): CustomerMatch => ({ qboCustomerId: String(c.qbo_customer_id), unitId: idOf(c.unit), memberId: idOf(c.member), status: c.status ?? null })
    ),
    accounts: ((first.accounts ?? []) as Row[])
      .filter((a) => a.qbo_id)
      .map((a): AccountMapRow => ({ role: a.role, fundId: idOf(a.fund), requestType: a.request_type ?? null, qboId: String(a.qbo_id) })),
    // Households a person asked to add (customers/create): planned until sent.
    customerAsks: outbox
      .filter((r) => r.kind === "customer" && r.status !== "sent" && r.status !== "not_needed" && String(r.dedupe_key).startsWith("cust:"))
      .map((r) => ({ unitId: String(r.source_id), displayName: String(r.label ?? "") })),
    outbox: outbox.map(outboxLite),
    holds: holds.map(holdLite),
  };
  return {
    state,
    outbox,
    holds,
    rows: { payment_requests: charges, payment_transactions: txs, fund_transfers: new Map(((first.transfers ?? []) as Row[]).map((r) => [String(r.id), r])) },
  };
}

// ── What the copy needs to sort what it reads (holds.ts) ───────────────────

/**
 * The context `classifyAll` reads, from the push state: what we wrote (sent
 * outbox rows), our payments written or waiting (with the customer the match
 * points to) and the holds.
 */
export function classifyCtxOf(read: PushRead, opts: { intuitPayOn?: boolean } = {}): ClassifyCtx & { voidedByUs: Set<string> } {
  const s = read.state;
  const from = s.link.pushFrom ?? "9999-12-31";
  const written: WrittenLite[] = [];
  const latestInvoice = new Map<string, WrittenLite>();
  const voidedByUs = new Set<string>();
  for (const r of read.outbox) {
    if (r.status !== "sent" || !r.qbo_id || String(r.dedupe_key).startsWith("wait:")) continue;
    if (r.kind === "invoice_void") {
      voidedByUs.add(String(r.qbo_id));
      continue;
    }
    const entity = r.qbo_entity ?? null;
    if (entity !== "Payment" && entity !== "Invoice" && entity !== "CreditMemo") continue;
    const w: WrittenLite = { qboEntity: entity, qboId: String(r.qbo_id), sourceId: String(r.source_id), cents: r.amount == null ? 0 : cents(r.amount), day: day10(r.day) };
    if (entity === "Invoice") latestInvoice.set(w.qboId, w);
    else written.push(w);
  }
  written.push(...latestInvoice.values());
  const confirmed = s.customers.filter((c) => c.status === "confirmed");
  const customerOf = (unitId: string | null, memberId: string | null): string | null => {
    const u = unitId ? confirmed.filter((c) => c.unitId === unitId).map((c) => c.qboCustomerId).sort()[0] : undefined;
    if (u) return u;
    const m = memberId ? [...new Set(confirmed.filter((c) => c.memberId === memberId).map((c) => c.qboCustomerId))] : [];
    return m.length === 1 ? m[0]! : null;
  };
  const sentPayment = new Map<string, string>();
  for (const r of read.outbox) if (r.kind === "payment" && r.status === "sent" && r.qbo_id) sentPayment.set(String(r.source_id), String(r.qbo_id));
  const ours: OurPaymentLite[] = s.transactions
    .filter((t) => t.method !== "credit_memo" && (t.status === "succeeded" || t.status === "refunded") && t.day >= from)
    .filter((t) => originOf({ origin: t.origin, stripe_payment_intent_id: t.intentId, day: t.day }, { push_from: from }) === "app")
    .map((t) => ({ transactionId: t.id, customerId: customerOf(t.unitId, t.memberId), cents: t.cents, day: t.day, qboId: sentPayment.get(t.id) ?? null }));
  return {
    realm: s.link.realm,
    mode: s.link.mode,
    offlineRecorder: s.link.offlineRecorder,
    // Until payment_options says the QuickBooks invoice-link method is on (spec §9: those payments are held).
    intuitPayOn: opts.intuitPayOn ?? false,
    written,
    ours,
    holds: s.holds,
    voidedByUs,
  };
}

// ── Holds ───────────────────────────────────────────────────────────────────

export interface HoldDraft {
  hold_key: string;
  reason: HoldReason;
  qbo_entity: string | null;
  qbo_id: string | null;
  qbo_customer_id?: string | null;
  label?: string | null;
  /** Dollars. */
  amount?: number | null;
  day?: string | null;
  transaction?: string | null;
  charge?: string | null;
}

/**
 * Create the holds not yet stored (`hold_key` is unique: a duplicate is a
 * no-op). `known` is the keys already stored; created keys are added to it.
 */
export async function storeHolds(orgId: string, linkId: string, drafts: readonly HoldDraft[], known: Set<string>): Promise<number> {
  const fresh = new Map<string, HoldDraft>();
  for (const d of drafts) if (!known.has(d.hold_key) && !fresh.has(d.hold_key)) fresh.set(d.hold_key, d);
  if (!fresh.size) return 0;
  const rows = [...fresh.values()].map((d) => ({ organization: orgId, link: linkId, status: "open", ...d, label: d.label ? String(d.label).slice(0, 160) : null }));
  let made = 0;
  try {
    await req(createItems("quickbooks_holds", rows, { fields: ["id"] }));
    made = rows.length;
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    for (const r of rows) {
      try {
        await req(createItems("quickbooks_holds", [r], { fields: ["id"] }));
        made++;
      } catch (err) {
        if (!isRecordNotUnique(err)) throw err;
      }
    }
  }
  for (const k of fresh.keys()) known.add(k);
  return made;
}

// ── Storing a plan ──────────────────────────────────────────────────────────

const ORIGIN_STAMPED = new Set(["payment_requests", "payment_transactions", "fund_transfers"]);

/**
 * Store a plan: intents as `waiting` rows, waits upserted as `wait:` rows,
 * `notNeeded` set, and `origin: app` on our rows queued. Returns the outbox
 * after, in the order made (new rows last).
 */
export async function storePlan(ctx: PushCtx, read: PushRead, plan: PushPlan, nowIso: string): Promise<Row[]> {
  const byKey = new Map(read.outbox.map((r) => [String(r.dedupe_key), r]));
  const base = { organization: ctx.orgId, link: ctx.link.id };
  const creates: Row[] = [];
  for (const i of plan.intents) {
    if (byKey.has(i.dedupeKey)) continue;
    creates.push({
      ...base,
      kind: i.kind,
      source_collection: i.source.collection,
      source_id: i.source.id,
      dedupe_key: i.dedupeKey,
      request_id: i.requestId,
      payload_hash: i.hash,
      amount: fromCents(i.cents),
      day: i.day || null,
      label: i.label.slice(0, 160),
      status: "waiting",
      reason: null,
      attempts: 0,
    });
  }
  const updates: Row[] = [];
  for (const w of plan.waits) {
    const status = waitStatusOf(w.reason);
    const cur = byKey.get(w.dedupeKey);
    if (cur) {
      if (cur.status !== status || cur.reason !== w.reason) updates.push({ id: cur.id, status, reason: w.reason });
      continue;
    }
    creates.push({
      ...base,
      kind: w.kind,
      source_collection: w.source.collection,
      source_id: w.source.id,
      dedupe_key: w.dedupeKey,
      request_id: requestIdOf(w.dedupeKey),
      payload_hash: "",
      label: w.subject ? String(w.subject).slice(0, 160) : null,
      status,
      reason: w.reason,
      attempts: 0,
    });
  }
  for (const k of plan.notNeeded) {
    const cur = byKey.get(k);
    if (cur && cur.status !== "not_needed") updates.push({ id: cur.id, status: "not_needed" });
  }
  const made: Row[] = [];
  if (creates.length) {
    try {
      made.push(...(((await req(createItems("quickbooks_outbox", creates, { fields: [...OUTBOX_FIELDS] }))) ?? []) as Row[]));
    } catch (e) {
      // Another writer stored some first: each row alone, a duplicate key is a no-op.
      if (!isRecordNotUnique(e)) throw e;
      for (const c of creates) {
        try {
          made.push(...(((await req(createItems("quickbooks_outbox", [c], { fields: [...OUTBOX_FIELDS] }))) ?? []) as Row[]));
        } catch (err) {
          if (!isRecordNotUnique(err)) throw err;
        }
      }
    }
  }
  if (updates.length) await req(updateItemsBatch("quickbooks_outbox", updates));

  // Origin is stamped by whoever first handles the row (spec §2.4).
  const stamps = new Map<string, Row[]>();
  const seen = new Set<string>();
  for (const i of plan.intents) {
    const c = i.source.collection;
    if (!ORIGIN_STAMPED.has(c) || seen.has(`${c}:${i.source.id}`)) continue;
    seen.add(`${c}:${i.source.id}`);
    const row = read.rows[c]?.get(i.source.id);
    if (row && row.origin == null) {
      stamps.set(c, [...(stamps.get(c) ?? []), { id: i.source.id, origin: "app" }]);
      row.origin = "app";
    }
  }
  for (const [c, items] of stamps) await req(updateItemsBatch(c, items));

  const patched = new Map(updates.map((u) => [String(u.id), u]));
  const after = read.outbox.map((r) => (patched.has(String(r.id)) ? { ...r, ...patched.get(String(r.id)) } : r));
  return [...after, ...made.map((m) => ({ date_created: nowIso, attempts: 0, ...m }))];
}

// ── Sending ─────────────────────────────────────────────────────────────────

export type SendAnswer<T> =
  | { ok: true; value: T }
  | { ok: false; failure: "unknown" | "timeout" | "rate_limited" | "down" | "auth"; waitMs?: number; serverError?: boolean }
  | { ok: false; failure: "refused"; code: string; message: string };

/** One adapter call. Never throws for QuickBooks' answers; each comes back as a failure. */
export type PushSender = <T>(fn: (p: AccountingPush) => Promise<T>, timeoutMs: number) => Promise<SendAnswer<T>>;

/** The sender for a stored connection: `withConnection` around the adapter's `push`. */
export function connectionSender(connection: SealedConnectionRow, opts: { now?: () => Date; keys?: ConnectionKeys } = {}): PushSender {
  return async <T>(fn: (p: AccountingPush) => Promise<T>, timeoutMs: number): Promise<SendAnswer<T>> => {
    try {
      return await withConnection(
        connection,
        async (a: ConnectionAdapter): Promise<SendAnswer<T>> => {
          const push = a.category === "accounting" ? (a as AccountingAdapter).push : undefined;
          if (!push) return { ok: false, failure: "down" };
          try {
            return { ok: true, value: await fn(push) };
          } catch (e) {
            if (e instanceof OutcomeUnknown) return { ok: false, failure: "unknown", ...(e.serverError ? { serverError: true } : {}) };
            if (e instanceof PushRefused) return { ok: false, failure: "refused", code: e.code, message: e.message };
            if (e instanceof RateLimited) return { ok: false, failure: "rate_limited", waitMs: e.waitMs };
            throw e;
          }
        },
        { timeoutMs, now: opts.now, keys: opts.keys }
      );
    } catch (e) {
      const reason = (e as { data?: { reason?: unknown } })?.data?.reason;
      if (reason === "provider_auth") return { ok: false, failure: "auth" };
      if (reason === "provider_timeout") return { ok: false, failure: "timeout" };
      return { ok: false, failure: "down" };
    }
  };
}

export interface PushDeps {
  send: PushSender;
  now: () => Date;
  /** Milliseconds, for the budget. */
  clock: () => number;
  /** clock() value the pass must end by. */
  deadline: number;
  /** When the copy before this phase started: an `unknown` row tried before it is sent again. */
  copyStartedAt: string;
  /** Per-call timeout ceiling. */
  callTimeoutMs?: number;
}

export interface PushPhaseResult {
  planned: number;
  waits: number;
  sent: number;
  unknown: number;
  needsPerson: number;
  /** Rows another writer claimed first. */
  raced: number;
  stopped: null | "budget" | "rate_limited" | "down" | "auth" | "limit" | "paused";
  /** A 401: the link becomes `failing`. */
  linkFailing: boolean;
}

const retryAt = (now: Date, attempts: number, waitMs = 0): string =>
  new Date(now.getTime() + Math.max(waitMs, (RETRY_MINUTES[attempts - 1] ?? 60) * 60_000)).toISOString();

const ENTITY_OF: Record<PushKind, string> = {
  customer: "Customer",
  invoice: "Invoice",
  invoice_update: "Invoice",
  invoice_void: "Invoice",
  payment: "Payment",
  money_back: "JournalEntry",
  credit: "CreditMemo",
  fee: "JournalEntry",
  payout: "Transfer",
  fund_transfer: "Transfer",
};

/** Is this outbox row due to be sent now? */
function sendable(r: Row, now: Date, copyStartedAt: string): boolean {
  if (String(r.dedupe_key).startsWith("wait:")) return false;
  const nowIso = now.toISOString();
  if (r.status === "waiting") return !r.next_try || String(r.next_try) <= nowIso;
  // A lost answer: only once a copy that started after the attempt has finished (it adopts first).
  if (r.status === "unknown") return !r.next_try || String(r.next_try) < copyStartedAt;
  // A crashed sender: its lease ran out before this pass's copy started.
  if (r.status === "sending") return !!r.lease_until && String(r.lease_until) < copyStartedAt;
  return false;
}

/**
 * The phase: read, plan, store, send. Throws only for a Directus failure in
 * reading or storing; sync.ts catches everything (a failure here never fails
 * the copy).
 */
export async function runPushPhase(ctx: PushCtx, deps: PushDeps): Promise<PushPhaseResult> {
  const result: PushPhaseResult = { planned: 0, waits: 0, sent: 0, unknown: 0, needsPerson: 0, raced: 0, stopped: null, linkFailing: false };
  if (!pushWriting(ctx.link)) return result;
  const nowIso = deps.now().toISOString();
  const read = await readPushState(ctx);
  const plan = planPush(read.state);
  result.planned = plan.intents.length;
  result.waits = plan.waits.length;
  const outbox = await storePlan(ctx, read, plan, nowIso);
  if (!pushSending(ctx.link)) {
    result.stopped = "paused";
    return result;
  }

  // The records: planned again with every row still to send left out.
  const due = outbox.filter((r) => sendable(r, deps.now(), deps.copyStartedAt));
  if (!due.length) return result;
  const dueKeys = new Set(due.map((r) => String(r.dedupe_key)));
  const stored = outbox.map(outboxLite).filter((r) => !dueKeys.has(r.dedupeKey));
  const again = planPush({ ...read.state, outbox: stored });
  const intentOf = new Map<string, PushIntent>(again.intents.map((i) => [i.dedupeKey, i]));
  const ord = (k: string) => KIND_ORDER.indexOf(k as PushKind);
  due.sort((a, b) => ord(a.kind) - ord(b.kind) || String(a.day ?? "").localeCompare(String(b.day ?? "")) || String(a.source_id).localeCompare(String(b.source_id)));

  const rowByKey = new Map(outbox.map((r) => [String(r.dedupe_key), r]));
  const knownHolds = new Set(read.holds.map((h) => String(h.hold_key)));
  let sends = 0;
  for (const row of due) {
    const intent = intentOf.get(String(row.dedupe_key));
    if (!intent) continue; // Not wanted as stored any more: it stays as it is, for a person to see.
    if (sends >= PUSH_MAX_PER_PASS) {
      result.stopped = "limit";
      break;
    }
    const left = deps.deadline - deps.clock();
    if (left < SEND_RESERVE_MS) {
      result.stopped = "budget";
      break;
    }
    // Its invoice has no id yet (a lost answer): it waits its turn, and nothing else waits for it.
    if ((intent.kind === "invoice_update" || intent.kind === "invoice_void") && !rowByKey.get(String(intent.target))?.qbo_id) continue;
    // Claim: status and attempts unchanged since read. A first send stores what it is about to say,
    // so a lost answer is known by what was sent; a row sent again keeps that.
    const resend = row.status === "unknown" || row.status === "sending";
    const said: Row = resend ? {} : { payload_hash: intent.hash, amount: fromCents(intent.cents), day: intent.day || null };
    const attempts = Number(row.attempts ?? 0);
    const claimed = (await req(
      updateItems(
        "quickbooks_outbox",
        { filter: { _and: [{ id: { _eq: row.id } }, { status: { _eq: row.status } }, row.attempts == null ? { attempts: { _null: true } } : { attempts: { _eq: attempts } }] }, limit: -1 },
        { ...said, status: "sending", attempts: attempts + 1, lease_until: new Date(deps.now().getTime() + SEND_LEASE_MS).toISOString(), next_try: deps.now().toISOString() },
        { fields: ["id"] }
      )
    )) as Row[] | null;
    if (Array.isArray(claimed) && !claimed.length) {
      result.raced++;
      continue;
    }
    Object.assign(row, said);
    sends++;
    const timeoutMs = Math.min(deps.callTimeoutMs ?? 30_000, left - 500);
    const outcome = await sendOne(ctx, intent, row, rowByKey, deps, timeoutMs, knownHolds);
    const at = deps.now();
    const back = (data: Row) => req(updateItemsBatch("quickbooks_outbox", [{ id: row.id, lease_until: null, ...data }]));
    if (outcome.ok === true) {
      result.sent++;
      continue;
    }
    switch (outcome.failure) {
      case "unknown":
      case "timeout":
        await back({ status: "unknown", next_try: at.toISOString() });
        result.unknown++;
        // A 5xx on a write: it may have been made (adopted or sent again with the same request id after the next copy), and QuickBooks is struggling.
        if (!("serverError" in outcome && outcome.serverError)) continue;
        result.stopped = "down";
        break;
      case "rate_limited":
        await back({ status: "waiting", reason: "rate_limited", next_try: retryAt(at, attempts + 1, outcome.waitMs) });
        result.stopped = "rate_limited";
        break;
      case "down":
        await back({ status: "waiting", reason: "quickbooks_down", next_try: retryAt(at, attempts + 1) });
        result.stopped = "down";
        break;
      case "auth":
        // Every row keeps its place: as it was before the claim.
        await back({ status: row.status, attempts, next_try: row.next_try ?? null, reason: "sign_in" });
        result.stopped = "auth";
        result.linkFailing = true;
        break;
      case "refused":
        await back({ status: "needs_person", reason: refusalReason(outcome.code), next_try: null });
        result.needsPerson++;
        continue;
      case "stale":
        await back({ status: "needs_person", reason: "refused:stale_token", next_try: null });
        result.needsPerson++;
        continue;
    }
    break;
  }
  return result;
}

/** `closed_period`, else `refused:<Intuit's code>` (40 characters at most). */
export function refusalReason(code: string): string {
  if (code === "closed_period") return "closed_period";
  const c = String(code ?? "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 31);
  return c ? `refused:${c}` : "refused";
}

type SendOutcome = { ok: true } | { ok: false; failure: "unknown" | "timeout" | "rate_limited" | "down" | "auth"; waitMs?: number; serverError?: boolean } | { ok: false; failure: "refused"; code: string } | { ok: false; failure: "stale" };

/** Send one claimed row and store what came back. */
async function sendOne(
  ctx: PushCtx,
  intent: PushIntent,
  row: Row,
  rowByKey: Map<string, Row>,
  deps: PushDeps,
  timeoutMs: number,
  knownHolds: Set<string>
): Promise<SendOutcome> {
  const opts = { requestId: String(row.request_id || intent.requestId) };
  const target = intent.target ? rowByKey.get(intent.target) : undefined;
  let ref: AccountingRef | null = target?.qbo_id ? { id: String(target.qbo_id), syncToken: String(target.sync_token ?? "0") } : null;
  if ((intent.kind === "invoice_update" || intent.kind === "invoice_void") && !ref) return { ok: false, failure: "down" };

  const call = (r: AccountingRef | null, o: { requestId: string } = opts) =>
    deps.send<AccountingRef | null>(async (p) => {
      if (intent.kind === "invoice_update") return p.update(intent.record, r!, o);
      if (intent.kind === "invoice_void") {
        await p.voidInvoice(r!, o);
        return r;
      }
      return p.write(intent.record, o);
    }, timeoutMs);

  let answer = await call(ref);
  // A stale SyncToken: read the invoice once and try once more.
  if (answer.ok === false && answer.failure === "refused" && answer.code === "stale_token" && ref) {
    const fresh = await deps.send((p) => p.readOne("Invoice", ref!.id), timeoutMs);
    if (fresh.ok && fresh.value) {
      ref = fresh.value;
      await req(updateItemsBatch("quickbooks_outbox", [{ id: target!.id, sync_token: ref.syncToken }]));
      target!.sync_token = ref.syncToken;
      // A new request id: QuickBooks may answer a repeated one with the refusal it kept. Only
      // updates and voids carry a token, and doing either twice changes nothing.
      answer = await call(ref, { requestId: requestIdOf(`${String(row.dedupe_key)}:token:${ref.syncToken}`) });
    }
    if (answer.ok === false && answer.failure === "refused" && answer.code === "stale_token") {
      await storeHolds(
        ctx.orgId,
        ctx.link.id,
        [{ hold_key: `${ctx.link.realm_id}:Invoice:${ref.id}`, reason: "changed_in_quickbooks", qbo_entity: "Invoice", qbo_id: ref.id, label: intent.label, amount: fromCents(intent.cents), day: intent.day || null, charge: intent.source.id }],
        knownHolds
      );
      return { ok: false, failure: "stale" };
    }
  }
  if (answer.ok === false) {
    if (answer.failure === "refused") return { ok: false, failure: "refused", code: answer.code };
    // A read-only call cannot be lost; a write that timed out may have happened.
    return { ok: false, failure: answer.failure, ...(answer.waitMs ? { waitMs: answer.waitMs } : {}), ...("serverError" in answer && answer.serverError ? { serverError: true } : {}) } as SendOutcome;
  }

  let made = answer.value ?? ref;
  // An invoice sent again after a lost answer, and the charge changed meanwhile: QuickBooks may answer
  // with the invoice it made the first time. An update right after says what is true now.
  let said = { hash: intent.hash, amount: fromCents(intent.cents) as unknown, day: (intent.day || null) as unknown };
  if (intent.kind === "invoice" && made && row.payload_hash && row.payload_hash !== intent.hash) {
    const written = made;
    const updated = await deps.send((p) => p.update(intent.record, written, { requestId: requestIdOf(`${String(row.dedupe_key)}:again:${intent.hash}`) }), timeoutMs);
    if (updated.ok && updated.value) made = updated.value;
    else said = { hash: String(row.payload_hash), amount: row.amount ?? null, day: row.day ?? null }; // The next pass plans the update.
  }
  const at = deps.now().toISOString();
  const entity = ENTITY_OF[intent.kind];
  await req(
    updateItemsBatch("quickbooks_outbox", [
      {
        id: row.id,
        status: "sent",
        reason: null,
        lease_until: null,
        next_try: null,
        sent_at: at,
        qbo_entity: entity,
        qbo_id: made?.id ?? null,
        sync_token: made?.syncToken ?? null,
        payload_hash: said.hash,
        amount: said.amount,
        day: said.day,
        label: intent.label.slice(0, 160),
      },
    ])
  );
  row.status = "sent";
  row.qbo_id = made?.id ?? null;
  row.sync_token = made?.syncToken ?? null;
  // The invoice it changed carries the newest token.
  if (intent.kind === "invoice_update" && target && made) {
    await req(updateItemsBatch("quickbooks_outbox", [{ id: target.id, sync_token: made.syncToken }]));
    target.sync_token = made.syncToken;
  }
  await stampSource(ctx, intent, made);
  return { ok: true };
}

/** Our row learns where it went: `qbo_realm`, `qbo_id`, `origin`; a customer becomes a confirmed match. */
async function stampSource(ctx: PushCtx, intent: PushIntent, made: AccountingRef | null): Promise<void> {
  if (!made) return;
  const realm = ctx.link.realm_id;
  const id = intent.source.id;
  switch (intent.kind) {
    case "invoice":
    case "invoice_update":
      await req(updateItemsBatch("payment_requests", [{ id, qbo_realm: realm, qbo_id: made.id, origin: "app" }]));
      return;
    case "payment":
      await req(updateItemsBatch("payment_transactions", [{ id, qbo_realm: realm, qbo_id: made.id, origin: "app" }]));
      return;
    case "fund_transfer":
      await req(updateItemsBatch("fund_transfers", [{ id, qbo_realm: realm, qbo_id: made.id, origin: "app" }]));
      return;
    case "payout":
      await req(updateItemsBatch("stripe_payouts", [{ id, qbo_realm: realm, qbo_id: made.id }]));
      return;
    case "customer":
      try {
        await req(
          createItems(
            "quickbooks_customer_map",
            [{ organization: ctx.orgId, link: ctx.link.id, qbo_customer_id: made.id, display_name: intent.label.slice(0, 120), address: null, unit: id, member: null, status: "confirmed", needs_backfill: false }],
            { fields: ["id"] }
          )
        );
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
      }
      return;
    default:
      return;
  }
}

/** Read the outbox of a link (for screens and tests), in the order made. */
export async function readOutbox(linkId: string): Promise<Row[]> {
  const rows = ((await req(readItems("quickbooks_outbox", { filter: { link: { _eq: linkId } }, fields: [...OUTBOX_FIELDS], sort: ["date_created", "id"], limit: -1 }))) ?? []) as Row[];
  return rows.sort(byMade);
}

export { isWaitRow };
