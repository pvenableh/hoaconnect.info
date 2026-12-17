/**
 * Stripe Financial Connections shapes as the Plaid-shaped values plaid-map.ts
 * already reads (docs/spec-bank-feed-stripe.md §4), so `applySyncPage`,
 * `toTransactionDraft` and the sync stay as they are. Pure.
 *
 * Stripe sends integer cents with money in positive; HOA Connect stores
 * dollars with money in positive. Plaid's shape is money out positive, so the
 * map negates here and `toTransactionDraft`'s flip gives Stripe's sign back:
 * no net flip.
 *
 * The cursor (§5.3) is the adapter's own JSON, opaque to the sync.
 */
import { fromCents } from "../money/charge-corrections";
import type { PlaidAccount, PlaidTransaction } from "./plaid-map";

/** The fields of a `financial_connections.transaction` this module reads. */
export interface FcTransaction {
  id: string;
  account: string;
  /** Integer cents; positive is money in. */
  amount: number;
  description?: string | null;
  status?: "pending" | "posted" | "void" | string | null;
  /** Unix seconds. */
  transacted_at?: number | null;
}

/** The fields of a `financial_connections.account` this module reads. */
export interface FcAccount {
  id: string;
  display_name?: string | null;
  institution_name?: string | null;
  last4?: string | null;
  category?: string | null;
  subcategory?: string | null;
  status?: "active" | "inactive" | "disconnected" | string | null;
  status_details?: { active?: { expected_deactivation_date?: number | null } | null } | null;
  balance?: {
    type?: "cash" | "credit" | string | null;
    /** When Stripe last read the balance (Unix seconds). */
    as_of?: number | null;
    current?: { usd?: number | null } | null;
    cash?: { available?: { usd?: number | null } | null } | null;
    credit?: { used?: { usd?: number | null } | null } | null;
  } | null;
  balance_refresh?: { status?: string | null; next_refresh_available_at?: number | null } | null;
  transaction_refresh?: { id?: string | null; status?: string | null; next_refresh_available_at?: number | null } | null;
}

/** The UTC date (YYYY-MM-DD) of a Unix-seconds time. */
export function utcDate(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

const usd = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? fromCents(v) : null);

export function fcToPlaidTransaction(tx: FcTransaction): PlaidTransaction {
  if (!tx || typeof tx.id !== "string" || !tx.id || typeof tx.account !== "string" || !tx.account) {
    throw new Error("A bank transaction has no id.");
  }
  if (!Number.isInteger(tx.amount)) throw new Error("A bank transaction's amount is not whole cents.");
  if (typeof tx.transacted_at !== "number" || !Number.isFinite(tx.transacted_at)) {
    throw new Error("A bank transaction has no date.");
  }
  return {
    transaction_id: tx.id,
    account_id: tx.account,
    // Plaid's money-out-positive dollars (`|| 0` keeps -0 out).
    amount: fromCents(-tx.amount) || 0,
    date: utcDate(tx.transacted_at),
    name: tx.description ?? null,
    merchant_name: null,
    personal_finance_category: null,
    pending: tx.status === "pending",
    pending_transaction_id: null,
  };
}

export function fcToPlaidAccount(a: FcAccount): PlaidAccount {
  const b = a.balance;
  let current: number | null = null;
  let available: number | null = null;
  if (b) {
    if (b.type === "credit") {
      // Owed is negative. Unseen in test; checked live at 5.3.
      const used = b.credit?.used?.usd;
      current = typeof used === "number" && Number.isFinite(used) ? fromCents(-used) || 0 : null;
    } else {
      current = usd(b.current?.usd);
      available = usd(b.cash?.available?.usd);
    }
  }
  return {
    account_id: a.id,
    name: a.display_name ?? null,
    mask: a.last4 ?? null,
    type: a.category ?? null,
    subtype: a.subcategory ?? null,
    balances: { current, available },
    balance_as_of: b && typeof b.as_of === "number" && Number.isFinite(b.as_of) ? new Date(b.as_of * 1000).toISOString() : null,
  };
}

/**
 * One listed page as a sync page: every non-void row in `modified`
 * (applySyncPage updates a known id in place, creates an unknown one), every
 * void row's id in `removed` (an unknown id is skipped there, so a void hold
 * never seen is never created). Nothing in `added`.
 */
export function fcPage(rows: readonly FcTransaction[]): { added: PlaidTransaction[]; modified: PlaidTransaction[]; removed: string[] } {
  const modified: PlaidTransaction[] = [];
  const removed: string[] = [];
  for (const r of rows) {
    if (r.status === "void") {
      if (typeof r.id === "string" && r.id) removed.push(r.id);
    } else modified.push(fcToPlaidTransaction(r));
  }
  return { added: [], modified, removed };
}

// ── The cursor (§5.3) ───────────────────────────────────────────────────────

export interface FcRun {
  /** The account being read. */
  a: string;
  /** The refresh it is read up to; unset until the account's run starts. */
  t?: string;
  /** The last row id read, for `starting_after`. */
  s?: string;
}

export interface FcCursor {
  v: 1;
  /** Per account, the last `transaction_refresh.id` fully read. */
  refs: Record<string, string>;
  /** Per account, the first date written (re-link cutover); older rows are dropped. */
  from: Record<string, string>;
  /** The pass under way; null between passes. */
  run: FcRun | null;
}

export const emptyCursor = (): FcCursor => ({ v: 1, refs: {}, from: {}, run: null });

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown, test: (s: string) => boolean = () => true): Record<string, string> => {
  const out: Record<string, string> = {};
  if (isRecord(v)) for (const [k, s] of Object.entries(v)) if (typeof s === "string" && s && test(s)) out[k] = s;
  return out;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The cursor; empty when it is missing or won't parse (a full re-read writes nothing new). */
export function parseCursor(s: string | null | undefined): FcCursor {
  if (!s) return emptyCursor();
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return emptyCursor();
  }
  if (!isRecord(v) || v.v !== 1) return emptyCursor();
  let run: FcRun | null = null;
  if (isRecord(v.run) && typeof v.run.a === "string" && v.run.a) {
    run = { a: v.run.a };
    if (typeof v.run.t === "string" && v.run.t) run.t = v.run.t;
    if (typeof v.run.s === "string" && v.run.s) run.s = v.run.s;
  }
  return { v: 1, refs: strings(v.refs), from: strings(v.from, (d) => DATE.test(d)), run };
}

export function cursorText(c: FcCursor): string {
  return JSON.stringify({ v: 1, refs: c.refs, from: c.from, run: c.run });
}

// ── Account state ───────────────────────────────────────────────────────────

export type FcAccountState = "active" | "needs_relink" | "disconnected";

/** The account's state, and the day Stripe expects to deactivate it (YYYY-MM-DD) when it has said one. */
export function accountState(a: FcAccount): { state: FcAccountState; deactivatesOn: string | null } {
  const state: FcAccountState = a.status === "active" ? "active" : a.status === "disconnected" ? "disconnected" : "needs_relink";
  const d = a.status_details?.active?.expected_deactivation_date;
  return { state, deactivatesOn: typeof d === "number" && Number.isFinite(d) ? utcDate(d) : null };
}

/** The `fca_` ids of a connection's accounts that stopped updating (`hoa_connections.settings.stopped`). */
export function stoppedOf(settings: unknown): string[] {
  const list = (settings as { stopped?: unknown } | null | undefined)?.stopped;
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
}
