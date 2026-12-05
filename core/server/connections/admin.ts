/**
 * What the Connections admin routes share (docs/spec-connections.md,
 * "Routes": /api/org/connections): the caller and the route's reads in ONE
 * request with the role context and the org gate (add-ons, modules), the
 * specs, the answer shapes and the refusals.
 *
 * Answers are built from CONNECTION_PUBLIC_FIELDS only: `secret` and
 * `key_version` never reach a browser, whatever a read returned.
 */
import type { H3Event } from "h3";
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { orgGateSpecs, rememberOrgGate, type OrgGateRow } from "#core/server/utils/addons";
import { connectionViewerOf, type ConnectionViewer } from "#core/shared/connections/access";
import { CONNECTION_PUBLIC_FIELDS, MAX_CONNECTION_SETTINGS_BYTES, secretHintOf } from "#core/shared/connections/records";
import { ConnectionSecretsError, connectionKeysFromRuntime, sealCredentials } from "#core/server/utils/connection-secrets";
import { CONNECTION_SECRET_FIELDS } from "./call";

export async function connectionsOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input as any);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return String(orgId);
}

/** A path parameter; 400 when missing. */
export function connectionParam(event: H3Event, name = "id"): string {
  const id = String(getRouterParam(event, name) ?? "").trim();
  if (!id) throw createError({ statusCode: 400, statusMessage: "A connection id is required." });
  return id;
}

export interface ConnectionsCaller<K extends string> {
  readonly userId: string;
  readonly viewer: ConnectionViewer;
  readonly org: OrgGateRow | null;
  readonly rows: Partial<Record<K, any[]>>;
}

/**
 * The caller, the org gate and `extra`, with the role context, in ONE request.
 * 401 without a session. The route decides with `viewer` before it uses any
 * of `rows`.
 */
export async function readConnectionsAs<K extends string>(event: H3Event, orgId: string, extra: Record<K, BatchSpec>): Promise<ConnectionsCaller<K>> {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: string } | undefined)?.id ?? "");
  const { context, rows } = await getRoleContextWith(event, orgId, { ...extra, ...orgGateSpecs(orgId) });
  const org = rememberOrgGate(event, orgId, rows as Partial<Record<string, any[]>>);
  return { userId, viewer: connectionViewerOf(context), org, rows: rows as Partial<Record<K, any[]>> };
}

// ── Specs ───────────────────────────────────────────────────────────────────

/** Every connection of the community, public fields only. */
export function connectionsSpec(orgId: string): BatchSpec {
  return {
    collection: "hoa_connections",
    filter: { organization: { _eq: orgId } },
    fields: CONNECTION_PUBLIC_FIELDS,
    sort: ["category", "date_created"],
    limit: -1,
  };
}

/** One connection of the community with its sealed secret, for the adapter path only. */
export function sealedConnectionSpec(orgId: string, id: string): BatchSpec {
  return {
    collection: "hoa_connections",
    filter: { id: { _eq: id }, organization: { _eq: orgId } },
    fields: CONNECTION_SECRET_FIELDS,
    limit: 1,
  };
}

/** One connection of the community, public fields only. */
export function connectionSpec(orgId: string, id: string): BatchSpec {
  return {
    collection: "hoa_connections",
    filter: { id: { _eq: id }, organization: { _eq: orgId } },
    fields: CONNECTION_PUBLIC_FIELDS,
    limit: 1,
  };
}

// ── Answers ─────────────────────────────────────────────────────────────────

export type ConnectionOut = Record<(typeof CONNECTION_PUBLIC_FIELDS)[number], unknown>;

/** A connection as a browser sees it: the public fields, nothing else. */
export function connectionOut(row: Record<string, unknown>): ConnectionOut {
  return Object.fromEntries(CONNECTION_PUBLIC_FIELDS.map((f) => [f, row?.[f] ?? null])) as ConnectionOut;
}

// ── Refusals ────────────────────────────────────────────────────────────────

export type ConnectionRefusal =
  | "bad_provider"
  | "provider_unavailable"
  | "bad_category"
  | "duplicate_provider"
  | "demo_sample_only"
  | "label_required"
  | "label_too_long"
  | "credentials_required"
  | "bad_settings"
  | "settings_too_large"
  | "bad_status"
  | "nothing_to_change"
  | "bad_filter"
  | "not_configured"
  | "not_found";

export const CONNECTION_REFUSAL_TEXT: Readonly<Record<ConnectionRefusal, string>> = Object.freeze({
  bad_provider: "Choose a provider HOA Connect knows.",
  provider_unavailable: "HOA Connect can't connect to that provider yet.",
  bad_category: "That provider doesn't offer this kind of connection.",
  duplicate_provider: "This community already has a connection to that provider. Replace its credentials instead.",
  demo_sample_only: "The demo community shows sample data only. Real door and camera systems can be connected in your own community.",
  label_required: "Give the connection a name.",
  label_too_long: "Keep the name to 80 characters.",
  credentials_required: "Fill in every credential field.",
  bad_settings: "Settings must be a set of named values.",
  settings_too_large: "Those settings are too large.",
  bad_status: "A connection can be turned on or paused.",
  nothing_to_change: "Nothing to change.",
  bad_filter: "One of the filters isn't valid.",
  not_configured: "Connections are not configured on this server yet.",
  not_found: "Not found",
});

export function refuseConnection(statusCode: 400 | 403 | 404 | 409 | 503, reason: ConnectionRefusal, data: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: CONNECTION_REFUSAL_TEXT[reason], data: { reason, ...data } });
}

// ── Input ───────────────────────────────────────────────────────────────────

/** Longest credential value taken (a token, an API key). */
export const MAX_CREDENTIAL_LENGTH = 2000;

/** The settings JSON, checked: an object (or null) within the size limit. */
export function settingsOf(value: unknown): Record<string, unknown> | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) refuseConnection(400, "bad_settings");
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_CONNECTION_SETTINGS_BYTES) refuseConnection(400, "settings_too_large");
  return value as Record<string, unknown>;
}

/** The credentials for `fields`: each a non-empty string; anything else sent is dropped. */
export function credentialsOf(value: unknown, fields: readonly { key: string }[]): Record<string, string> {
  const src = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const { key } of fields) {
    const v = typeof src[key] === "string" ? (src[key] as string).trim() : "";
    if (!v || v.length > MAX_CREDENTIAL_LENGTH) refuseConnection(400, "credentials_required", { field: key });
    out[key] = v;
  }
  return out;
}

// ── Sealing ─────────────────────────────────────────────────────────────────

/**
 * The columns a new or replaced set of credentials writes: the sealed value,
 * its key version and the hint (last four characters of the hint field).
 * 503 `not_configured` when the server has no usable key.
 */
export function sealedColumnsOf(
  orgId: string,
  credentials: Record<string, string>,
  fields: readonly { key: string; hint?: boolean }[]
): { secret: string; key_version: number; secret_hint: string | null } {
  let sealed: { sealed: string; keyVersion: number };
  try {
    sealed = sealCredentials(credentials, orgId, connectionKeysFromRuntime());
  } catch (e) {
    if (e instanceof ConnectionSecretsError) {
      console.error(`[connections] cannot seal (${e.reason}).`);
      refuseConnection(503, "not_configured");
    }
    throw e;
  }
  const hintField = fields.find((f) => f.hint);
  return {
    secret: sealed.sealed,
    key_version: sealed.keyVersion,
    secret_hint: hintField ? secretHintOf(credentials[hintField.key] ?? "") : null,
  };
}
