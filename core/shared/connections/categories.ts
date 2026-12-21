/**
 * The adapter interfaces (docs/spec-connections.md, "Adapters"): one per
 * category, each implemented by a provider's adapter in core/server/connections/.
 *
 * Types only. Answers are passed through to the page and never stored; the
 * route logs a view (hoa_connection_views) before it answers.
 *
 * Sync (findPerson, suspendPerson, restorePerson) is designed now and built in
 * the second version (Decided 2): nothing calls it yet, but it is here so the
 * adapters' shapes do not change later.
 */
import type { PlaidAccount, PlaidTransaction } from "../bank/plaid-map";
import type { QboCreditMemo, QboCustomer, QboInvoice, QboPayment } from "../quickbooks/mirror";
import type { QboWrite } from "../quickbooks/push";
import type { ConnectionCategory, ConnectionProvider } from "./records";

// ── Shared ──────────────────────────────────────────────────────────────────

/** Image bytes and their type, for an entry photo or a camera snapshot. */
export interface ConnectionImage {
  readonly bytes: Uint8Array;
  /** e.g. "image/jpeg", "image/svg+xml". */
  readonly contentType: string;
}

/** What `test()` reports. `detail` is ours, never the provider's error body. */
export type ConnectionTestResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ProviderFailureReason; readonly detail: string };

/**
 * Why a provider call failed. Routes answer 502 with `data.reason`.
 *   provider_auth     401 or 403: the connection is set `failing`
 *   provider_down     any other failure (5xx, a bad answer, network)
 *   provider_timeout  no answer within the timeout (10 s)
 */
export const PROVIDER_FAILURE_REASONS = ["provider_auth", "provider_down", "provider_timeout"] as const;
export type ProviderFailureReason = (typeof PROVIDER_FAILURE_REASONS)[number];

/** A page of a cursor-paged list. `next` is null on the last page. */
export interface ConnectionPage<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

interface AdapterBase {
  readonly provider: ConnectionProvider;
  readonly category: ConnectionCategory;
  /** A cheap authenticated read: are the credentials good and the system up? */
  test(): Promise<ConnectionTestResult>;
}

// ── Access control ──────────────────────────────────────────────────────────

/**
 * `motion`: a reader saw someone without anyone trying to come in (Swiftlane's
 * "Motion Detected"). Shown, with its photo, but never as an entry.
 */
export type AccessResult = "granted" | "denied" | "motion";

/**
 * Where an event was listed, so a provider without a single-event read can find
 * it again: `near` is the event's page's first position in the provider's
 * newest-first feed ((page - 1) × perPage).
 */
export interface EventPhotoHint {
  readonly near?: number | null;
}

export interface AccessEvent {
  /** The provider's event id. */
  readonly id: string;
  /** ISO timestamp. */
  readonly at: string;
  /** The door's name as the provider gives it. */
  readonly door: string;
  /** The door's id (as `listDoors` gives it), when the provider says which door. */
  readonly doorId?: string | null;
  readonly person: { readonly id: string; readonly name: string } | null;
  /** How they came in: "face", "pin", "mobile", "card", … as the provider says. */
  readonly method: string;
  readonly result: AccessResult;
  readonly hasPhoto: boolean;
}

export interface AccessPerson {
  readonly id: string;
  readonly name: string;
  readonly email?: string | null;
  readonly unit?: string | null;
  readonly active: boolean;
}

export interface AccessDoor {
  readonly id: string;
  readonly name: string;
}

export interface ListEventsInput {
  readonly cursor?: string | null;
  readonly perPage?: number;
  /** ISO timestamp: only events at or after it. */
  readonly since?: string | null;
  /** Only this door's events (a door id from `listDoors`). */
  readonly door?: string | null;
  /** Only granted, or only denied, entries. */
  readonly result?: AccessResult | null;
}

export interface ListEventsResult {
  readonly events: readonly AccessEvent[];
  readonly next: string | null;
}

/** Access sync (second version, Decided 2). Designed now; nothing calls it yet. */
export interface AccessSync {
  /** The provider's person matching a member, by email first, then name. */
  findPerson(input: { readonly email?: string | null; readonly name?: string | null }): Promise<AccessPerson | null>;
  /** Stop the person's access (moved out, membership ended). */
  suspendPerson(id: string): Promise<void>;
  /** Give it back. */
  restorePerson(id: string): Promise<void>;
}

export interface AccessControlAdapter extends AdapterBase {
  readonly category: "access_control";
  listEvents(input: ListEventsInput): Promise<ListEventsResult>;
  /** Null when the event has no photo (or it can no longer be found). */
  eventPhoto(id: string, hint?: EventPhotoHint): Promise<ConnectionImage | null>;
  listPeople(input: { readonly cursor?: string | null }): Promise<ConnectionPage<AccessPerson>>;
  listDoors(): Promise<readonly AccessDoor[]>;
  /**
   * Person id → the unit number the door system files them under, for the
   * unit beside each entry. Absent when the provider cannot say.
   */
  personUnits?(): Promise<Readonly<Record<string, string>>>;
  /** Present once a provider's sync is built (second version). */
  readonly sync?: AccessSync;
}

// ── Cameras ─────────────────────────────────────────────────────────────────

export interface Camera {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
}

export interface CameraAdapter extends AdapterBase {
  readonly category: "cameras";
  listCameras(): Promise<readonly Camera[]>;
  /** Null when the camera is offline or has no image. */
  snapshot(id: string): Promise<ConnectionImage | null>;
  /** The vendor's own player URL, short-lived where the vendor supports it. No video passes through HOA Connect. */
  liveUrl(id: string): Promise<string | null>;
}

// ── Bank feed ───────────────────────────────────────────────────────────────

/** An account as the bank feed's provider gives it (Plaid's shape; the demo mirrors it). */
export type BankAccountInfo = PlaidAccount;

/** One `/transactions/sync` page. `removed` is the bare transaction ids. */
export interface BankSyncPage {
  readonly added: readonly PlaidTransaction[];
  readonly modified: readonly PlaidTransaction[];
  readonly removed: readonly string[];
  readonly accounts: readonly BankAccountInfo[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
}

export interface BankFeedAdapter extends AdapterBase {
  readonly category: "bank_feed";
  listAccounts(): Promise<readonly BankAccountInfo[]>;
  /** One page after `cursor` (null: from the start). */
  syncTransactions(cursor: string | null): Promise<BankSyncPage>;
  /** Stop the provider's billing for this connection and drop its access. */
  removeItem(): Promise<void>;
  /**
   * Ask the provider for an on-demand refresh (Stripe only; Plaid leaves it
   * out). Answers the account ids it asked for.
   */
  refresh?(feature: BankRefreshFeature): Promise<{ readonly asked: readonly string[] }>;
}

export type BankRefreshFeature = "transactions" | "balance";

// ── Accounting ──────────────────────────────────────────────────────────────

/** The QuickBooks entities the mirror reads (docs/spec-quickbooks.md §5). Read-only: no write method exists. */
export type AccountingEntity = "Class" | "Item" | "Customer" | "Invoice" | "CreditMemo" | "Payment";

/** A class, as QuickBooks gives it (class tracking). */
export interface QboClass {
  Id: string;
  Name: string;
  FullyQualifiedName?: string;
  Active?: boolean;
  SubClass?: boolean;
  ParentRef?: { value: string; name?: string };
}

/** An item (a product or service line on an invoice). */
export interface QboItem {
  Id: string;
  Name: string;
  FullyQualifiedName?: string;
  Type?: string;
  Active?: boolean;
}

/** The company, from CompanyInfo. */
export interface AccountingCompany {
  /** The realm (company) id. */
  readonly realmId: string;
  readonly companyName: string;
}

/** The row type each entity's `query` returns. */
export interface AccountingRows {
  Class: QboClass;
  Item: QboItem;
  Customer: QboCustomer;
  Invoice: QboInvoice;
  CreditMemo: QboCreditMemo;
  Payment: QboPayment;
}

/** One page of a query. `total` is the count the query matched before paging. */
export interface AccountingPage<T> {
  readonly items: readonly T[];
  readonly total: number;
}

/** A change-data-capture answer: the changed object, or just its id when it was deleted. */
export type AccountingChange<T> = T | { readonly id: string; readonly deleted: true };

/** A written record: what an update or a void needs. */
export interface AccountingRef {
  readonly id: string;
  readonly syncToken: string;
}

/**
 * Writing to QuickBooks (docs/spec-quickbooks-push.md §5.1). `requestId` makes a
 * repeat of the same write safe. A write whose answer never came throws
 * `OutcomeUnknown`; a refused one throws `PushRefused`.
 */
export interface AccountingPush {
  write(record: QboWrite, opts: { requestId: string }): Promise<AccountingRef>;
  update(record: QboWrite, ref: AccountingRef, opts: { requestId: string }): Promise<AccountingRef>;
  voidInvoice(ref: AccountingRef, opts: { requestId: string }): Promise<void>;
  /** Null when QuickBooks has no such record. */
  readOne(entity: "Invoice" | "Payment", id: string): Promise<AccountingRef | null>;
  /** The online pay link of an invoice, or null when QuickBooks gives none. */
  invoiceLink(id: string): Promise<string | null>;
  accounts(): Promise<Array<{ id: string; name: string; type: string; active: boolean }>>;
  departments(): Promise<Array<{ id: string; name: string }>>;
  preferences(): Promise<{ classes: boolean; locations: boolean }>;
}

export interface AccountingAdapter extends AdapterBase {
  readonly category: "accounting";
  companyInfo(): Promise<AccountingCompany>;
  query<E extends AccountingEntity>(
    entity: E,
    input: { readonly where?: string | null; readonly startPosition: number; readonly maxResults: number }
  ): Promise<AccountingPage<AccountingRows[E]>>;
  /** What changed since `since` (ISO). Entities with nothing are empty arrays. */
  changedSince(entities: readonly AccountingEntity[], since: string): Promise<{ [E in AccountingEntity]?: Array<AccountingChange<AccountingRows[E]>> }>;
  /** Present on an adapter that can write. */
  readonly push?: AccountingPush;
}

export type ConnectionAdapter = AccessControlAdapter | CameraAdapter | BankFeedAdapter | AccountingAdapter;

/** The adapter type for a category. */
export type AdapterFor<C extends ConnectionCategory> = C extends "access_control"
  ? AccessControlAdapter
  : C extends "cameras"
    ? CameraAdapter
    : C extends "bank_feed"
      ? BankFeedAdapter
      : AccountingAdapter;
