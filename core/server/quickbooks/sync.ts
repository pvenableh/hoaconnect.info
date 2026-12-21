/**
 * The QuickBooks sync worker (docs/spec-quickbooks.md §5 `sync.ts`, §1 claims
 * 5, 7 and 9; Decided 9). QuickBooks leads: this file only ever reads Intuit
 * and writes HOA Connect's read-only copy.
 *
 * `takeLease(linkId, owner, ms)` — one writer per realm: a conditional update
 * (free, expired or already ours), then a re-read that must show our name.
 *
 * `runSyncPass(link, { budgetMs, trigger })` — one bounded pass under the lease:
 *   1. One batched read: the link (fresh, after the lease), its connection, the
 *      customer and fund maps, the community's funds and apply order.
 *   2. Backfill, page by page in BACKFILL_ORDER, while the link has a cursor.
 *      Each page: the Intuit call (inside `withConnection`, adapter calls only),
 *      the lease renewed, the page's writes, then the cursor saved. A crash
 *      re-reads the page from the saved cursor, and the mirror plan, made from
 *      what is stored, writes nothing twice.
 *      Otherwise change-data-capture since `cdc_since`, or — past 29 days — a
 *      reconcile: the backfill again from the start, cancelling what QuickBooks
 *      no longer lists.
 *   3. Customers confirmed since (`needs_backfill`): their invoices, credit
 *      memos and payments, once the backfill is done.
 *   It stops before a page when the budget is spent (`partial`) or when
 *   QuickBooks or our limiter says slow down (`rate_limited`), and always
 *   writes the run row and releases the lease.
 *
 * A page's mirror writes, in an order that keeps a crash replayable:
 *   charges created → transactions created as `pending` → allocation rows →
 *   transactions committed (their draft in `metadata.qbo`) → charges updated,
 *   cancelled and settled (amount_paid from every allocation on them).
 * A transaction's booking units are read back from its allocation rows: every
 * mirrored row carries `refund_ref = <unit>:v<seq>` (dedupe.ts), so what is
 * stored is the truth and a half-written page is finished, not repeated.
 *
 * `syncDue()` — the cron's body: dirty links first, then links due (an hour
 * since their last run), then backfills; each pass bounded, all within
 * CRON_BUDGET_MS. Before `pnpm create:quickbooks` is applied it is a no-op.
 *
 * Nothing from Intuit's answers is logged or stored as text: `last_error` and
 * the run's `error` are our sentences.
 */
import { sweepUnconfirmed } from "#core/server/quickbooks/connect";
import { featureIsOn } from "#core/shared/features/feature-state";
import { randomBytes } from "node:crypto";
import * as sdk from "@directus/sdk";
import type { AccountingAdapter, AccountingEntity, ConnectionAdapter, QboClass, QboItem } from "#core/shared/connections/categories";
import { advance, changePlan, MAX_RESULTS, nextBackfillQuery, startCursor, BACKFILL_ORDER, type BackfillCursor, type BackfillEntity } from "#core/shared/quickbooks/cursor";
import {
  mirrorKey,
  planUpserts,
  toDrafts,
  type CustomerLink,
  type FundMapping,
  type MirrorChargeRow,
  type MirrorLine,
  type MirrorPlan,
  type MirrorState,
  type MirrorTxRow,
  type MirrorUnitRow,
  type QboCreditMemo,
  type QboCustomer,
  type QboInvoice,
  type QboPayment,
  type RequestType,
  type TxDraft,
} from "#core/shared/quickbooks/mirror";
import { qboBookingRef, fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { operatingFundOf } from "#core/shared/funds/balances";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { requestStatusAfter } from "#core/shared/billing/refund";
import { buildQuickbooksBackfillDoneEntry } from "#core/shared/ledger/entries";
import {
  CONNECTION_SECRET_FIELDS,
  CONNECTION_SYNC_TIMEOUT_MS,
  providerFailureText,
  withConnection,
  type SealedConnectionRow,
} from "#core/server/connections/call";
import { RateLimited } from "#core/server/connections/quickbooks";
import type { ConnectionKeys } from "#core/server/utils/connection-secrets";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { FUND_FIELDS, ensureFunds } from "#core/server/utils/funds";
import { asApplyOrder, chargeSettlement, mirrorAllocationRows, receivablesFieldsOn } from "#core/server/utils/allocations";
import { SYSTEM_ACTOR } from "#core/server/utils/money-approvals";
import { recordQuickbooksEntry } from "#core/server/quickbooks/oauth";
import { quickbooksPushOn } from "#core/server/utils/quickbooks";
import { classifyAll, incomingOf, type ClassifyCtx, type Incoming, type IncomingEntity } from "#core/shared/quickbooks/holds";
import {
  PUSH_LINK_FIELDS,
  classifyCtxOf,
  connectionSender,
  pushWriting,
  readPushState,
  runPushPhase,
  storeHolds,
  type HoldDraft,
  type PushCtx,
  type PushPhaseResult,
} from "#core/server/quickbooks/push";

// ── Limits ──────────────────────────────────────────────────────────────────

/** One pass's budget: the route's and each cron pass's (§1.5). */
export const SYNC_PASS_BUDGET_MS = CONNECTION_SYNC_TIMEOUT_MS;
/** The lease outlives the pass by this much, so a crashed runner's lease runs out. */
export const LEASE_MARGIN_MS = 60_000;
/** A page is not started with less than this left. */
export const PAGE_RESERVE_MS = 2_000;
/** The cron's whole budget (all passes). */
export const CRON_BUDGET_MS = 55_000;
/** A live link is synced again after this long (Decided 9: hourly CDC). */
export const SYNC_DUE_MS = 60 * 60 * 1000;
/** Ids per `_in` read. */
export const ID_CHUNK = 150;
/** What change-data-capture asks for, in one call. */
export const CDC_ENTITIES: readonly AccountingEntity[] = ["Class", "Item", "Customer", "Invoice", "CreditMemo", "Payment"];
/** Rounds of the state read before giving up (a chain of partial payments). */
export const STATE_MAX_ROUNDS = 25;

export type SyncTrigger = "connect" | "cron" | "webhook" | "manual" | "transition";
export type SyncOutcome = "ok" | "partial" | "rate_limited" | "failed";
export interface SyncCounts {
  created: number;
  updated: number;
  voided: number;
  held: number;
  unmapped: number;
}

export const SYNC_LINK_FIELDS = [
  "id", "organization", "connection", "realm_id", "company_name", "environment", "mode", "status", "cutover_date",
  "backfill_cursor", "cdc_since", "dirty_since", "lease_until", "lease_owner", "last_run_at", "connected_at", "date_created",
] as const;

/** The link fields a pass reads: with QUICKBOOKS_PUSH=1, the push fields too (spec-quickbooks-push.md §2.4). */
export const syncLinkFields = (): string[] => [...SYNC_LINK_FIELDS, ...(quickbooksPushOn() ? PUSH_LINK_FIELDS : [])];

export interface SyncLinkRow {
  id: string;
  organization: unknown;
  connection?: unknown;
  realm_id: string;
  company_name?: string | null;
  environment?: string | null;
  mode?: string | null;
  status?: string | null;
  cutover_date?: string | null;
  backfill_cursor?: unknown;
  cdc_since?: string | null;
  dirty_since?: string | null;
  lease_until?: string | null;
  lease_owner?: string | null;
  last_run_at?: string | null;
  connected_at?: string | null;
  date_created?: string | null;
  offline_recorder?: string | null;
  push_from?: string | null;
  push_state?: string | null;
  tracking?: unknown;
}

export interface SyncPassOptions {
  readonly trigger: SyncTrigger;
  readonly budgetMs?: number;
  readonly now?: () => Date;
  /** Milliseconds, for the budget; Date.now by default. */
  readonly clock?: () => number;
  readonly keys?: ConnectionKeys;
  /** The lease holder's name; a fresh one by default. */
  readonly owner?: string;
}

export interface SyncRunResult {
  readonly linkId: string;
  /** `busy`: another pass holds the lease; `skipped`: frozen or no connection. Neither writes a run. */
  readonly state: "ran" | "busy" | "skipped";
  readonly outcome: SyncOutcome | null;
  readonly calls: number;
  readonly pages: number;
  readonly counts: SyncCounts;
  readonly error: string | null;
  /** The backfill or reconcile has pages left. */
  readonly more: boolean;
  /** The writing phase, when it ran (spec-quickbooks-push.md §5). */
  readonly push?: PushPhaseResult | null;
}

/** A stored backfill cursor: cursor.ts's, plus what the pass needs to finish it. */
export interface StoredCursor extends BackfillCursor {
  /** CDC starts here once the backfill is done. */
  since?: string | null;
  /** A reconcile (status stays live); QuickBooks objects it no longer lists are cancelled. */
  reconcile?: boolean;
  /** Reconcile: the last id of the previous page of this entity. */
  afterId?: string | null;
  /** Rows created so far, for the "copy finished" entry. */
  copied?: { invoices: number; payments: number };
}

// ── Directus ────────────────────────────────────────────────────────────────

type Row = Record<string, any>;
const directus = () => getTypedDirectus();
const req = (cmd: unknown): Promise<any> => directus().request(cmd as any);
// Looked up at call time: a test's partial mock of the SDK still loads this file.
const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItems = (...a: unknown[]) => (sdk as any).createItems(...a);
const updateItems = (...a: unknown[]) => (sdk as any).updateItems(...a);
const updateItemsBatch = (...a: unknown[]) => (sdk as any).updateItemsBatch(...a);

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/** Directus's answer for a collection or field it does not have (schema not applied). */
export function isSchemaMissing(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
}

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/** Numeric ids compare as numbers, others as strings (as mirror.ts orders them). */
function cmpId(a: string, b: string): number {
  const na = /^\d+$/.test(a) ? Number(a) : NaN;
  const nb = /^\d+$/.test(b) ? Number(b) : NaN;
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

// ── The lease ───────────────────────────────────────────────────────────────

export const newLeaseOwner = (trigger: string): string => `${trigger.slice(0, 10)}-${randomBytes(12).toString("hex")}`;

/**
 * Take (or extend) the link's lease for `ms`: a conditional update where the
 * lease is free, run out or already ours, then a re-read that must show
 * `owner`. Two runners racing the update: the re-read settles it.
 */
export async function takeLease(linkId: string, owner: string, ms: number, now: Date = new Date()): Promise<boolean> {
  const at = now.toISOString();
  await req(
    updateItems(
      "quickbooks_links",
      {
        filter: { _and: [{ id: { _eq: linkId } }, { _or: [{ lease_until: { _null: true } }, { lease_until: { _lt: at } }, { lease_owner: { _eq: owner } }] }] },
        limit: -1,
      },
      { lease_until: new Date(now.getTime() + ms).toISOString(), lease_owner: owner },
      { fields: ["id"] }
    )
  );
  const rows = ((await req(readItems("quickbooks_links", { filter: { id: { _eq: linkId } }, fields: ["id", "lease_owner"], limit: 1 }))) ?? []) as Row[];
  return rows[0]?.lease_owner === owner;
}

/** Write `data` on the link only while `owner` holds it; false when the lease was lost. */
async function writeHeld(linkId: string, owner: string, data: Record<string, unknown>): Promise<boolean> {
  const rows = (await req(
    updateItems("quickbooks_links", { filter: { _and: [{ id: { _eq: linkId } }, { lease_owner: { _eq: owner } }] }, limit: -1 }, data, { fields: ["id"] })
  )) as Row[] | null;
  return Array.isArray(rows) ? rows.length > 0 : true;
}

// ── The context of a pass ───────────────────────────────────────────────────

interface CustomerMapRow {
  id: string;
  qbo_customer_id: string;
  display_name?: string | null;
  address?: string | null;
  unit?: unknown;
  member?: unknown;
  status?: string | null;
  needs_backfill?: boolean | null;
}

interface FundMapRow {
  id: string;
  qbo_kind: "class" | "item";
  qbo_id: string;
  qbo_name?: string | null;
  fund?: unknown;
  request_type?: string | null;
}

interface PassCtx {
  orgId: string;
  realm: string;
  link: SyncLinkRow;
  connection: SealedConnectionRow | null;
  operatingFundId: string;
  order: ReturnType<typeof asApplyOrder>;
  fundNames: Record<string, string>;
  customers: Map<string, CustomerMapRow>;
  fundMap: Map<string, FundMapRow>;
}

const CUSTOMER_MAP_FIELDS = ["id", "qbo_customer_id", "display_name", "address", "unit", "member", "status", "needs_backfill"];
const FUND_MAP_FIELDS = ["id", "qbo_kind", "qbo_id", "qbo_name", "fund", "request_type"];

async function readContext(linkId: string): Promise<PassCtx | null> {
  const first = await readItemsBatch({
    link: { collection: "quickbooks_links", filter: { id: { _eq: linkId } }, fields: syncLinkFields(), limit: 1 },
    customers: { collection: "quickbooks_customer_map", filter: { link: { _eq: linkId } }, fields: CUSTOMER_MAP_FIELDS, limit: -1 },
    funds: { collection: "quickbooks_fund_map", filter: { link: { _eq: linkId } }, fields: FUND_MAP_FIELDS, limit: -1 },
  } as Record<string, ReadSpec>);
  const link = first.link?.[0] as SyncLinkRow | undefined;
  if (!link) return null;
  const orgId = idOf(link.organization)!;
  const connectionId = idOf(link.connection);
  const second = await readItemsBatch({
    connection: { collection: "hoa_connections", filter: { id: { _eq: connectionId ?? "" } }, fields: [...CONNECTION_SECRET_FIELDS], limit: 1 },
    fundRows: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: [...FUND_FIELDS], limit: -1 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "allocation_order"], limit: 1 },
  } as Record<string, ReadSpec>);
  const connection = (second.connection?.[0] ?? null) as SealedConnectionRow | null;
  // Operating is seeded only for a link that can sync.
  const funds = connection ? await ensureFunds(orgId, second.fundRows ?? []) : (second.fundRows ?? []);
  const operatingFundId = operatingFundOf(funds as any[]) ?? "";
  if (connection && !operatingFundId) throw new Error(`no operating fund for ${orgId}`);
  return {
    orgId,
    realm: link.realm_id,
    link,
    connection,
    operatingFundId,
    order: asApplyOrder(second.org?.[0]?.allocation_order),
    fundNames: Object.fromEntries((funds as Row[]).map((f) => [String(f.id), String(f.name ?? "")])),
    customers: new Map(((first.customers ?? []) as CustomerMapRow[]).map((c) => [String(c.qbo_customer_id), c])),
    fundMap: new Map(((first.funds ?? []) as FundMapRow[]).map((f) => [`${f.qbo_kind}:${f.qbo_id}`, f])),
  };
}

/**
 * The mirror's view of the maps. A class counts as mapped once it has a fund;
 * an item once it has a fund or a charge type. A row the backfill made and
 * nobody mapped yet is unmapped (its lines go to Operating and are counted).
 */
function mirrorCtxOf(ctx: PassCtx) {
  const customers: Record<string, CustomerLink> = {};
  for (const [id, c] of ctx.customers) customers[id] = { memberId: idOf(c.member), unitId: idOf(c.unit), status: c.status ?? "unmatched" };
  const funds: FundMapping = { classes: {}, items: {} };
  for (const f of ctx.fundMap.values()) {
    const fundId = idOf(f.fund);
    if (f.qbo_kind === "class" && fundId) funds.classes![f.qbo_id] = { fundId };
    if (f.qbo_kind === "item" && (fundId || f.request_type)) funds.items![f.qbo_id] = { fundId, requestType: (f.request_type as RequestType | null) ?? null };
  }
  return {
    realm: ctx.realm,
    operatingFundId: ctx.operatingFundId,
    cutoverDate: ctx.link.cutover_date ?? null,
    customers,
    funds,
    fundNames: ctx.fundNames,
    order: ctx.order,
  };
}

// ── The stored mirror ───────────────────────────────────────────────────────

const BASE_CHARGE_FIELDS = [
  "id", "status", "amount", "amount_paid", "amount_remaining", "due_date", "date_created", "request_type", "fund", "paid_at",
  "member", "unit", "title", "description", "qbo_id", "metadata",
];
const BASE_TX_FIELDS = ["id", "stripe_payment_intent_id", "qbo_id", "status", "amount", "member", "metadata"];
/** With QUICKBOOKS_PUSH=1 the copy reads who made a row (spec-quickbooks-push.md §4.2); off, nothing new is named. */
const chargeFields = () => (quickbooksPushOn() ? [...BASE_CHARGE_FIELDS, "source", "origin"] : BASE_CHARGE_FIELDS);
const txFields = () => (quickbooksPushOn() ? [...BASE_TX_FIELDS, "origin"] : BASE_TX_FIELDS);
const ALLOC_FIELDS = ["id", "transaction", "payment_request", "fund", "member", "kind", "amount", "refund_ref", "date"];

interface Loaded {
  state: MirrorState;
  /** Charge key → stored row. */
  charges: Map<string, Row>;
  chargeKeyById: Map<string, string>;
  /** Transaction key → stored row (pending rows too). */
  txs: Map<string, Row>;
  txKeyById: Map<string, string>;
  /** Every allocation on the loaded charges and transactions. */
  allocs: Row[];
}

const UNIT_REF = /^(qbo:.+):v(\d+)$/;
const metaOf = (row: Row): Record<string, any> => {
  const m = row.metadata;
  const obj = typeof m === "string" ? (() => { try { return JSON.parse(m); } catch { return null; } })() : m;
  return obj && typeof obj === "object" && obj.qbo && typeof obj.qbo === "object" ? obj.qbo : {};
};
const txEntityOf = (key: string): "Payment" | "CreditMemo" | null => {
  const e = key.split(":")[2];
  return e === "Payment" || e === "CreditMemo" ? e : null;
};
const intentOf = (realm: string, key: string): string => {
  const [, , entity, id] = key.split(":");
  return `qbo_${realm}_${entity}_${id}`;
};

function chargeOf(ctx: PassCtx, row: Row): MirrorChargeRow {
  const m = metaOf(row);
  const fundId = idOf(row.fund) ?? ctx.operatingFundId;
  const qboId = String(row.qbo_id);
  return {
    key: m.key ?? mirrorKey(ctx.realm, "Invoice", qboId, fundId),
    invoiceKey: mirrorKey(ctx.realm, "Invoice", qboId),
    realm: ctx.realm,
    invoiceId: qboId,
    fundId,
    memberId: idOf(row.member)!,
    unitId: idOf(row.unit),
    requestType: (row.request_type ?? "other") as RequestType,
    title: String(row.title ?? ""),
    description: row.description ?? null,
    amountCents: cents(row.amount),
    dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
    txnDate: m.txnDate ?? null,
    // With the push flag on, read from the row: a charge of ours keyed by the invoice we wrote is never changed by the copy.
    ...(quickbooksPushOn()
      ? { source: row.source ?? "quickbooks", origin: row.origin ?? (row.source == null || row.source === "quickbooks" ? "quickbooks" : "app") }
      : { source: "quickbooks" as const }),
    sourceId: qboId,
    updatedAt: m.updatedAt ?? null,
    syncToken: m.syncToken ?? null,
    unmappedLines: Number(m.unmappedLines ?? 0),
    canceled: row.status === "canceled",
    canceledBy: row.status === "canceled" ? (m.canceledBy ?? "voided") : null,
  };
}

/**
 * What is stored for these QuickBooks objects, and everything their bookings
 * reach: the charges of every invoice a loaded payment pays, every transaction
 * holding allocations on a loaded charge, the payments applying a loaded
 * credit memo. Each round is one batched read.
 */
async function loadState(ctx: PassCtx, invoiceIds: Iterable<string>, txKeys: Iterable<string>, withApp = false): Promise<Loaded> {
  const { orgId, realm } = ctx;
  const wantInv = new Set(invoiceIds);
  const wantTx = new Set(txKeys);
  const wantChargeIds = new Set<string>();
  const wantTxIds = new Set<string>();
  const doneInv = new Set<string>();
  const doneTx = new Set<string>();
  const triedChargeIds = new Set<string>();
  const triedTxIds = new Set<string>();
  const charges = new Map<string, Row>();
  const chargeKeyById = new Map<string, string>();
  const txs = new Map<string, Row>();
  const txKeyById = new Map<string, string>();
  const allocById = new Map<string, Row>();
  const allocsFor = { charges: new Set<string>(), txs: new Set<string>() };

  const addCharge = (row: Row) => {
    const id = String(row.id);
    if (chargeKeyById.has(id)) return;
    const c = chargeOf(ctx, row);
    charges.set(c.key, row);
    chargeKeyById.set(id, c.key);
    doneInv.add(String(row.qbo_id));
  };
  const addTx = (row: Row) => {
    const id = String(row.id);
    if (txKeyById.has(id)) return;
    const intent = String(row.stripe_payment_intent_id ?? "");
    const m = /^qbo_[^_]+_(Payment|CreditMemo)_(.+)$/.exec(intent);
    if (!m) return;
    const key = mirrorKey(realm, m[1] as "Payment" | "CreditMemo", m[2]!);
    txs.set(key, row);
    txKeyById.set(id, key);
    doneTx.add(key);
    const draft = metaOf(row).draft as TxDraft | undefined;
    for (const a of draft?.invoiceApps ?? []) wantInv.add(a.invoiceId);
    for (const a of draft?.creditMemoApps ?? []) wantTx.add(mirrorKey(realm, "CreditMemo", a.creditMemoId));
  };

  for (let round = 0; ; round++) {
    if (round >= STATE_MAX_ROUNDS) throw new Error("QuickBooks mirror state did not settle");
    const specs: Record<string, ReadSpec> = {};
    const inv = [...wantInv].filter((id) => !doneInv.has(id));
    const tx = [...wantTx].filter((k) => !doneTx.has(k));
    const cIds = [...wantChargeIds].filter((id) => !chargeKeyById.has(id) && !triedChargeIds.has(id));
    const tIds = [...wantTxIds].filter((id) => !txKeyById.has(id) && !triedTxIds.has(id));
    const allocC = [...chargeKeyById.keys()].filter((id) => !allocsFor.charges.has(id));
    const allocT = [...txKeyById.keys()].filter((id) => !allocsFor.txs.has(id));
    chunks(inv, ID_CHUNK).forEach((part, i) => {
      specs[`inv${i}`] = { collection: "payment_requests", filter: { _and: [{ organization: { _eq: orgId } }, { qbo_realm: { _eq: realm } }, { qbo_id: { _in: part } }] }, fields: chargeFields(), limit: -1 };
    });
    chunks(cIds, ID_CHUNK).forEach((part, i) => {
      specs[`cid${i}`] = { collection: "payment_requests", filter: { _and: [{ organization: { _eq: orgId } }, { id: { _in: part } }] }, fields: chargeFields(), limit: -1 };
    });
    chunks(tx.map((k) => intentOf(realm, k)), ID_CHUNK).forEach((part, i) => {
      specs[`tx${i}`] = { collection: "payment_transactions", filter: { _and: [{ organization: { _eq: orgId } }, { stripe_payment_intent_id: { _in: part } }] }, fields: txFields(), limit: -1 };
    });
    chunks(tIds, ID_CHUNK).forEach((part, i) => {
      specs[`tid${i}`] = { collection: "payment_transactions", filter: { _and: [{ organization: { _eq: orgId } }, { id: { _in: part } }] }, fields: txFields(), limit: -1 };
    });
    chunks(allocC, ID_CHUNK).forEach((part, i) => {
      specs[`ac${i}`] = { collection: "payment_allocations", filter: { _and: [{ organization: { _eq: orgId } }, { payment_request: { _in: part } }] }, fields: ALLOC_FIELDS, limit: -1 };
    });
    chunks(allocT, ID_CHUNK).forEach((part, i) => {
      specs[`at${i}`] = { collection: "payment_allocations", filter: { _and: [{ organization: { _eq: orgId } }, { transaction: { _in: part } }] }, fields: ALLOC_FIELDS, limit: -1 };
    });
    if (!Object.keys(specs).length) break;
    const read = await readItemsBatch(specs);
    // Whatever was asked for and is not stored is done too.
    for (const id of inv) doneInv.add(id);
    for (const k of tx) doneTx.add(k);
    for (const id of cIds) triedChargeIds.add(id);
    for (const id of tIds) triedTxIds.add(id);
    for (const id of allocC) allocsFor.charges.add(id);
    for (const id of allocT) allocsFor.txs.add(id);
    for (const [k, rows] of Object.entries(read)) {
      for (const row of (rows ?? []) as Row[]) {
        if (k.startsWith("inv") || k.startsWith("cid")) addCharge(row);
        else if (k.startsWith("tx") || k.startsWith("tid")) addTx(row);
        else allocById.set(String(row.id), row);
      }
    }
    for (const a of allocById.values()) {
      const t = idOf(a.transaction);
      const c = idOf(a.payment_request);
      if (t && !txKeyById.has(t)) wantTxIds.add(t);
      if (c && !chargeKeyById.has(c)) wantChargeIds.add(c);
      const ref = UNIT_REF.exec(String(a.refund_ref ?? ""));
      const via = ref ? /:via:(.+)$/.exec(ref[1]!) : null;
      if (via) wantTx.add(mirrorKey(realm, "Payment", via[1]!));
    }
  }

  // The state, as planUpserts reads it.
  const stateCharges = [...charges.values()].map((r) => chargeOf(ctx, r));
  const transactions: MirrorTxRow[] = [];
  for (const row of txs.values()) {
    const m = metaOf(row);
    if (m.draft && m.state) transactions.push({ draft: m.draft as TxDraft, state: m.state });
  }
  const allocs = [...allocById.values()];
  const state: MirrorState = { charges: stateCharges, transactions, units: unitsOf(ctx, allocs, txKeyById, chargeKeyById, txs) };
  // While HOA Connect writes (spec-quickbooks-push.md §4.2): what our own payments hold on copied charges counts.
  if (withApp) {
    const app = new Map<string, number>();
    for (const a of allocs) {
      const chargeKey = chargeKeyById.get(idOf(a.payment_request) ?? "");
      if (!chargeKey || txKeyById.has(idOf(a.transaction) ?? "") || UNIT_REF.test(String(a.refund_ref ?? ""))) continue;
      app.set(chargeKey, (app.get(chargeKey) ?? 0) + cents(a.amount));
    }
    state.appAllocations = [...app].filter(([, c]) => c !== 0).map(([chargeKey, c]) => ({ chargeKey, cents: c }));
  }
  return { state, charges, chargeKeyById, txs, txKeyById, allocs };
}

/** Booking units from the rows: the lines each unit holds now (bookings less reversals), its last number and date. */
export function unitsOf(
  ctx: Pick<PassCtx, "realm">,
  allocs: readonly Row[],
  txKeyById: ReadonlyMap<string, string>,
  chargeKeyById: ReadonlyMap<string, string>,
  txs: ReadonlyMap<string, Row>
): MirrorUnitRow[] {
  const units = new Map<string, MirrorUnitRow & { net: Map<string, MirrorLine>; booked: Map<number, string | null> }>();
  for (const a of allocs) {
    const ref = UNIT_REF.exec(String(a.refund_ref ?? ""));
    const txKey = txKeyById.get(idOf(a.transaction) ?? "");
    if (!ref || !txKey) continue;
    const unitKey = ref[1]!;
    const seq = Number(ref[2]);
    const via = /:via:(.+)$/.exec(unitKey);
    const draft = metaOf(txs.get(txKey) ?? {}).draft as TxDraft | undefined;
    let u = units.get(unitKey);
    if (!u) {
      u = {
        key: unitKey,
        transactionKey: txKey,
        ownerKey: via ? mirrorKey(ctx.realm, "Payment", via[1]!) : txKey,
        seq: 0,
        date: null,
        memberId: draft?.memberId ?? idOf(a.member),
        lines: [],
        net: new Map(),
        booked: new Map(),
      };
      units.set(unitKey, u);
    }
    const chargeKey = idOf(a.payment_request) ? (chargeKeyById.get(idOf(a.payment_request)!) ?? `missing:${idOf(a.payment_request)}`) : null;
    const amount = cents(a.amount);
    // A reversal is the booking's own kind, negated: refund rows undo payment and credit rows.
    const kind: MirrorLine["kind"] = via ? "credit_applied" : a.kind === "refund" ? (chargeKey ? "payment" : "credit") : a.kind;
    const booking = via ? (chargeKey ? amount > 0 : amount < 0) : a.kind !== "refund";
    u.seq = Math.max(u.seq, seq);
    if (booking && a.date) u.booked.set(seq, String(a.date).slice(0, 10));
    const fundId = String(idOf(a.fund));
    const k = `${kind}|${chargeKey ?? ""}|${fundId}`;
    const cur = u.net.get(k);
    if (cur) cur.cents += amount;
    else u.net.set(k, { kind, chargeKey, fundId, cents: amount });
  }
  return [...units.values()].map(({ net, booked, ...u }) => ({ ...u, date: booked.get(u.seq) ?? null, lines: [...net.values()].filter((l) => l.cents !== 0) }));
}

// ── Writing a plan ──────────────────────────────────────────────────────────

const METHOD_WORDS: Record<string, string> = {
  check: "Check", zelle: "Zelle", ach: "ACH", cash: "Cash", money_order: "Money order", wire: "Wire", other: "Payment", credit_memo: "Credit memo",
};

function txRowOf(ctx: PassCtx, d: TxDraft, state: MirrorTxRow["state"]): Row {
  const live = state === "live";
  const words = `${METHOD_WORDS[d.method] ?? "Payment"}${d.reference ? ` ${d.reference}` : ""}${d.date ? `, ${d.entity === "Payment" ? "received" : "dated"} ${d.date}` : ""}`;
  return {
    member: d.memberId,
    amount: fromCents(d.amountCents),
    net_amount: fromCents(live ? d.amountCents : 0),
    status: live ? "succeeded" : "canceled",
    description: (d.description ?? `QuickBooks ${d.entity === "Payment" ? "payment" : "credit memo"} ${d.reference ?? d.qboId}`).slice(0, 255),
    metadata: { qbo: { key: d.key, draft: d, state } },
    ...(receivablesFieldsOn() ? { method: d.method, reference: d.reference, received_on: d.date } : { notes: `From QuickBooks: ${words}.` }),
  };
}

function chargeFieldsOf(c: MirrorPlan["creates"]["charges"][number]): Row {
  return {
    member: c.memberId,
    unit: c.unitId,
    request_type: c.requestType,
    title: c.title.slice(0, 255),
    description: c.description,
    amount: fromCents(c.amountCents),
    due_date: c.dueDate,
    fund: c.fundId,
    metadata: { qbo: { key: c.key, updatedAt: c.updatedAt, syncToken: c.syncToken, txnDate: c.txnDate, unmappedLines: c.unmappedLines, canceledBy: null } },
  };
}

/** Write a plan. See the file's header for the order. */
async function applyPlan(ctx: PassCtx, plan: MirrorPlan, loaded: Loaded, nowIso: string): Promise<void> {
  const { orgId, realm } = ctx;
  const today = nowIso.slice(0, 10);
  const dedupe = fundsDedupeKeysOn();
  const chargeIdByKey = new Map([...loaded.charges].map(([k, r]) => [k, String(r.id)]));
  const txIdByKey = new Map([...loaded.txs].map(([k, r]) => [k, String(r.id)]));
  const chargeRows = new Map<string, Row>([...loaded.charges].map(([k, r]) => [k, r]));

  // 1. Charges created (whole: a crash after this re-reads them).
  const newCharges = plan.creates.charges.filter((c) => !chargeIdByKey.has(c.key));
  if (newCharges.length) {
    const made = ((await req(
      createItems(
        "payment_requests",
        newCharges.map((c) => ({
          ...chargeFieldsOf(c),
          organization: orgId,
          status: requestStatusAfter({ amount: fromCents(c.amountCents), due_date: c.dueDate }, 0, nowIso),
          amount_paid: 0,
          amount_remaining: fromCents(c.amountCents),
          source: "quickbooks",
          source_id: null,
          qbo_realm: realm,
          qbo_id: c.invoiceId,
          ...(dedupe ? { dedupe_key: c.key } : {}),
        })),
        { fields: chargeFields() }
      )
    )) ?? []) as Row[];
    for (const r of made) {
      const key = String(metaOf(r).key ?? "");
      chargeIdByKey.set(key, String(r.id));
      chargeRows.set(key, r);
    }
  }

  // 2. Transactions created as pending: committed only after their rows.
  const newTx = plan.creates.transactions.filter((d) => !txIdByKey.has(d.key));
  if (newTx.length) {
    const made = ((await req(
      createItems(
        "payment_transactions",
        newTx.map((d) => ({
          ...txRowOf(ctx, d, "live"),
          status: "pending",
          net_amount: 0,
          metadata: { qbo: { key: d.key, pending: true } },
          organization: orgId,
          currency: "usd",
          stripe_payment_intent_id: d.intentId,
          qbo_realm: realm,
          qbo_id: d.qboId,
        })),
        { fields: ["id", "stripe_payment_intent_id"] }
      )
    )) ?? []) as Row[];
    const byIntent = new Map(newTx.map((d) => [d.intentId, d.key]));
    for (const r of made) txIdByKey.set(byIntent.get(String(r.stripe_payment_intent_id))!, String(r.id));
  }

  // 3. Allocation rows: every reversal and booking in one write.
  const rows: Row[] = [];
  const added = new Map<string, number>();
  for (const r of plan.reallocations) {
    const transactionId = txIdByKey.get(r.transactionKey);
    if (!transactionId) throw new Error(`mirror: no transaction for ${r.transactionKey}`);
    for (const part of [r.reverse ? { ...r.reverse, ref: r.reverse.refundRef } : null, r.book ? { ...r.book, ref: qboBookingRef(r.unitKey, r.book.seq) } : null]) {
      if (!part) continue;
      const lines = part.lines.map((l) => {
        const chargeId = l.chargeKey ? chargeIdByKey.get(l.chargeKey) : null;
        if (l.chargeKey && !chargeId) throw new Error(`mirror: no charge for ${l.chargeKey}`);
        added.set(transactionId, (added.get(transactionId) ?? 0) + l.cents);
        return { kind: l.kind, chargeId: chargeId ?? null, fundId: l.fundId, amountCents: l.cents, dedupeKey: l.dedupeKey };
      });
      rows.push(...mirrorAllocationRows(lines, { orgId, transactionId, memberId: r.memberId, date: part.date ?? today, unitRef: part.ref }, dedupe));
    }
  }

  // Every transaction's allocations must sum to its net, before anything is written.
  const net = new Map<string, number>();
  for (const t of loaded.state.transactions) net.set(t.draft.key, t.state === "live" ? t.draft.amountCents : 0);
  for (const d of [...plan.creates.transactions, ...plan.updates.transactions]) net.set(d.key, d.amountCents);
  for (const v of plan.voids.transactions) net.set(v.key, 0);
  const touched = new Set([
    ...plan.creates.transactions.map((d) => d.key),
    ...plan.updates.transactions.map((d) => d.key),
    ...plan.voids.transactions.map((v) => v.key),
    ...plan.reallocations.map((r) => r.transactionKey),
  ]);
  const held = new Map<string, number>();
  for (const a of loaded.allocs) {
    const t = idOf(a.transaction);
    if (t) held.set(t, (held.get(t) ?? 0) + cents(a.amount));
  }
  for (const key of touched) {
    const id = txIdByKey.get(key);
    if (!id) continue;
    const sum = (held.get(id) ?? 0) + (added.get(id) ?? 0);
    if (sum !== (net.get(key) ?? 0)) throw new Error(`mirror: ${key} would hold ${sum} cents, not ${net.get(key) ?? 0}`);
  }
  if (rows.length) await req(createItems("payment_allocations", rows, { fields: ["id"] }));

  // 4. Transactions committed.
  const txPatch: Row[] = [];
  for (const d of [...plan.creates.transactions, ...plan.updates.transactions]) txPatch.push({ id: txIdByKey.get(d.key)!, ...txRowOf(ctx, d, "live") });
  for (const v of plan.voids.transactions) {
    const id = txIdByKey.get(v.key);
    const prev = metaOf(loaded.txs.get(v.key) ?? {}).draft as TxDraft | undefined;
    const draft = v.draft ?? prev;
    if (id && draft) txPatch.push({ id, ...txRowOf(ctx, draft, v.state) });
  }
  if (txPatch.length) await req(updateItemsBatch("payment_transactions", txPatch));

  // 5. Charges updated, cancelled and settled from every allocation on them.
  const patch = new Map<string, Row>();
  const put = (id: string, data: Row) => patch.set(id, { ...(patch.get(id) ?? {}), ...data });
  const state = new Map<string, Row>();
  for (const [key, r] of chargeRows) state.set(key, { ...r });
  for (const c of plan.updates.charges) {
    const id = chargeIdByKey.get(c.key);
    if (!id) continue;
    const data = { ...chargeFieldsOf(c), withdrawn_at: null, withdrawn_reason: null, status: "active" };
    put(id, data);
    state.set(c.key, { ...state.get(c.key), ...data });
  }
  for (const v of plan.voids.charges) {
    const id = chargeIdByKey.get(v.key);
    const row = state.get(v.key);
    if (!id || !row) continue;
    const m = metaOf(row);
    const data = { status: "canceled", withdrawn_at: nowIso, withdrawn_reason: v.reason, metadata: { qbo: { ...m, key: v.key, updatedAt: v.updatedAt ?? m.updatedAt ?? null, canceledBy: v.cause } } };
    put(id, data);
    state.set(v.key, { ...row, ...data });
  }
  const onCharge = new Map<string, number>();
  for (const a of [...loaded.allocs, ...rows]) {
    const c = idOf(a.payment_request);
    if (c) onCharge.set(c, (onCharge.get(c) ?? 0) + cents(a.amount));
  }
  for (const [key, row] of state) {
    const id = chargeIdByKey.get(key);
    if (!id) continue;
    const settled = chargeSettlement({ ...row, id } as any, onCharge.get(id) ?? 0, nowIso);
    if (settled) put(id, settled);
  }
  if (patch.size) await req(updateItemsBatch("payment_requests", [...patch].map(([id, data]) => ({ id, ...data }))));
}

// ── Pages ───────────────────────────────────────────────────────────────────

interface Pass {
  ctx: PassCtx;
  counts: SyncCounts;
  copied: { invoices: number; payments: number };
  nowIso: string;
  /** HOA Connect writes for this link (push.ts `pushWriting`): the copy sorts what it reads. */
  writing?: boolean;
  /** Read once, at the first object the copy sorts. */
  sorting?: Sorting | null;
}

// ── Sorting what the copy reads, while HOA Connect writes (spec-quickbooks-push.md §3.6) ──

interface Sorting {
  cls: ClassifyCtx & { voidedByUs: Set<string> };
  outbox: Row[];
  holds: Row[];
  knownHolds: Set<string>;
}

/** The push's view of the link, from the pass's context. */
function pushCtxOf(ctx: PassCtx, status?: string | null): PushCtx {
  const l = ctx.link;
  return {
    orgId: ctx.orgId,
    link: {
      id: l.id, realm_id: l.realm_id, environment: l.environment, mode: l.mode, status: status ?? l.status,
      offline_recorder: l.offline_recorder, push_from: l.push_from, push_state: l.push_state, tracking: l.tracking,
    },
    operatingFundId: ctx.operatingFundId,
    fundNames: ctx.fundNames,
  };
}

async function sortingOf(p: Pass): Promise<Sorting> {
  if (p.sorting) return p.sorting;
  const read = await readPushState(pushCtxOf(p.ctx));
  p.sorting = { cls: classifyCtxOf(read), outbox: read.outbox, holds: read.holds, knownHolds: new Set(read.holds.map((h) => String(h.hold_key))) };
  return p.sorting;
}

const ADOPT_KINDS: Record<IncomingEntity, string> = { Payment: "payment", Invoice: "invoice", CreditMemo: "credit" };

/**
 * A record of ours the copy met by its marker or id: an outbox row whose
 * answer was lost (`unknown`, or `sending` past its lease) takes the id.
 */
async function adoptWritten(p: Pass, s: Sorting, entity: IncomingEntity, sourceId: string, raw: { Id: string; SyncToken?: unknown }): Promise<void> {
  const row = [...s.outbox]
    .reverse()
    .find((r) => String(r.source_id) === sourceId && r.kind === ADOPT_KINDS[entity] && (r.status === "unknown" || r.status === "sending") && !String(r.dedupe_key).startsWith("wait:"));
  if (!row) return;
  const at = p.nowIso;
  await req(
    updateItemsBatch("quickbooks_outbox", [
      { id: row.id, status: "sent", reason: null, lease_until: null, next_try: null, sent_at: at, qbo_entity: entity, qbo_id: String(raw.Id), sync_token: String(raw.SyncToken ?? "0") },
    ])
  );
  Object.assign(row, { status: "sent", qbo_entity: entity, qbo_id: String(raw.Id), sync_token: String(raw.SyncToken ?? "0") });
  const stamp = { qbo_realm: p.ctx.realm, qbo_id: String(raw.Id), origin: "app" };
  if (entity === "Payment") await req(updateItemsBatch("payment_transactions", [{ id: sourceId, ...stamp }]));
  if (entity === "Invoice") await req(updateItemsBatch("payment_requests", [{ id: sourceId, ...stamp }]));
}

/** Stamp a lost row as sent, with what the copy read. */
async function adoptRow(p: Pass, row: Row, raw: { Id: string; SyncToken?: unknown }): Promise<void> {
  const data = { status: "sent", reason: null, lease_until: null, next_try: null, sent_at: p.nowIso, qbo_entity: "Invoice", qbo_id: String(raw.Id), sync_token: raw.SyncToken == null ? null : String(raw.SyncToken) };
  await req(updateItemsBatch("quickbooks_outbox", [{ id: row.id, ...data }]));
  Object.assign(row, data);
}

const lost = (r: Row) => r.status === "unknown" || r.status === "sending";

/** A void of ours whose answer was lost, for this invoice: adopted, so it is not read as deleted in QuickBooks. */
async function adoptVoid(p: Pass, s: Sorting, id: string, raw?: { SyncToken?: unknown }): Promise<boolean> {
  const invoices = new Set(s.outbox.filter((r) => r.kind === "invoice" && String(r.qbo_id) === id).map((r) => String(r.dedupe_key)));
  const row = s.outbox.find((r) => r.kind === "invoice_void" && lost(r) && invoices.has(`inv:${String(r.dedupe_key).slice(5)}`));
  if (!row) return false;
  await adoptRow(p, row, { Id: id, SyncToken: raw?.SyncToken });
  s.cls.voidedByUs.add(id);
  return true;
}

/** An update of ours whose answer was lost, when the invoice now says what it said: adopted, not "changed in QuickBooks". */
async function adoptUpdate(p: Pass, s: Sorting, inc: Incoming, sourceId: string, raw: { Id: string; SyncToken?: unknown }): Promise<boolean> {
  if (s.holds.some((h) => h.status === "open" && h.qbo_entity === "Invoice" && String(h.qbo_id) === inc.id)) return false;
  const row = [...s.outbox]
    .reverse()
    .find((r) => r.kind === "invoice_update" && String(r.source_id) === sourceId && lost(r) && Math.round(Number(r.amount) * 100) === inc.cents && (!r.day || !inc.day || String(r.day).slice(0, 10) === inc.day));
  if (!row) return false;
  await adoptRow(p, row, raw);
  const invoice = s.outbox.find((r) => r.kind === "invoice" && String(r.qbo_id) === inc.id);
  if (invoice && raw.SyncToken != null) {
    await req(updateItemsBatch("quickbooks_outbox", [{ id: invoice.id, sync_token: String(raw.SyncToken) }]));
    invoice.sync_token = String(raw.SyncToken);
  }
  for (const w of s.cls.written) if (w.qboEntity === "Invoice" && w.qboId === inc.id) Object.assign(w, { cents: inc.cents, day: inc.day ?? w.day });
  return true;
}

type MirrorInput = { invoices?: QboInvoice[]; creditMemos?: QboCreditMemo[]; payments?: QboPayment[] };

/**
 * holds.ts on every object read: ours are skipped (and adopted when their
 * answer was lost), held ones become `quickbooks_holds` rows and are not
 * copied, ignored ones are dropped; the rest is copied as before.
 */
async function sortIncoming(p: Pass, batch: MirrorInput, deleted: readonly string[]): Promise<{ batch: MirrorInput; deleted: string[] }> {
  type Obj = { inc: Incoming; raw?: any; list?: keyof MirrorInput; key?: string };
  const objs: Obj[] = [];
  for (const o of batch.invoices ?? []) objs.push({ inc: incomingOf("Invoice", o), raw: o, list: "invoices" });
  for (const o of batch.creditMemos ?? []) objs.push({ inc: incomingOf("CreditMemo", o), raw: o, list: "creditMemos" });
  for (const o of batch.payments ?? []) objs.push({ inc: incomingOf("Payment", o), raw: o, list: "payments" });
  const keepDeleted: string[] = [];
  for (const k of deleted) {
    const [, , entity, id] = k.split(":");
    if (entity === "Invoice" || entity === "CreditMemo" || entity === "Payment") {
      objs.push({ inc: { entity, id: id!, customerId: null, cents: 0, day: null, note: null, voided: false, deleted: true, intuitPayment: false }, key: k });
    } else keepDeleted.push(k);
  }
  if (!objs.length) return { batch, deleted: [...deleted] };
  const s = await sortingOf(p);
  // An invoice we voided ourselves is ours, not "deleted in QuickBooks", the answer lost or not.
  for (const o of objs) if (o.inc.entity === "Invoice" && (o.inc.deleted || o.inc.voided) && !s.cls.voidedByUs.has(o.inc.id)) await adoptVoid(p, s, o.inc.id, o.raw);
  const mine = objs.filter((o) => o.inc.entity === "Invoice" && s.cls.voidedByUs.has(o.inc.id));
  const rest = objs.filter((o) => !mine.includes(o));
  const verdicts = classifyAll(rest.map((o) => o.inc), s.cls);
  const out: MirrorInput = { invoices: [], creditMemos: [], payments: [] };
  const drafts: HoldDraft[] = [];
  for (let i = 0; i < rest.length; i++) {
    const o = rest[i]!;
    const c = verdicts[i]!;
    if (c.verdict === "copy") {
      if (o.list) (out[o.list] as any[]).push(o.raw);
      else keepDeleted.push(o.key!);
      continue;
    }
    if (c.verdict === "ours") {
      if (c.sourceId && o.raw) await adoptWritten(p, s, o.inc.entity, c.sourceId, o.raw);
      if (c.close) {
        const h = s.holds.find((x) => String(x.hold_key) === c.holdKey && x.status === "open");
        if (h) {
          await req(updateItemsBatch("quickbooks_holds", [{ id: h.id, status: "settled", settled_at: p.nowIso }]));
          h.status = "settled";
        }
      }
      continue;
    }
    if (c.verdict === "ignored") continue;
    if (c.verdict === "changed_in_quickbooks" && o.inc.entity === "Invoice" && c.sourceId && o.raw && (await adoptUpdate(p, s, o.inc, c.sourceId, o.raw))) continue;
    const onPayment = o.inc.entity === "Payment" && (c.verdict === "changed_in_quickbooks" || c.verdict === "deleted_in_quickbooks");
    const onInvoice = o.inc.entity === "Invoice" && (c.verdict === "changed_in_quickbooks" || c.verdict === "deleted_in_quickbooks");
    drafts.push({
      hold_key: c.holdKey,
      reason: c.verdict,
      qbo_entity: o.inc.entity,
      qbo_id: o.inc.id,
      qbo_customer_id: o.inc.customerId,
      label: `${o.inc.entity === "Payment" ? "Payment" : o.inc.entity === "Invoice" ? "Invoice" : "Credit memo"} ${o.raw?.DocNumber ?? o.raw?.PaymentRefNum ?? o.inc.id}`,
      amount: o.inc.deleted ? null : fromCents(o.inc.cents),
      day: o.inc.day,
      transaction: c.verdict === "possible_duplicate" ? (c.transactionId ?? null) : onPayment ? (c.sourceId ?? null) : null,
      charge: onInvoice ? (c.sourceId ?? null) : null,
    });
  }
  if (drafts.length) {
    await storeHolds(p.ctx.orgId, p.ctx.link.id, drafts, s.knownHolds);
    for (const d of drafts) {
      if (!s.cls.holds.some((h) => h.qboId === d.qbo_id && h.qboEntity === d.qbo_entity)) {
        s.cls.holds.push({ reason: d.reason, status: "open", qboEntity: d.qbo_entity, qboId: d.qbo_id, transactionId: d.transaction ?? null, chargeId: d.charge ?? null });
      }
    }
  }
  return { batch: out, deleted: keepDeleted };
}

/** A copied invoice cut below what our payments put on it: the extra stays on our payment, a hold says so (§4.2). */
async function holdOverpaid(p: Pass, plan: MirrorPlan, loaded: Loaded): Promise<void> {
  const s = await sortingOf(p);
  const drafts: HoldDraft[] = [];
  for (const o of plan.appOverpaid) {
    const row = loaded.charges.get(o.chargeKey);
    if (!row?.qbo_id) continue;
    drafts.push({
      hold_key: `${p.ctx.realm}:Invoice:${row.qbo_id}`,
      reason: "changed_in_quickbooks",
      qbo_entity: "Invoice",
      qbo_id: String(row.qbo_id),
      label: String(row.title ?? `Invoice ${row.qbo_id}`),
      amount: fromCents(o.cents),
      charge: String(row.id),
    });
  }
  if (drafts.length) await storeHolds(p.ctx.orgId, p.ctx.link.id, drafts, s.knownHolds);
}

const addressOf = (c: QboCustomer): string | null => {
  const a = c.BillAddr ?? c.ShipAddr;
  if (!a) return null;
  const s = [a.Line1, a.Line2, a.City, [a.CountrySubDivisionCode, a.PostalCode].filter(Boolean).join(" ")].filter((x) => x && String(x).trim()).join(", ");
  return s ? s.slice(0, 200) : null;
};

/** Every QuickBooks customer gets a map row, so matching never calls Intuit. Names and addresses follow QuickBooks. */
async function upsertCustomers(p: Pass, items: readonly QboCustomer[]): Promise<void> {
  const creates: Row[] = [];
  const updates: Row[] = [];
  for (const c of items) {
    if (!c?.Id) continue;
    const display = String(c.DisplayName ?? c.CompanyName ?? c.Id).slice(0, 120);
    const address = addressOf(c);
    const cur = p.ctx.customers.get(String(c.Id));
    if (!cur) {
      creates.push({ organization: p.ctx.orgId, link: p.ctx.link.id, qbo_customer_id: String(c.Id), display_name: display, address, status: "unmatched", needs_backfill: false });
    } else if (cur.display_name !== display || (cur.address ?? null) !== address) {
      updates.push({ id: cur.id, display_name: display, address });
      cur.display_name = display;
      cur.address = address;
    }
  }
  if (creates.length) {
    const made = ((await req(createItems("quickbooks_customer_map", creates, { fields: CUSTOMER_MAP_FIELDS }))) ?? []) as CustomerMapRow[];
    for (const r of made) p.ctx.customers.set(String(r.qbo_customer_id), r);
  }
  if (updates.length) await req(updateItemsBatch("quickbooks_customer_map", updates));
}

/** Every class and item gets a fund-map row (unmapped until an admin picks a fund). */
async function upsertFundMap(p: Pass, kind: "class" | "item", items: readonly (QboClass | QboItem)[]): Promise<void> {
  const creates: Row[] = [];
  const updates: Row[] = [];
  for (const o of items) {
    if (!o?.Id) continue;
    const name = String(o.FullyQualifiedName ?? o.Name ?? o.Id).slice(0, 120);
    const cur = p.ctx.fundMap.get(`${kind}:${o.Id}`);
    if (!cur) creates.push({ organization: p.ctx.orgId, link: p.ctx.link.id, qbo_kind: kind, qbo_id: String(o.Id), qbo_name: name });
    else if (cur.qbo_name !== name) {
      updates.push({ id: cur.id, qbo_name: name });
      cur.qbo_name = name;
    }
  }
  if (creates.length) {
    const made = ((await req(createItems("quickbooks_fund_map", creates, { fields: FUND_MAP_FIELDS }))) ?? []) as FundMapRow[];
    for (const r of made) p.ctx.fundMap.set(`${r.qbo_kind}:${r.qbo_id}`, r);
  }
  if (updates.length) await req(updateItemsBatch("quickbooks_fund_map", updates));
}

/** Mirror invoices, credit memos and payments (and the objects QuickBooks deleted) in one plan. */
async function mirrorBatch(p: Pass, input: MirrorInput, deletedIn: readonly string[] = []): Promise<void> {
  let batch = input;
  let deleted = deletedIn;
  if (p.writing) ({ batch, deleted } = await sortIncoming(p, input, deletedIn));
  const { drafts, deletedKeys } = toDrafts(batch, mirrorCtxOf(p.ctx));
  const gone = [...new Set([...deletedKeys, ...deleted])];
  if (!drafts.length && !gone.length) return;
  const invoiceIds = new Set<string>();
  const txKeys = new Set<string>();
  for (const d of drafts) {
    if (d.entity === "Invoice") invoiceIds.add(d.qboId);
    else {
      txKeys.add(d.key);
      for (const a of d.invoiceApps) invoiceIds.add(a.invoiceId);
      for (const a of d.creditMemoApps) txKeys.add(mirrorKey(p.ctx.realm, "CreditMemo", a.creditMemoId));
    }
  }
  for (const k of gone) {
    const [, , entity, id] = k.split(":");
    if (entity === "Invoice") invoiceIds.add(id!);
    else if (txEntityOf(k)) txKeys.add(k);
  }
  const loaded = await loadState(p.ctx, invoiceIds, txKeys, !!p.writing);
  const plan = planUpserts(loaded.state, drafts, gone, { operatingFundId: p.ctx.operatingFundId, order: p.ctx.order });
  for (const k of Object.keys(p.counts) as Array<keyof SyncCounts>) p.counts[k] += plan.counts[k];
  p.copied.invoices += new Set(plan.creates.charges.map((c) => c.invoiceId)).size;
  p.copied.payments += plan.creates.transactions.filter((t) => t.entity === "Payment").length;
  await applyPlan(p.ctx, plan, loaded, p.nowIso);
  if (p.writing && plan.appOverpaid.length) await holdOverpaid(p, plan, loaded);
}

/** Reconcile: the stored objects of this entity QuickBooks no longer lists between the last page and this one. */
async function goneSince(p: Pass, entity: "Invoice" | "CreditMemo" | "Payment", afterId: string | null, page: readonly { Id: string }[], last: boolean): Promise<string[]> {
  const { orgId, realm } = p.ctx;
  const rows = ((await req(
    entity === "Invoice"
      ? readItems("payment_requests", { filter: { _and: [{ organization: { _eq: orgId } }, { qbo_realm: { _eq: realm } }, { status: { _neq: "canceled" } }] }, fields: ["qbo_id"], limit: -1 })
      : readItems("payment_transactions", {
          filter: { _and: [{ organization: { _eq: orgId } }, { stripe_payment_intent_id: { _starts_with: `qbo_${realm}_${entity}_` } }, { status: { _eq: "succeeded" } }] },
          fields: ["qbo_id"],
          limit: -1,
        })
  )) ?? []) as Row[];
  const listed = new Set(page.map((o) => String(o.Id)));
  const top = page.length ? String(page[page.length - 1]!.Id) : null;
  const ids = new Set(rows.map((r) => String(r.qbo_id ?? "")).filter(Boolean));
  return [...ids]
    .filter((id) => !listed.has(id) && (afterId == null || cmpId(id, afterId) > 0) && (last || top == null || cmpId(id, top) <= 0))
    .map((id) => mirrorKey(realm, entity, id));
}

/** The `where` of a backfill query (cursor.ts writes the whole query; the adapter adds paging and order). */
const whereOf = (query: string): string | null => /\swhere\s(.+?)(?:\sorder by|\sstartposition)/.exec(query)?.[1] ?? null;

// ── One pass ────────────────────────────────────────────────────────────────

class NoConnection extends Error {}

class Stop {
  constructor(readonly outcome: "partial" | "rate_limited", readonly error: string | null) {}
}

const RATE_LIMITED_TEXT = "QuickBooks asked HOA Connect to slow down. The sync carries on at its next run.";
const LEASE_LOST_TEXT = "Another sync of this company took over.";
/**
 * Two passes that start in the same instant can both think they hold the lease
 * (Directus runs an update-by-filter as a read then a write). With
 * FUNDS_DEDUPE_KEYS=1 every mirror row carries a unique key (charges and
 * allocations `dedupe_key`, transactions `stripe_payment_intent_id`, all from
 * `mirrorKey`), so the second writer of a page is refused with
 * RECORD_NOT_UNIQUE. That means "already written": the pass stops as
 * `partial`, the link is not marked failing, and the next pass re-reads what
 * is stored and finishes anything left.
 */
const RACED_TEXT = "Another sync of this company wrote these rows first.";
const INTERNAL_TEXT = "The sync stopped on an error in HOA Connect. It tries again at its next run.";
const NO_CONNECTION_TEXT = "The QuickBooks connection is gone. An admin needs to connect QuickBooks again.";

const emptyCounts = (): SyncCounts => ({ created: 0, updated: 0, voided: 0, held: 0, unmapped: 0 });

function storedCursorOf(v: unknown): StoredCursor | null {
  const o = (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v) as StoredCursor | null;
  if (!o || typeof o !== "object" || !BACKFILL_ORDER.includes(o.entity as BackfillEntity)) return null;
  return { ...o, startPosition: Math.max(1, Math.floor(Number(o.startPosition) || 1)) };
}

/**
 * One bounded pass for one link. Returns `busy` without a run when another
 * pass holds the lease. Every pass that ran writes its run row and releases
 * the lease, whatever happened.
 */
export async function runSyncPass(link: Pick<SyncLinkRow, "id"> & Partial<SyncLinkRow>, opts: SyncPassOptions): Promise<SyncRunResult> {
  const now = opts.now ?? (() => new Date());
  const clock = opts.clock ?? Date.now;
  const budgetMs = opts.budgetMs ?? SYNC_PASS_BUDGET_MS;
  const deadline = clock() + budgetMs;
  const owner = opts.owner ?? newLeaseOwner(opts.trigger);
  const result = (state: SyncRunResult["state"], extra: Partial<SyncRunResult> = {}): SyncRunResult => ({
    linkId: link.id, state, outcome: null, calls: 0, pages: 0, counts: emptyCounts(), error: null, more: false, ...extra,
  });
  if (link.status === "frozen" || link.status === "confirming") return result("skipped");
  if (!(await takeLease(link.id, owner, budgetMs + LEASE_MARGIN_MS, now()))) return result("busy");

  const startedAt = now().toISOString();
  const pass: Pass = { ctx: null as never, counts: emptyCounts(), copied: { invoices: 0, payments: 0 }, nowIso: startedAt };
  let calls = 0;
  let pages = 0;
  let outcome: SyncOutcome = "ok";
  let error: string | null = null;
  let more = false;
  let orgId = idOf(link.organization);
  const linkPatch: Row = {};
  let skipped = false;
  let pushResult: PushPhaseResult | null = null;

  try {
    const ctx = await readContext(link.id);
    if (!ctx || ctx.link.status === "frozen" || ctx.link.status === "confirming") {
      skipped = true;
      return result("skipped");
    }
    orgId = ctx.orgId;
    if (!ctx.connection) throw new NoConnection();
    const connection = ctx.connection;
    pass.ctx = ctx;
    pass.writing = pushWriting(pushCtxOf(ctx).link);
    const fresh = ctx.link;
    let backfillFinished = false;

    /** An adapter call inside withConnection; RateLimited and the budget become a Stop. */
    const call = async <T>(fn: (a: AccountingAdapter) => Promise<T>): Promise<T> => {
      const left = deadline - clock();
      if (left < PAGE_RESERVE_MS) throw new Stop("partial", null);
      const got = await withConnection(
        connection,
        async (a: ConnectionAdapter) => {
          if (a.category !== "accounting") throw new Error("not an accounting connection");
          try {
            return { value: await fn(counting(a)) };
          } catch (e) {
            if (e instanceof RateLimited) return { rateLimited: e.waitMs };
            throw e;
          }
        },
        { timeoutMs: Math.min(CONNECTION_SYNC_TIMEOUT_MS, left), now, keys: opts.keys }
      );
      if ("rateLimited" in got) throw new Stop("rate_limited", RATE_LIMITED_TEXT);
      return got.value as T;
    };
    const counting = (a: AccountingAdapter): AccountingAdapter => ({
      ...a,
      companyInfo: () => ((calls += 1), a.companyInfo()),
      query: ((entity: AccountingEntity, input: { where?: string | null; startPosition: number; maxResults: number }) => {
        calls += a.provider === "quickbooks" && input.startPosition <= 1 ? 2 : 1;
        return a.query(entity, input);
      }) as AccountingAdapter["query"],
      changedSince: ((entities: readonly AccountingEntity[], since: string) => ((calls += 1), a.changedSince(entities, since))) as AccountingAdapter["changedSince"],
    });
    const holdOrStop = async () => {
      if (!(await writeHeld(link.id, owner, { lease_until: new Date(now().getTime() + Math.max(0, deadline - clock()) + LEASE_MARGIN_MS).toISOString() }))) {
        throw new Stop("partial", LEASE_LOST_TEXT);
      }
    };

    // Where to start: a saved cursor, a fresh backfill, or a reconcile.
    let cursor = storedCursorOf(fresh.backfill_cursor);
    if (!cursor && fresh.status === "backfilling") cursor = { ...startCursor(), since: fresh.connected_at ?? fresh.date_created ?? startedAt, copied: { invoices: 0, payments: 0 } };
    let cdcSince: string | null = null;
    if (!cursor) {
      const plan = changePlan(fresh.cdc_since ?? null, now());
      if (plan.kind === "reconcile") cursor = { ...startCursor(), since: startedAt, reconcile: true };
      else cdcSince = plan.since;
    }

    if (cursor) {
      const copied = cursor.copied ?? { invoices: 0, payments: 0 };
      while (cursor) {
        const q = nextBackfillQuery(cursor, fresh.cutover_date ?? null);
        if (!q) {
          cursor = null;
          break;
        }
        const entity = q.entity;
        const got: any[] =
          entity === "CompanyInfo"
            ? [await call((a) => a.companyInfo())]
            : [...(await call((a) => a.query(entity, { where: whereOf(q.query), startPosition: q.startPosition, maxResults: MAX_RESULTS }))).items];
        await holdOrStop();
        pass.copied = { invoices: 0, payments: 0 };
        const next = advance(cursor, entity === "CompanyInfo" ? 1 : got.length);
        const last = !next || next.entity !== entity;
        if (entity === "CompanyInfo") {
          const name = String(got[0]?.companyName ?? "").slice(0, 120);
          if (name && name !== fresh.company_name) linkPatch.company_name = name;
        } else if (entity === "Class") await upsertFundMap(pass, "class", got);
        else if (entity === "Item") await upsertFundMap(pass, "item", got);
        else if (entity === "Customer") await upsertCustomers(pass, got);
        else {
          const gone = cursor.reconcile && !fresh.cutover_date ? await goneSince(pass, entity, cursor.afterId ?? null, got, last) : [];
          await mirrorBatch(pass, entity === "Invoice" ? { invoices: got } : entity === "CreditMemo" ? { creditMemos: got } : { payments: got }, gone);
        }
        copied.invoices += pass.copied.invoices;
        copied.payments += pass.copied.payments;
        pages++;
        const saved: StoredCursor | null = next
          ? { ...next, since: cursor.since ?? null, ...(cursor.reconcile ? { reconcile: true } : {}), afterId: !last && got.length ? String(got[got.length - 1].Id) : null, copied }
          : null;
        const done: Row = saved ? { backfill_cursor: saved } : { backfill_cursor: null, cdc_since: cursor.since ?? startedAt, status: "live" };
        if (linkPatch.company_name) done.company_name = linkPatch.company_name;
        if (!(await writeHeld(link.id, owner, done))) throw new Stop("partial", LEASE_LOST_TEXT);
        if (!saved) backfillFinished = true;
        if (!saved && !cursor.reconcile) await recordBackfillDone(ctx, copied, now().toISOString());
        cursor = saved;
      }
    } else if (cdcSince) {
      const asked = now().toISOString();
      const changes = await call((a) => a.changedSince(CDC_ENTITIES, cdcSince!));
      await holdOrStop();
      const live = <T>(xs: unknown[] | undefined): T[] => (xs ?? []).filter((x: any) => x && !x.deleted) as T[];
      const deleted = (entity: "Invoice" | "CreditMemo" | "Payment", xs: unknown[] | undefined) =>
        (xs ?? []).filter((x: any) => x?.deleted && x.id).map((x: any) => mirrorKey(ctx.realm, entity, String(x.id)));
      await upsertFundMap(pass, "class", live<QboClass>(changes.Class));
      await upsertFundMap(pass, "item", live<QboItem>(changes.Item));
      await upsertCustomers(pass, live<QboCustomer>(changes.Customer));
      await mirrorBatch(
        pass,
        { invoices: live(changes.Invoice), creditMemos: live(changes.CreditMemo), payments: live(changes.Payment) },
        [...deleted("Invoice", changes.Invoice), ...deleted("CreditMemo", changes.CreditMemo), ...deleted("Payment", changes.Payment)]
      );
      pages++;
      // Intuit's change-data-capture answers at most 1,000 objects per entity and
      // does not page: a full list may have left changes out. Those are applied,
      // and a reconcile (the backfill again, cancelling what is gone) takes the
      // place of the next CDC; it sets `cdc_since` to `asked` when it is done.
      const truncated = CDC_ENTITIES.some((e) => ((changes as Record<string, unknown[] | undefined>)[e]?.length ?? 0) >= MAX_RESULTS);
      const after: Row = truncated ? { backfill_cursor: { ...startCursor(), since: asked, reconcile: true } satisfies StoredCursor } : { cdc_since: asked };
      if (!(await writeHeld(link.id, owner, after))) throw new Stop("partial", LEASE_LOST_TEXT);
      if (truncated) more = true;
      // Cleared only if the webhook has not marked it again since we asked.
      if (fresh.dirty_since) {
        await req(updateItems("quickbooks_links", { filter: { _and: [{ id: { _eq: link.id } }, { dirty_since: { _lte: asked } }] }, limit: -1 }, { dirty_since: null }, { fields: ["id"] }));
      }
    }

    // Customers confirmed since: their history, once the backfill is done (it is, here).
    for (const c of [...ctx.customers.values()].filter((x) => x.needs_backfill && x.status === "confirmed")) {
      const id = String(c.qbo_customer_id).replace(/[^0-9A-Za-z_-]/g, "");
      const where = `CustomerRef = '${id}'`;
      const mine = <T extends { CustomerRef?: { value?: string } }>(xs: readonly T[]) => xs.filter((x) => String(x.CustomerRef?.value ?? "") === String(c.qbo_customer_id));
      const invoices = mine((await call((a) => a.query("Invoice", { where, startPosition: 1, maxResults: MAX_RESULTS }))).items);
      const creditMemos = mine((await call((a) => a.query("CreditMemo", { where, startPosition: 1, maxResults: MAX_RESULTS }))).items);
      const payments = mine((await call((a) => a.query("Payment", { where, startPosition: 1, maxResults: MAX_RESULTS }))).items);
      await holdOrStop();
      await mirrorBatch(pass, { invoices: [...invoices], creditMemos: [...creditMemos], payments: [...payments] });
      await req(updateItemsBatch("quickbooks_customer_map", [{ id: c.id, needs_backfill: false }]));
      c.needs_backfill = false;
      pages++;
    }
    // Reaching here, every page is written (a stop throws): the link is live.
    if (fresh.status === "failing") linkPatch.status = "live";

    // Writing (spec-quickbooks-push.md §5): after a copy that finished without
    // error, under the same lease. A failure here never fails the copy.
    const liveNow = fresh.status === "live" || fresh.status === "failing" || (backfillFinished && fresh.status === "backfilling");
    if (pass.writing && liveNow) {
      try {
        const held = await writeHeld(link.id, owner, { lease_until: new Date(now().getTime() + Math.max(0, deadline - clock()) + LEASE_MARGIN_MS).toISOString() });
        if (held) {
          pushResult = await runPushPhase(pushCtxOf(ctx, "live"), {
            send: connectionSender(connection, { now, keys: opts.keys }),
            now,
            clock,
            deadline,
            copyStartedAt: startedAt,
            callTimeoutMs: CONNECTION_SYNC_TIMEOUT_MS,
          });
          if (pushResult.linkFailing) linkPatch.status = "failing";
        }
      } catch (e) {
        console.error(`[quickbooks-push] ${link.id}: ${(e as Error)?.message ?? e}`);
      }
    }
  } catch (e) {
    if (e instanceof Stop) {
      outcome = e.outcome;
      error = e.error;
      more = true;
    } else if (isRecordNotUnique(e)) {
      outcome = "partial";
      error = RACED_TEXT;
      more = true;
    } else if (e instanceof NoConnection) {
      outcome = "failed";
      error = NO_CONNECTION_TEXT;
    } else {
      outcome = "failed";
      const reason = (e as { data?: { reason?: unknown } })?.data?.reason;
      if (typeof reason === "string" && reason.startsWith("provider_")) {
        error = providerFailureText(reason as any, "quickbooks");
        if (reason === "provider_auth") linkPatch.status = "failing";
      } else if (reason === "not_configured") error = "QuickBooks is not configured on this server yet.";
      else {
        error = INTERNAL_TEXT;
        console.error(`[quickbooks-sync] ${link.id}: ${(e as Error)?.message ?? e}`);
      }
    }
  } finally {
    if (!skipped) {
      const finishedAt = now().toISOString();
      if (orgId) {
        try {
          await req(
            createItems(
              "quickbooks_sync_runs",
              [{ organization: orgId, link: link.id, trigger: opts.trigger, started_at: startedAt, finished_at: finishedAt, outcome, calls, counts: { ...pass.counts }, error: error ? error.slice(0, 300) : null }],
              { fields: ["id"] }
            )
          );
        } catch (e) {
          console.error(`[quickbooks-sync] ${link.id}: run not written: ${(e as Error)?.message ?? e}`);
        }
      }
      try {
        const lastError = outcome === "failed" || outcome === "rate_limited" ? error : null;
        await writeHeld(link.id, owner, { ...linkPatch, last_run_at: finishedAt, last_error: lastError ? lastError.slice(0, 300) : null, lease_until: null, lease_owner: null });
      } catch (e) {
        console.error(`[quickbooks-sync] ${link.id}: lease not released: ${(e as Error)?.message ?? e}`);
      }
    } else {
      await writeHeld(link.id, owner, { lease_until: null, lease_owner: null }).catch(() => false);
    }
  }
  return result("ran", { outcome, calls, pages, counts: pass.counts, error, more, ...(pushResult ? { push: pushResult } : {}) });
}

/** "Copied 1,240 invoices and 1,198 payments from QuickBooks; 3 customers wait on matching." */
async function recordBackfillDone(ctx: PassCtx, copied: { invoices: number; payments: number }, at: string): Promise<void> {
  const waiting = [...ctx.customers.values()].filter((c) => c.status === "unmatched" || c.status === "suggested").length;
  await recordQuickbooksEntry(
    buildQuickbooksBackfillDoneEntry({
      organizationId: ctx.orgId,
      invoices: copied.invoices,
      payments: copied.payments,
      waiting,
      company: ctx.link.company_name ?? null,
      actor: SYSTEM_ACTOR,
      occurredAt: at,
    })
  );
}

// ── The cron ────────────────────────────────────────────────────────────────

export interface SyncDueResult {
  readonly dry: boolean;
  /** The QuickBooks schema is not applied: nothing was read or written. */
  readonly schemaMissing: boolean;
  readonly eligible: number;
  readonly ran: number;
  readonly busy: number;
  readonly failed: number;
  /** Eligible links left for the next run (the cron's budget ran out). */
  readonly deferred: number;
  readonly results: ReadonlyArray<{ linkId: string; trigger: SyncTrigger; state: SyncRunResult["state"]; outcome: SyncOutcome | null }>;
}

type CronLink = SyncLinkRow & { organization: { id?: string | null; modules?: unknown; feature_locks?: unknown } | string | null };

/** The cron's order: dirty links, then live links an hour since their last run, then backfills (and reconciles). */
export function cronQueue(rows: readonly CronLink[], now: Date): Array<{ link: CronLink; trigger: SyncTrigger }> {
  const on = rows.filter((r) => {
    const org = r.organization as { modules?: unknown; feature_locks?: unknown } | null;
    return (r.status === "live" || r.status === "backfilling") && !!idOf(r.connection) && !!org && typeof org === "object" && featureIsOn({ modules: org.modules, feature_locks: org.feature_locks }, "quickbooks");
  });
  const at = (s: string | null | undefined) => (s ? Date.parse(s) : Number.NEGATIVE_INFINITY);
  const taken = new Set<string>();
  const out: Array<{ link: CronLink; trigger: SyncTrigger }> = [];
  const take = (list: CronLink[], trigger: SyncTrigger) => {
    for (const l of list) {
      if (taken.has(l.id)) continue;
      taken.add(l.id);
      out.push({ link: l, trigger });
    }
  };
  take(on.filter((l) => !!l.dirty_since).sort((a, b) => at(a.dirty_since) - at(b.dirty_since)), "webhook");
  take(
    on.filter((l) => l.status === "live" && !storedCursorOf(l.backfill_cursor) && now.getTime() - at(l.last_run_at) >= SYNC_DUE_MS).sort((a, b) => at(a.last_run_at) - at(b.last_run_at)),
    "cron"
  );
  take(on.filter((l) => l.status === "backfilling" || !!storedCursorOf(l.backfill_cursor)).sort((a, b) => at(a.last_run_at) - at(b.last_run_at)), "cron");
  return out;
}

/** The cron's body. One read for the links and their orgs; passes one after another within CRON_BUDGET_MS. */
export async function syncDue(opts: { dry?: boolean; now?: () => Date; clock?: () => number; keys?: ConnectionKeys; budgetMs?: number } = {}): Promise<SyncDueResult> {
  const now = opts.now ?? (() => new Date());
  const clock = opts.clock ?? Date.now;
  const dry = opts.dry === true;
  const start = clock();
  const budget = opts.budgetMs ?? CRON_BUDGET_MS;
  const empty = { dry, eligible: 0, ran: 0, busy: 0, failed: 0, deferred: 0, results: [] };
  if (!dry && quickbooksPushOn()) {
    await sweepUnconfirmed(now()).catch((e) => console.error(`[quickbooks-sync] unconfirmed sweep: ${(e as Error)?.message ?? e}`));
  }
  let rows: CronLink[];
  try {
    rows = ((await req(
      readItems("quickbooks_links", {
        filter: { status: { _in: ["live", "backfilling"] } },
        fields: [...syncLinkFields().filter((f) => f !== "organization"), "organization.id", "organization.modules", "organization.feature_locks"],
        limit: -1,
      })
    )) ?? []) as CronLink[];
  } catch (e) {
    if (isSchemaMissing(e)) {
      console.info("[quickbooks-sync] QuickBooks schema not applied (pnpm create:quickbooks); nothing to sync.");
      return { ...empty, schemaMissing: true };
    }
    throw e;
  }
  const queue = cronQueue(rows, now());
  if (dry) return { ...empty, schemaMissing: false, eligible: queue.length };

  const results: Array<SyncDueResult["results"][number]> = [];
  let ran = 0;
  let busy = 0;
  let failed = 0;
  let deferred = 0;
  for (const { link, trigger } of queue) {
    const left = budget - (clock() - start);
    if (left < PAGE_RESERVE_MS * 2) {
      deferred++;
      continue;
    }
    try {
      const r = await runSyncPass(link, { trigger, budgetMs: Math.min(SYNC_PASS_BUDGET_MS, left), now, clock, keys: opts.keys });
      results.push({ linkId: link.id, trigger, state: r.state, outcome: r.outcome });
      if (r.state === "busy") busy++;
      else if (r.state === "ran") ran++;
      if (r.outcome === "failed") failed++;
    } catch (e) {
      if (isSchemaMissing(e)) return { dry, schemaMissing: true, eligible: queue.length, ran, busy, failed, deferred, results };
      console.warn(`[quickbooks-sync] ${link.id}: ${(e as Error)?.message ?? e}`);
      results.push({ linkId: link.id, trigger, state: "ran", outcome: "failed" });
      failed++;
    }
  }
  return { dry, schemaMissing: false, eligible: queue.length, ran, busy, failed, deferred, results };
}
