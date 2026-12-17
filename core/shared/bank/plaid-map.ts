/**
 * Plaid's accounts and transactions as `bank_accounts` and `bank_transactions`
 * drafts (docs/spec-bank-accounts.md §2, §5). Pure. Plaid sends dollars with
 * money out positive; the feed stores dollars with money in positive, so the
 * sign is flipped (in cents, so no float drift). Text is trimmed to the
 * columns.
 *
 * `applySyncPage` turns one `/transactions/sync` page into writes:
 * - added: a create, unless the id is already stored (a replay);
 * - a posted row whose `pending_transaction_id` is stored replaces that
 *   pending row in place (an update, external id included), so any match the
 *   pending row had stays;
 * - modified: an update of the stored row (a create when it is unknown);
 * - removed: the stored row's id, for the sync to mark `removed_at` and drop
 *   its match. A pending row replaced in the same page is not removed.
 * Rows on an account the org does not have are skipped.
 */
import { cents, fromCents } from "../money/charge-corrections";

/** The fields of a Plaid account this module reads. */
export interface PlaidAccount {
  account_id: string;
  name?: string | null;
  official_name?: string | null;
  mask?: string | null;
  type?: string | null;
  subtype?: string | null;
  balances?: { current?: number | null; available?: number | null } | null;
  /**
   * When the provider read the balance (ISO). Stripe gives it and refreshes on
   * request only, so the sync stores it as `balance_at`; Plaid leaves it out
   * and the sync's own time is used.
   */
  balance_as_of?: string | null;
}

/** The fields of a Plaid transaction this module reads. */
export interface PlaidTransaction {
  transaction_id: string;
  account_id: string;
  /** Dollars; positive is money out (Plaid's sign). */
  amount: number;
  date: string;
  name?: string | null;
  merchant_name?: string | null;
  pending?: boolean | null;
  pending_transaction_id?: string | null;
  personal_finance_category?: { primary?: string | null } | null;
}

export interface SyncPage {
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  /** Plaid sends `{ transaction_id }`; the adapter may pass the bare id. */
  removed: Array<string | { transaction_id: string }>;
}

export interface AccountDraft {
  external_id: string;
  name: string | null;
  mask: string | null;
  subtype: string | null;
  balance_current: number | null;
  balance_available: number | null;
}

export interface TransactionDraft {
  account: string;
  external_id: string;
  pending_external_id: string | null;
  date: string;
  /** Dollars; positive is money in. */
  amount: number;
  name: string | null;
  merchant: string | null;
  category_hint: string | null;
  pending: boolean;
}

/** A stored row: its id, and optionally the fields to compare so a replay writes nothing. */
export type StoredTransaction =
  | string
  | ({ id: string; removed_at?: string | null } & Partial<Omit<TransactionDraft, "external_id">>);

export const COLUMN = { external_id: 80, name: 200, merchant: 120, category_hint: 80, account_name: 120, mask: 4, subtype: 40 } as const;

const trim = (v: unknown, max: number): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const dollars = (v: unknown): number | null => (v == null || v === "" ? null : fromCents(cents(v)));
/** Plaid's money-out-positive dollars as money-in-positive dollars. */
export const flipSign = (amount: unknown): number => fromCents(-cents(amount)) || 0;

export function toAccountDraft(a: PlaidAccount): AccountDraft {
  return {
    external_id: trim(a.account_id, COLUMN.external_id) ?? "",
    name: trim(a.name ?? a.official_name, COLUMN.account_name),
    mask: trim(a.mask, COLUMN.mask),
    subtype: trim(a.subtype ?? a.type, COLUMN.subtype),
    balance_current: dollars(a.balances?.current),
    balance_available: dollars(a.balances?.available),
  };
}

/** A draft, or null when the account is not one of the org's (`accountIds`: Plaid account_id → bank_accounts id). */
export function toTransactionDraft(t: PlaidTransaction, accountIds: ReadonlyMap<string, string>): TransactionDraft | null {
  const account = accountIds.get(t.account_id);
  if (!account) return null;
  return {
    account,
    external_id: trim(t.transaction_id, COLUMN.external_id) ?? "",
    pending_external_id: trim(t.pending_transaction_id, COLUMN.external_id),
    date: String(t.date).slice(0, 10),
    amount: flipSign(t.amount),
    name: trim(t.name, COLUMN.name),
    merchant: trim(t.merchant_name, COLUMN.merchant),
    category_hint: trim(t.personal_finance_category?.primary, COLUMN.category_hint),
    pending: t.pending === true,
  };
}

const idOf = (s: StoredTransaction) => (typeof s === "string" ? s : s.id);

/** The draft fields that differ from the stored row; all of them when only the id is known. */
function changed(stored: StoredTransaction, draft: TransactionDraft): Partial<TransactionDraft> {
  if (typeof stored === "string") return { ...draft };
  const out: Partial<TransactionDraft> = {};
  for (const k of Object.keys(draft) as Array<keyof TransactionDraft>) {
    const was = (stored as Record<string, unknown>)[k];
    const now = draft[k];
    const same = k === "amount" ? was != null && cents(was) === cents(now) : (was ?? null) === (now ?? null);
    if (!same) (out as Record<string, unknown>)[k] = now;
  }
  return out;
}

export interface SyncWrites {
  creates: TransactionDraft[];
  updates: Array<{ id: string; data: Partial<TransactionDraft> }>;
  /** Stored row ids Plaid removed: mark `removed_at`, drop the match. */
  removedIds: string[];
}

/**
 * One page as writes. `existing` maps every stored `external_id` the page
 * names (added, modified, removed, and the added rows' pending ids) to the
 * stored row: its id, or the row itself so unchanged rows write nothing.
 */
export function applySyncPage(
  existing: ReadonlyMap<string, StoredTransaction>,
  page: SyncPage,
  accountIds: ReadonlyMap<string, string>,
): SyncWrites {
  const creates: TransactionDraft[] = [];
  const updates: SyncWrites["updates"] = [];
  const removedIds: string[] = [];
  const replaced = new Set<string>();
  const seen = new Set<string>();

  const update = (stored: StoredTransaction, data: Partial<TransactionDraft>) => {
    if (Object.keys(data).length) updates.push({ id: idOf(stored), data });
  };

  for (const t of page.added) {
    const draft = toTransactionDraft(t, accountIds);
    if (!draft || seen.has(draft.external_id)) continue;
    seen.add(draft.external_id);
    if (existing.has(draft.external_id)) continue; // a replay
    const pendingId = draft.pending_external_id;
    const pending = pendingId ? existing.get(pendingId) : undefined;
    if (pendingId && pending && !replaced.has(pendingId)) {
      replaced.add(pendingId);
      update(pending, { ...changed(pending, draft), external_id: draft.external_id });
      continue;
    }
    creates.push(draft);
  }
  for (const t of page.modified) {
    const draft = toTransactionDraft(t, accountIds);
    if (!draft || seen.has(draft.external_id)) continue;
    seen.add(draft.external_id);
    const stored = existing.get(draft.external_id);
    if (stored) update(stored, changed(stored, draft));
    else creates.push(draft);
  }
  for (const r of page.removed) {
    const id = typeof r === "string" ? r : r?.transaction_id;
    if (!id || replaced.has(id)) continue;
    const stored = existing.get(id);
    if (!stored) continue;
    if (typeof stored !== "string" && stored.removed_at) continue; // already marked
    if (!removedIds.includes(idOf(stored))) removedIds.push(idOf(stored));
  }
  return { creates, updates, removedIds };
}
