/**
 * QuickBooks Online OAuth plumbing (docs/spec-quickbooks.md §5, plan §12 R2).
 * Pure: no network, no clock reads (callers pass `now`).
 *
 * Access tokens live 60 minutes; the refresh token rolls (100 days, extended on
 * use) and Intuit returns a NEW one on every refresh, the old one then stops
 * working. So `rotate` always takes the new refresh token and refuses a
 * response without one: keeping the old one would lock the realm out.
 */

export const QBO_AUTHORIZE_URL = "https://appcenter.intuit.com/connect/oauth2";
export const QBO_SCOPE = "com.intuit.quickbooks.accounting";
/** Refresh five minutes before the access token ends. */
export const QBO_REFRESH_SKEW_MS = 300_000;

const DEFAULT_ACCESS_SECONDS = 3600;
const DEFAULT_REFRESH_SECONDS = 100 * 24 * 3600;

/** The sealed secret's shape (spec §2). Times are ISO strings. */
export interface QboTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  realmId: string;
}

/** Intuit's token endpoint answer (the fields we use). */
export interface QboTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  x_refresh_token_expires_in?: number;
}

export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  /** Sandbox and production share the authorize page; kept for the call site. */
  env?: "sandbox" | "production";
}): string {
  const q = new URLSearchParams({
    client_id: input.clientId,
    scope: QBO_SCOPE,
    redirect_uri: input.redirectUri,
    response_type: "code",
    state: input.state,
  });
  return `${QBO_AUTHORIZE_URL}?${q.toString()}`;
}

function seconds(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
}

/** Tokens from a first code exchange. `realmId` comes from the callback query. */
export function tokensFrom(resp: QboTokenResponse, now: Date, realmId = ""): QboTokens {
  if (!resp.access_token) throw new Error("QuickBooks token response has no access token");
  if (!resp.refresh_token) throw new Error("QuickBooks token response has no refresh token");
  return {
    accessToken: resp.access_token,
    refreshToken: resp.refresh_token,
    accessExpiresAt: new Date(now.getTime() + seconds(resp.expires_in, DEFAULT_ACCESS_SECONDS) * 1000).toISOString(),
    refreshExpiresAt: new Date(
      now.getTime() + seconds(resp.x_refresh_token_expires_in, DEFAULT_REFRESH_SECONDS) * 1000,
    ).toISOString(),
    realmId,
  };
}

export function needsRefresh(t: QboTokens, now: Date, skewMs = QBO_REFRESH_SKEW_MS): boolean {
  const exp = Date.parse(t.accessExpiresAt);
  if (!Number.isFinite(exp)) return true;
  return now.getTime() >= exp - skewMs;
}

/** True once the refresh token itself has run out: only a new connect helps. */
export function refreshExpired(t: QboTokens, now: Date): boolean {
  const exp = Date.parse(t.refreshExpiresAt);
  return Number.isFinite(exp) && now.getTime() >= exp;
}

/** The tokens after a refresh. Always the response's refresh token; throws when absent. */
export function rotate(prev: QboTokens, resp: QboTokenResponse, now: Date): QboTokens {
  if (!resp.refresh_token) throw new Error("QuickBooks refresh response has no refresh token");
  return { ...tokensFrom(resp, now, prev.realmId) };
}
