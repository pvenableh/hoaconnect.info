/**
 * QuickBooks OAuth and the QuickBooks routes' shared pieces
 * (docs/spec-quickbooks.md §4, §5; plan §12 R2).
 *
 * Three parts:
 *   1. The server's keys (`QUICKBOOKS_*` runtime config). Missing keys answer
 *      503 `not_configured`; nothing is ever sent to Intuit without them.
 *   2. Intuit's token and revoke endpoints with plain `fetch` (no package):
 *      `exchangeCode`, `refreshTokens`, `revokeToken`, 10 s each. Intuit's
 *      answer body is read for `access_token`, `refresh_token`, the expiries
 *      and `error` only; nothing of its text is kept, logged or passed on.
 *      Tokens are never logged.
 *   3. What the routes share: the caller's rights (404 for anyone who may not
 *      even read the status, 403 for a reader who may not act, then the
 *      `quickbooks` module), the 409 before the schema is applied, the signed
 *      state's key and nonce cookie, the link rows and the Community Ledger
 *      entries (built here: core/shared/ledger/entries.ts has no QuickBooks
 *      builder yet).
 *
 * Failures from Intuit are `ProviderFailure`s (provider_auth / provider_down /
 * provider_timeout), the same words every adapter uses.
 */
import { createHmac, randomBytes } from "node:crypto";
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { quickbooksAccessFrom, type QuickBooksAccess } from "#core/shared/quickbooks/access";
import type { QboTokenResponse } from "#core/shared/quickbooks/oauth";
import { capabilitiesFor } from "#core/shared/permissions";
import { LEDGER_SCHEMA_VERSION, type LedgerActor, type LedgerEntry } from "#core/shared/ledger/entry";
import { defaultVisibilityFor } from "#core/shared/ledger/events";
import { orgMembersSpec, seatsOfMembers } from "#core/server/utils/money-approvals";
import { orgHatsFrom } from "#core/server/utils/money-access";
import { orgGateSpecs, rememberOrgGate, requireModule, type OrgGateRow } from "#core/server/utils/addons";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { ProviderFailure } from "#core/server/connections/call";

// ── Keys ────────────────────────────────────────────────────────────────────

export interface QuickbooksConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly environment: "sandbox" | "production";
  /** The exact redirect URI registered on the Intuit app. */
  readonly redirectUri: string;
  /** For the webhook's signature (step 8); "" until the operator sets it. */
  readonly webhookVerifierToken: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * The config from runtime keys; null when the client id, secret or redirect
 * URI is missing, or the environment is not sandbox or production (empty means
 * sandbox).
 */
export function quickbooksConfigOf(raw: Record<string, unknown>): QuickbooksConfig | null {
  const clientId = str(raw.quickbooksClientId);
  const clientSecret = str(raw.quickbooksClientSecret);
  const redirectUri = str(raw.quickbooksRedirectUri);
  const environment = str(raw.quickbooksEnvironment).toLowerCase() || "sandbox";
  if (!clientId || !clientSecret || !redirectUri || (environment !== "sandbox" && environment !== "production")) return null;
  return { clientId, clientSecret, environment, redirectUri, webhookVerifierToken: str(raw.quickbooksWebhookVerifierToken) };
}

export function quickbooksConfigFromRuntime(): QuickbooksConfig | null {
  return quickbooksConfigOf(useRuntimeConfig() as Record<string, unknown>);
}

/** The config, or 503 `not_configured`. */
export function requireQuickbooksConfig(): QuickbooksConfig {
  const config = quickbooksConfigFromRuntime();
  if (!config) {
    throw createError({ statusCode: 503, statusMessage: "QuickBooks is not configured on this server yet.", data: { reason: "not_configured" } });
  }
  return config;
}

// ── Intuit's token endpoints ────────────────────────────────────────────────

export const QBO_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
export const QBO_REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
/** Every call to Intuit gives up after this long (§1.5). */
export const QBO_FETCH_TIMEOUT_MS = 10_000;

export interface QboCallOptions {
  readonly config: QuickbooksConfig;
  /** The caller's signal (withConnection's); the call's own timeout is added. */
  readonly signal?: AbortSignal;
  /** The fetch to use (tests inject it). */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** A failure the way every adapter reports one. Looked up at call time: call.ts and this file import each other. */
export const qboFailure = (reason: ProviderFailure["reason"]): ProviderFailure => new ProviderFailure(reason);

/** The caller's signal and a timeout in one; `done()` clears the timer. */
export function boundedSignal(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), ms);
  if (signal?.aborted) c.abort();
  else signal?.addEventListener("abort", () => c.abort(), { once: true });
  return { signal: c.signal, done: () => clearTimeout(timer) };
}

const basic = (config: QuickbooksConfig) => `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`;

async function tokenCall(url: string, init: { contentType: string; body: string }, opts: QboCallOptions): Promise<unknown> {
  const doFetch = opts.fetch ?? fetch;
  const bound = boundedSignal(opts.signal, opts.timeoutMs ?? QBO_FETCH_TIMEOUT_MS);
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers: { authorization: basic(opts.config), accept: "application/json", "content-type": init.contentType },
      body: init.body,
      signal: bound.signal,
    });
    if (!res.ok) {
      let code: string | null = null;
      try {
        const err = (await res.json()) as { error?: unknown } | null;
        code = typeof err?.error === "string" ? err.error : null;
      } catch {
        // Not JSON: the status alone decides.
      }
      // invalid_grant: the refresh token is spent or revoked; invalid_client: our keys are wrong.
      if (res.status === 401 || res.status === 403 || (res.status === 400 && (code === "invalid_grant" || code === "invalid_client"))) {
        throw qboFailure("provider_auth");
      }
      throw qboFailure("provider_down");
    }
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw qboFailure("provider_down");
    }
  } finally {
    bound.done();
  }
}

function tokenResponse(json: unknown): QboTokenResponse {
  const o = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const out: QboTokenResponse = {
    access_token: typeof o.access_token === "string" ? o.access_token : undefined,
    refresh_token: typeof o.refresh_token === "string" ? o.refresh_token : undefined,
    expires_in: num(o.expires_in),
    x_refresh_token_expires_in: num(o.x_refresh_token_expires_in),
  };
  if (!out.access_token) throw qboFailure("provider_down");
  return out;
}

/** The authorization code from the callback, exchanged for tokens. */
export async function exchangeCode(code: string, opts: QboCallOptions): Promise<QboTokenResponse> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: opts.config.redirectUri });
  return tokenResponse(await tokenCall(QBO_TOKEN_URL, { contentType: "application/x-www-form-urlencoded", body: body.toString() }, opts));
}

/** A new access token and a NEW refresh token; the caller reseals before using either (`rotate`). */
export async function refreshTokens(refreshToken: string, opts: QboCallOptions): Promise<QboTokenResponse> {
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken });
  return tokenResponse(await tokenCall(QBO_TOKEN_URL, { contentType: "application/x-www-form-urlencoded", body: body.toString() }, opts));
}

/** Revoke a token at Intuit (the refresh token ends the whole grant). */
export async function revokeToken(token: string, opts: QboCallOptions): Promise<void> {
  await tokenCall(QBO_REVOKE_URL, { contentType: "application/json", body: JSON.stringify({ token }) }, opts);
}

// ── The signed state ────────────────────────────────────────────────────────

/** The HMAC key for `signState`, derived from the client secret: no key of its own to set. */
export function stateKeyOf(config: QuickbooksConfig): Buffer {
  return createHmac("sha256", config.clientSecret).update("hoaconnect:quickbooks:state").digest();
}

export const NONCE_COOKIE = "qbo_oauth_nonce";
const NONCE_COOKIE_PATH = "/api/quickbooks";

export function newNonce(): string {
  return randomBytes(16).toString("hex");
}

export function setNonceCookie(event: H3Event, nonce: string, maxAgeSeconds: number): void {
  setCookie(event, NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: NONCE_COOKIE_PATH,
    maxAge: maxAgeSeconds,
  });
}

/** The nonce cookie's value, cleared in the same breath: a state is good once. */
export function takeNonceCookie(event: H3Event): string | null {
  const value = getCookie(event, NONCE_COOKIE) ?? null;
  deleteCookie(event, NONCE_COOKIE, { path: NONCE_COOKIE_PATH });
  return value;
}

// ── Refusals and the schema guard ───────────────────────────────────────────

export type QuickbooksRefusal =
  | "quickbooks_not_available"
  | "not_found"
  | "bad_provider"
  | "demo_sample_only"
  | "demo_unavailable"
  | "already_connected"
  | "not_connected";

const REFUSAL_TEXT: Readonly<Record<QuickbooksRefusal, string>> = Object.freeze({
  quickbooks_not_available: "QuickBooks is not available yet on this server.",
  not_found: "Not found",
  bad_provider: "Choose QuickBooks or the sample company.",
  demo_sample_only: "The demo community connects the sample company only.",
  demo_unavailable: "The sample company is not offered here: QuickBooks is configured for real companies.",
  already_connected: "A QuickBooks company is connected already. Disconnect it first.",
  not_connected: "QuickBooks is not connected.",
});

export function refuseQuickbooks(statusCode: 400 | 403 | 404 | 409, reason: QuickbooksRefusal, data: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: REFUSAL_TEXT[reason], data: { reason, ...data } });
}

/** Directus answers FORBIDDEN for a collection that does not exist yet. */
function schemaMissing(e: unknown): boolean {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
}

/** Run a read or write on the QuickBooks collections; a missing schema answers 409, never a 500. */
export async function guardQuickbooks<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (schemaMissing(e)) return refuseQuickbooks(409, "quickbooks_not_available");
    throw e;
  }
}

// ── Who is asking ───────────────────────────────────────────────────────────

export interface QuickbooksViewer {
  readonly userId: string;
  readonly isAdmin: boolean;
  readonly access: QuickBooksAccess;
  readonly org: OrgGateRow | null;
}

/** The query or body's orgId: 401 first, then 400. */
export async function quickbooksOrgId(event: H3Event, given: unknown): Promise<string> {
  await requireUserSession(event);
  const orgId = String(given ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  return orgId;
}

/**
 * Who is asking, then the module. 404 for anyone who may not read the status
 * (members learn nothing of the connection, §3); 403 for a reader who may not
 * do `need`; then 404 `module_off` below Track.
 */
export async function quickbooksGate(event: H3Event, orgId: string, need: keyof QuickBooksAccess, doing: string): Promise<QuickbooksViewer> {
  const read = (await readItemsBatch({ members: orgMembersSpec(orgId), ...orgGateSpecs(orgId) } as Record<string, ReadSpec>)) as Record<string, any[]>;
  const org = rememberOrgGate(event, orgId, read);
  const members = read.members ?? [];
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  const access = quickbooksAccessFrom({ isAdmin: hats.isAdmin, caps: capabilitiesFor(hats.offices), billing: hats.managerGrants?.billing === true });
  if (!access.canReadStatus) refuseQuickbooks(404, "not_found");
  if (!access[need]) {
    throw createError({ statusCode: 403, statusMessage: `${doing} is for ${need === "canSync" || need === "canMatchCustomers" ? "admins and billing managers" : "admins"}.` });
  }
  await requireModule(event, orgId, "quickbooks");
  return { userId: hats.userId, isAdmin: hats.isAdmin, access, org };
}

// ── Rows ────────────────────────────────────────────────────────────────────

export const LINK_FIELDS = [
  "id", "organization", "connection", "realm_id", "company_name", "environment", "mode", "status", "cutover_date", "connected_by",
  "connected_at", "disconnected_by", "disconnected_at", "last_run_at", "last_error", "date_created",
] as const;

export const refId = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v);

/** Every link of the community, newest first. */
export async function readLinks(orgId: string): Promise<Array<Record<string, any>>> {
  const rows = await guardQuickbooks(
    async () =>
      ((await getTypedDirectus().request(
        readItems("quickbooks_links" as any, { filter: { organization: { _eq: orgId } }, fields: [...LINK_FIELDS], limit: -1 } as any)
      )) ?? []) as Array<Record<string, any>>
  );
  return [...rows].sort((a, b) => String(b.date_created ?? "").localeCompare(String(a.date_created ?? "")));
}

/** The community's one link that is not frozen, if any. */
export const currentLink = (links: ReadonlyArray<Record<string, any>>): Record<string, any> | null =>
  links.find((l) => l.status !== "frozen") ?? null;

/** A link as a browser sees it. Never the connection id or the author's id. */
export function linkOut(l: Record<string, any>) {
  return {
    id: l.id as string,
    companyName: (l.company_name ?? null) as string | null,
    environment: (l.environment ?? null) as string | null,
    mode: (l.mode ?? "quickbooks_leads") as string,
    status: (l.status ?? "backfilling") as string,
    cutoverDate: (l.cutover_date ?? null) as string | null,
    connectedAt: (l.connected_at ?? null) as string | null,
    lastRunAt: (l.last_run_at ?? null) as string | null,
    lastError: (l.last_error ?? null) as string | null,
  };
}

// ── Community Ledger ────────────────────────────────────────────────────────

const dayOf = (iso: string) => iso.slice(0, 10);

function qboBase(type: string, organizationId: string, actor: LedgerActor, occurredAt: string) {
  return {
    schema_version: LEDGER_SCHEMA_VERSION,
    organization: organizationId,
    event_type: type,
    occurred_at: occurredAt,
    actor_user: actor.userId,
    actor_name: actor.name,
    actor_email: actor.email,
    visibility: defaultVisibilityFor(type),
  } as const;
}

export function qboConnectedEntry(input: { organizationId: string; company: string; actor: LedgerActor; occurredAt: string }): LedgerEntry {
  return {
    ...qboBase("quickbooks_connected", input.organizationId, input.actor, input.occurredAt),
    summary: `${input.company} (QuickBooks) connected by ${input.actor.name}. QuickBooks now leads invoices and payments.`,
    payload: { company: input.company },
  };
}

export function qboDisconnectedEntry(input: { organizationId: string; company: string; actor: LedgerActor; occurredAt: string }): LedgerEntry {
  return {
    ...qboBase("quickbooks_disconnected", input.organizationId, input.actor, input.occurredAt),
    summary: `QuickBooks disconnected by ${input.actor.name}. Copied rows are kept, read-only.`,
    payload: { company: input.company },
  };
}

export function qboCompanyChangedEntry(input: { organizationId: string; from: string; to: string; actor: LedgerActor; occurredAt: string }): LedgerEntry {
  return {
    ...qboBase("quickbooks_company_changed", input.organizationId, input.actor, input.occurredAt),
    summary: `QuickBooks company changed from ${input.from} to ${input.to}; nothing before ${dayOf(input.occurredAt)} is imported from the new one.`,
    payload: { from: input.from, to: input.to, cutover_date: dayOf(input.occurredAt) },
  };
}

/** Write an entry; a failure is logged and answered as `recorded: false`, never thrown. */
export async function recordQuickbooksEntry(entry: LedgerEntry): Promise<boolean> {
  try {
    await writeAuditEntry(entry as any);
    return true;
  } catch (e) {
    console.error("[quickbooks] ledger write failed:", (e as Error)?.message ?? e);
    return false;
  }
}
