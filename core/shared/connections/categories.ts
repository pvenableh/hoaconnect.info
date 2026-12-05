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

export type ConnectionAdapter = AccessControlAdapter | CameraAdapter;

/** The adapter type for a category. */
export type AdapterFor<C extends ConnectionCategory> = C extends "access_control" ? AccessControlAdapter : CameraAdapter;
