/**
 * Plaid's platform calls (docs/spec-bank-accounts.md §5): the ones made with
 * the platform's own keys before any connection row exists, so no sealed
 * credentials are involved. Missing keys answer 503 `plaid_not_configured`; a
 * Plaid failure answers 502 with `data.reason` (our word, never Plaid's text).
 */
import { plaidConfigFromRuntime, plaidPost, type PlaidConfig } from "./plaid";
import { failureReasonOf } from "./call";

export const PLAID_CLIENT_NAME = "HOA Connect";
/** The first pull (Decided 6). */
export const PLAID_DAYS_REQUESTED = 730;
export const PLAID_PLATFORM_TIMEOUT_MS = 10_000;

export interface PlatformOptions {
  /** Defaults to the runtime config. */
  readonly config?: PlaidConfig | null;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

function configOf(opts: PlatformOptions): PlaidConfig {
  const config = opts.config === undefined ? plaidConfigFromRuntime() : opts.config;
  if (!config) {
    throw createError({ statusCode: 503, statusMessage: "Bank feeds are not configured on this server yet.", data: { reason: "plaid_not_configured" } });
  }
  return config;
}

async function platformCall(path: string, body: Record<string, unknown>, opts: PlatformOptions) {
  const config = configOf(opts);
  try {
    return await plaidPost(path, body, {
      config,
      fetch: opts.fetch,
      signal: opts.signal ?? AbortSignal.timeout(PLAID_PLATFORM_TIMEOUT_MS),
    });
  } catch (e) {
    const reason = failureReasonOf(e);
    throw createError({
      statusCode: 502,
      statusMessage: reason === "provider_auth" ? "Plaid refused the request." : "Plaid didn't answer properly. Try again in a few minutes.",
      data: { reason, ...((e as { code?: string | null } | null)?.code ? { code: (e as { code: string }).code } : {}) },
    });
  }
}

/**
 * A Link token. Update mode (re-link) passes the connection's access token and
 * asks for no products.
 */
export async function createLinkToken(
  input: { orgId: string; accessToken?: string | null },
  opts: PlatformOptions = {}
): Promise<{ linkToken: string; expiration: string | null }> {
  const config = configOf(opts);
  const body: Record<string, unknown> = {
    client_name: PLAID_CLIENT_NAME,
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: `org:${input.orgId}` },
    ...(config.redirectUri ? { redirect_uri: config.redirectUri } : {}),
  };
  if (input.accessToken) body.access_token = input.accessToken;
  else {
    body.products = ["transactions"];
    body.transactions = { days_requested: PLAID_DAYS_REQUESTED };
  }
  const r = await platformCall("/link/token/create", body, { ...opts, config });
  if (typeof r.link_token !== "string" || !r.link_token) {
    throw createError({ statusCode: 502, statusMessage: "Plaid didn't answer properly. Try again in a few minutes.", data: { reason: "provider_down" } });
  }
  return { linkToken: r.link_token, expiration: typeof r.expiration === "string" ? r.expiration : null };
}

/** Exchange a Link `public_token`; the institution comes from /item/get. */
export async function exchangePublicToken(
  publicToken: string,
  opts: PlatformOptions = {}
): Promise<{ accessToken: string; itemId: string; institutionId: string | null }> {
  const config = configOf(opts);
  const o = { ...opts, config };
  const ex = await platformCall("/item/public_token/exchange", { public_token: publicToken }, o);
  if (typeof ex.access_token !== "string" || !ex.access_token || typeof ex.item_id !== "string" || !ex.item_id) {
    throw createError({ statusCode: 502, statusMessage: "Plaid didn't answer properly. Try again in a few minutes.", data: { reason: "provider_down" } });
  }
  const item = await platformCall("/item/get", { access_token: ex.access_token }, o);
  const inst = (item.item as { institution_id?: unknown } | undefined)?.institution_id;
  return { accessToken: ex.access_token, itemId: ex.item_id, institutionId: typeof inst === "string" && inst ? inst : null };
}
