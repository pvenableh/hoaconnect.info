/**
 * What the bank routes share (docs/spec-bank-accounts.md §3, §4): the caller's
 * rights, the gates, the answer shapes, the duplicate-Item check, the Community
 * Ledger entries and the one way a bank link is dropped at the provider.
 *
 *   - Who is asking comes from rows the route's batch read (members and the
 *     org gate), through `bankAccessFrom`. The role is decided first, then
 *     `requireModule(…, "bank_feed")`, so a refused caller learns nothing about
 *     the community's level.
 *   - Before `pnpm create:bank` is applied Directus answers FORBIDDEN for the
 *     bank collections and the new connection fields: `guardBank` turns that
 *     into 409 `bank_not_available`, never a 500.
 *   - `dropBankItem` is the one place a bank link is removed at the provider
 *     (Plaid's `/item/remove`, Stripe's disconnects): both bill while it lives.
 *     Disconnect, delete, pause and the 90-day sweep all call it before they
 *     drop or park a secret.
 *   - Secrets are never answered or logged. Besides withConnection, they are
 *     opened only by `accessTokenOf` (a Link update-mode token; its value goes
 *     to Plaid and nowhere else), `fcSealedOfRow` (a Stripe reconnect) and
 *     `secretOpens` (a yes or no).
 */
import type { H3Event } from "h3";
import { readItems, updateItems } from "@directus/sdk";
import { bankAccessFrom, type BankAccess } from "#core/shared/bank/access";
import { capabilitiesFor } from "#core/shared/permissions";
import type { LedgerEntry } from "#core/shared/ledger/entry";
import { CONNECTION_SECRET_FIELDS, withConnection, type SealedConnectionRow } from "#core/server/connections/call";
import { SYNC_ROW_FIELDS, isSchemaMissing, type SyncRow } from "#core/server/bank/sync";
import { ConnectionSecretsError, connectionKeysFromRuntime, openCredentials } from "#core/server/utils/connection-secrets";
import { orgHatsFrom } from "#core/server/utils/money-access";
import { orgMembersSpec, seatsOfMembers } from "#core/server/utils/money-approvals";
import { orgGateSpecs, rememberOrgGate, requireModule, type OrgGateRow } from "#core/server/utils/addons";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { isBeforeStart } from "#core/shared/bank/past-rows";
import { parseCursor, stoppedOf } from "#core/shared/bank/stripe-fc-map";
import { plaidConfigFromRuntime } from "#core/server/connections/plaid";
import { fcSealedOf, type FcSealed } from "#core/server/connections/stripe-fc";
import type { StripeMode } from "#core/shared/billing/stripe-mode";

/** Between two "Sync now" runs of one connection (from the last attempt; core/server/bank/sync.ts). */
export { SYNC_NOW_MIN_MS } from "#core/server/bank/sync";

// ── Refusals ────────────────────────────────────────────────────────────────

export type BankRefusal =
  | "bank_not_available"
  | "not_found"
  | "client_key_required"
  | "public_token_required"
  | "demo_sample_only"
  | "demo_unavailable"
  | "duplicate_item"
  | "duplicate_demo"
  | "session_required"
  | "no_accounts"
  | "wrong_bank"
  | "can_disconnect"
  | "sync_too_soon"
  | "nothing_to_change"
  | "bad_fund"
  | "bad_status"
  | "bad_name"
  | "bad_note"
  | "bad_match_kind"
  | "bad_expense"
  | "bad_filter"
  | "account_disconnected"
  | "already_matched"
  | "expense_taken"
  | "row_removed"
  | "payout_taken"
  | "payout_not_candidate"
  | "names_not_available"
  | "bad_payment_name"
  | "bad_party"
  | "bad_day"
  | "bad_action"
  | "name_taken"
  | "name_ended";

const REFUSAL_TEXT: Readonly<Record<BankRefusal, string>> = Object.freeze({
  bank_not_available: "Bank feeds are not available yet on this server.",
  not_found: "Not found",
  client_key_required: "Send a clientKey so a retry cannot connect twice.",
  public_token_required: "Finish the bank's sign-in first.",
  demo_sample_only: "The demo community connects the sample bank only.",
  demo_unavailable: "The sample bank is not offered here: real bank feeds are configured.",
  duplicate_item: "That bank is already connected to this community.",
  duplicate_demo: "The sample bank is already connected.",
  session_required: "Finish connecting in the bank's window first.",
  no_accounts: "No account was chosen. Try again and pick at least one.",
  wrong_bank: "That is a different bank. To add it, use Connect a Bank.",
  can_disconnect: "This connection can still be disconnected. Use Disconnect instead.",
  sync_too_soon: "This bank was synced a moment ago. Try again in a few minutes.",
  nothing_to_change: "Nothing to change.",
  bad_fund: "Choose one of this community's open funds.",
  bad_status: "An account can be shown or hidden.",
  bad_name: "Name the account in 1 to 120 characters.",
  bad_note: "Keep the note to 500 characters.",
  bad_match_kind: "A row can be ignored, or put back.",
  bad_expense: "Link a paid expense of the same amount, from this community.",
  bad_filter: "One of the filters isn't valid.",
  account_disconnected: "That account is disconnected from its bank.",
  already_matched: "That row is matched already. Undo the match first.",
  expense_taken: "That expense is linked to another bank row.",
  row_removed: "The bank no longer reports that row.",
  payout_taken: "That payout is matched to another bank row.",
  payout_not_candidate: "That row's account, amount or date doesn't fit the payout.",
  names_not_available: "Names on payments are not available yet on this server.",
  bad_payment_name: "Enter the name as it appears at the bank, up to 200 characters.",
  bad_party: "Choose one unit or one vendor of this community.",
  bad_day: "Check the dates: the last day can't be before the first.",
  bad_action: "That change isn't one this list can make.",
  name_taken: "That name is already on the list.",
  name_ended: "That name has ended. Put it back first.",
});

export function refuseBank(statusCode: 400 | 403 | 404 | 409 | 429, reason: BankRefusal, data: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: REFUSAL_TEXT[reason], data: { reason, ...data } });
}

/** The bank schema is not applied: a clear answer, not a 500. */
export function bankUnavailable(): never {
  return refuseBank(409, "bank_not_available");
}

/** Run a read or write on the bank collections; a missing schema answers 409. */
export async function guardBank<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isSchemaMissing(e)) return bankUnavailable();
    throw e;
  }
}

/** `readItems` on a collection named at runtime, guarded. */
export async function readBankRows<T = Record<string, any>>(collection: string, query: Record<string, unknown>): Promise<T[]> {
  return guardBank(async () => ((await getTypedDirectus().request(readItems(collection as any, query as any))) ?? []) as T[]);
}

// ── Who is asking ───────────────────────────────────────────────────────────

/** The query or body's orgId: 401 first, then 400. */
export async function bankOrgId(event: H3Event, given: unknown): Promise<string> {
  await requireUserSession(event);
  const orgId = String(given ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  return orgId;
}

/** The batch every bank route reads first: memberships (seats, hats) and the org gate. */
export function bankSpecs(orgId: string): Record<string, ReadSpec> {
  return { members: orgMembersSpec(orgId), ...orgGateSpecs(orgId) } as Record<string, ReadSpec>;
}

export interface BankViewer {
  readonly userId: string;
  readonly isAdmin: boolean;
  /** An active Property Manager membership: no owner view of the accounts (§3). */
  readonly isManager: boolean;
  readonly access: BankAccess;
  readonly org: OrgGateRow | null;
}

/** The caller's bank rights from the batch's rows (no read of its own). */
export async function bankViewerFrom(event: H3Event, orgId: string, read: Record<string, any[]>): Promise<BankViewer> {
  const org = rememberOrgGate(event, orgId, read);
  const members = read.members ?? [];
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  const access = bankAccessFrom({
    isAdmin: hats.isAdmin,
    caps: capabilitiesFor(hats.offices),
    billing: hats.managerGrants?.billing === true,
    member: hats.isMember,
  });
  return { userId: hats.userId, isAdmin: hats.isAdmin, isManager: hats.managerGrants !== null, access, org };
}

export type BankNeed = keyof Omit<BankAccess, "ownerAccounts"> | "view";

/**
 * Who is asking, then the module. `need` names the §3 right the route needs;
 * `view` lets the books view or an owner through (GET accounts). 403 for a
 * caller without it, then 404 `module_off` below Track.
 */
export async function bankGate(event: H3Event, orgId: string, need: BankNeed, doing: string): Promise<BankViewer> {
  const read = (await readItemsBatch(bankSpecs(orgId))) as Record<string, any[]>;
  const viewer = await bankViewerFrom(event, orgId, read);
  const a = viewer.access;
  // §3: a manager (with or without `billing`) has no accounts view; only owners and the books.
  const ok = need === "view" ? a.canReadFeed || (a.ownerAccounts && !viewer.isManager) : a[need];
  if (!ok) {
    const owner = need === "view" ? "Members of this community only." : `${doing} is for ${need === "canConnect" || need === "canMap" ? "admins" : "the board and admins"}.`;
    throw createError({ statusCode: 403, statusMessage: owner });
  }
  await requireModule(event, orgId, "bank_feed");
  return viewer;
}

/** 409 `bank_not_available` unless the bank collections exist (one cheap read). */
export async function requireBankSchema(orgId: string): Promise<void> {
  await readBankRows("bank_accounts", { filter: { organization: { _eq: orgId } }, fields: ["id"], limit: 1 });
}

// ── Rows ────────────────────────────────────────────────────────────────────

export const bankRefId = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/** Directus sends decimals as text; the routes answer numbers. */
export const bankNum = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const ACCOUNT_FIELDS = [
  "id", "connection", "external_id", "name", "mask", "subtype", "fund", "owner_visible", "receives_payments", "status",
  "balance_current", "balance_available", "balance_at", "sort",
] as const;

export const TRANSACTION_FIELDS = [
  "id", "account", "date", "amount", "name", "merchant", "category_hint", "pending", "removed_at", "match_kind",
  "deposit", "transfer", "expense", "payout", "pair", "matched_by", "matched_at", "note", "source", "payee_key", "learned",
] as const;

// ── Past rows (docs/spec-past-books.md §1, §3) ──────────────────────────────

// The pure part lives in core/shared/bank/past-rows.ts (funds and finances read it too).
export { FEED_ONLY, booksStartFrom, booksStartSpecs, isBeforeStart, isStatementsAccount, isUploadedRow } from "#core/shared/bank/past-rows";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = (d: string) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

/** 409 `before_start` (rule 3): the feed's actions refuse past rows. */
export function refuseBeforeStart(start: string | null, rowIds: readonly string[] = []): never {
  const text = start
    ? `This row is from before your books start on ${longDay(start)}. Label it in Past Years.`
    : "This row is from an uploaded statement. Label it in Past Years.";
  throw createError({ statusCode: 409, statusMessage: text, message: text, data: { reason: "before_start", startDate: start, rows: [...rowIds] } });
}

/** Refuse when any of `rows` is a past row. */
export function requireAfterStart(rows: ReadonlyArray<Record<string, any> | null | undefined>, start: string | null): void {
  const past = rows.filter((r): r is Record<string, any> => isBeforeStart(r, start));
  if (past.length) refuseBeforeStart(start, past.map((r) => String(r.id)));
}

/** Connection fields a bank answer may carry: never `secret`, `key_version`, `settings` or the cursor. */
export const BANK_CONNECTION_FIELDS = [
  "id", "provider", "label", "status", "institution", "external_id", "last_ok_at", "last_error", "last_synced_at", "date_created", "settings", "deactivates_on", "sync_cursor",
] as const;

/** `accounts` are the community's bank account rows, to name the stopped ones by our ids. */
export function bankConnectionOut(c: Record<string, any>, accounts: ReadonlyArray<Record<string, any>>) {
  const stopped = stoppedOf(c.settings);
  return {
    id: c.id,
    provider: c.provider ?? null,
    label: c.label ?? null,
    status: c.status ?? null,
    institution: c.institution ?? null,
    last_ok_at: c.last_ok_at ?? null,
    last_error: c.last_error ?? null,
    last_synced_at: c.last_synced_at ?? null,
    date_created: c.date_created ?? null,
    deactivates_on: c.deactivates_on ?? null,
    // Accounts that stopped updating while the others sync; a hidden one is not worth a notice.
    stopped: accounts.filter((a) => bankRefId(a.connection) === c.id && a.status !== "hidden" && stopped.includes(a.external_id)).map((a) => a.id as string),
    // A new Stripe link has no rows until the bank's first refresh lands (spec-bank-feed-stripe §9, 4.1).
    awaiting_rows: c.provider === "stripe_fc" && Object.keys(parseCursor(c.sync_cursor).refs).length === 0,
  };
}

export function accountOut(a: Record<string, any>) {
  return {
    id: a.id,
    connection: bankRefId(a.connection),
    name: a.name ?? null,
    mask: a.mask ?? null,
    subtype: a.subtype ?? null,
    fund: bankRefId(a.fund),
    owner_visible: a.owner_visible !== false,
    receives_payments: a.receives_payments === true,
    status: a.status ?? "active",
    balance_current: bankNum(a.balance_current),
    balance_available: bankNum(a.balance_available),
    balance_at: a.balance_at ?? null,
  };
}

/** What an owner sees of an owner-visible account: the balance, never the feed. */
export function ownerAccountOut(a: Record<string, any>, trend: ReadonlyArray<{ date: string; cents: number }>) {
  return {
    id: a.id,
    name: a.name ?? null,
    mask: a.mask ?? null,
    subtype: a.subtype ?? null,
    balance_current: bankNum(a.balance_current),
    balance_at: a.balance_at ?? null,
    trend: trend.map((t) => ({ date: t.date, balance: t.cents / 100 })),
  };
}

export function transactionOut(t: Record<string, any>) {
  return {
    id: t.id,
    account: bankRefId(t.account),
    date: t.date ? String(t.date).slice(0, 10) : null,
    amount: bankNum(t.amount),
    name: t.name ?? null,
    merchant: t.merchant ?? null,
    category_hint: t.category_hint ?? null,
    pending: t.pending === true,
    removed_at: t.removed_at ?? null,
    match_kind: t.match_kind ?? "none",
    deposit: bankRefId(t.deposit),
    transfer: bankRefId(t.transfer),
    expense: bankRefId(t.expense),
    payout: bankRefId(t.payout),
    pair: bankRefId(t.pair),
    matched_by: bankRefId(t.matched_by),
    matched_at: t.matched_at ?? null,
    note: t.note ?? null,
  };
}

/** A bank connection with its secret, for the adapter path only (sync, remove). Null when not this community's. */
export async function readSealedBankConnection(orgId: string, id: string): Promise<(SyncRow & { label?: string | null; institution?: string | null; external_id?: string | null }) | null> {
  const rows = await readBankRows("hoa_connections", {
    filter: { _and: [{ id: { _eq: id } }, { organization: { _eq: orgId } }, { category: { _eq: "bank_feed" } }] },
    fields: [...SYNC_ROW_FIELDS, "label", "institution", "external_id"],
    limit: 1,
  });
  return (rows[0] as (SyncRow & { label?: string | null; institution?: string | null; external_id?: string | null }) | undefined) ?? null;
}

/** The community's bank connections, public fields (and `settings`, for the replay key; never answered). */
export async function readBankConnections(orgId: string): Promise<Array<Record<string, any>>> {
  return readBankRows("hoa_connections", {
    filter: { organization: { _eq: orgId }, category: { _eq: "bank_feed" } },
    fields: [...BANK_CONNECTION_FIELDS],
    sort: ["date_created"],
    limit: -1,
  });
}

export async function readBankAccounts(orgId: string, extraFilter: Record<string, unknown> = {}): Promise<Array<Record<string, any>>> {
  return readBankRows("bank_accounts", {
    filter: { organization: { _eq: orgId }, ...extraFilter },
    fields: [...ACCOUNT_FIELDS],
    sort: ["sort", "name"],
    limit: -1,
  });
}

// ── Duplicate Items (Q11) ───────────────────────────────────────────────────

/**
 * Whether a new Item repeats one already connected: the same institution, and
 * an account mask in common (or no masks to tell them apart). Plaid bills each
 * Item, so a second login to the same accounts is refused; re-link goes
 * through update mode.
 */
export function isDuplicateItem(
  next: { institution: string | null; masks: readonly (string | null | undefined)[] },
  connected: ReadonlyArray<{ institution: string | null; masks: readonly (string | null | undefined)[] }>
): boolean {
  if (!next.institution) return false;
  const mine = next.masks.filter((m): m is string => !!m);
  return connected.some((c) => {
    if (c.institution !== next.institution) return false;
    const theirs = c.masks.filter((m): m is string => !!m);
    return !mine.length || !theirs.length || mine.some((m) => theirs.includes(m));
  });
}

// ── Provider links ──────────────────────────────────────────────────────────

/** Whether this server has Stripe's platform key for `mode` (either mode when not said). */
export function stripeBankConfigured(mode?: StripeMode): boolean {
  const config = useRuntimeConfig() as Record<string, unknown>;
  if (mode) return !!(mode === "live" ? config.stripeSecretKeyLive : config.stripeSecretKeyTest);
  return !!(config.stripeSecretKeyLive || config.stripeSecretKeyTest);
}

/** Whether a real bank can be connected here; when not, Connect adds the sample bank. */
export function realBankFeedConfigured(): boolean {
  return stripeBankConfigured() || !!plaidConfigFromRuntime();
}

/** The providers that bill while a link is alive. */
export const BANK_ITEM_PROVIDERS: readonly string[] = ["plaid", "stripe_fc"];

/**
 * Remove the link at the provider before its secret is dropped or parked
 * (Decided 5). A no-op for the sample bank. A failure throws withConnection's
 * 502 (and marks the row's outcome): the caller keeps the row. A link already
 * gone (Plaid's ITEM_NOT_FOUND, a disconnected Stripe account) counts as
 * removed. A paused row is still called: the secret exists, so the bill does.
 */
export async function dropBankItem(row: SealedConnectionRow): Promise<boolean> {
  if (!BANK_ITEM_PROVIDERS.includes(row.provider ?? "")) return false;
  await withConnection(
    row,
    async (a) => {
      if (a.category !== "bank_feed") throw new Error("not a bank feed");
      try {
        await a.removeItem();
      } catch (e) {
        // The Item is already gone at Plaid: nothing left to bill, so the row may go.
        if ((e as { code?: string | null } | null)?.code === "ITEM_NOT_FOUND") return;
        throw e;
      }
    },
    { allowPaused: true }
  );
  return true;
}

/** Rows of `ids` that are Plaid or Stripe connections, with their secrets, for `dropBankItem`. */
export async function readBankItemRows(ids: readonly string[]): Promise<SealedConnectionRow[]> {
  if (!ids.length) return [];
  return (await getTypedDirectus().request(
    readItems("hoa_connections" as any, { filter: { id: { _in: [...ids] }, provider: { _in: [...BANK_ITEM_PROVIDERS] } }, fields: [...CONNECTION_SECRET_FIELDS], limit: -1 } as any)
  )) as unknown as SealedConnectionRow[];
}

const rowOrgId = (row: SealedConnectionRow): string => (typeof row.organization === "string" ? row.organization : row.organization?.id) ?? "";

/** The opened secret; null when it no longer opens. A server with no usable key answers 503. */
function openRow(row: SealedConnectionRow): ReturnType<typeof openCredentials> | null {
  try {
    return openCredentials(String(row.secret ?? ""), rowOrgId(row), connectionKeysFromRuntime());
  } catch (e) {
    if (e instanceof ConnectionSecretsError && (e.reason === "key_missing" || e.reason === "key_invalid")) {
      throw createError({ statusCode: 503, statusMessage: "Connections are not configured on this server yet.", data: { reason: "not_configured" } });
    }
    return null;
  }
}

const unreadable = () =>
  createError({ statusCode: 502, statusMessage: "The saved credentials no longer open. Forget this connection and connect the bank again.", data: { reason: "provider_auth" } });

/** Whether the provider can still be asked to remove this row's link. */
export function secretOpens(row: SealedConnectionRow): boolean {
  const c = openRow(row);
  if (!c) return false;
  if (row.provider === "stripe_fc") return !!fcSealedOf(c);
  if (row.provider === "plaid") return !!c.accessToken;
  return true;
}

/** A `stripe_fc` row's sealed values, for a reconnect. Never returned or logged. */
export function fcSealedOfRow(row: SealedConnectionRow): FcSealed {
  const sealed = fcSealedOf(openRow(row));
  if (!sealed) throw unreadable();
  return sealed;
}

/** The access token of a sealed Plaid row, for a Link update-mode token only. Never returned or logged. */
export function accessTokenOf(row: SealedConnectionRow): string | null {
  const credentials = openRow(row);
  if (!credentials) throw unreadable();
  return typeof credentials.accessToken === "string" && credentials.accessToken ? credentials.accessToken : null;
}

/** Mark every account of a connection `disconnected` (history stays). */
export async function disconnectAccounts(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  await getTypedDirectus().request(updateItems("bank_accounts" as any, [...ids], { status: "disconnected", connection: null } as any, { fields: ["id"] } as any));
}

// ── Community Ledger ────────────────────────────────────────────────────────

// The builders live with the others in core/shared/ledger/entries.ts; the
// routes keep importing them from here.
export { buildBankAccountMappedEntry, buildBankConnectedEntry, buildBankDisconnectedEntry, buildDepositMatchedEntry, buildPayoutMatchedEntry } from "#core/shared/ledger/entries";

/** Write an entry; a failure is logged and answered as `recorded: false`, never thrown. */
export async function recordBankEntry(entry: LedgerEntry): Promise<boolean> {
  try {
    await writeAuditEntry(entry as any);
    return true;
  } catch (e) {
    console.error("[bank] ledger write failed:", (e as Error)?.message ?? e);
    return false;
  }
}
