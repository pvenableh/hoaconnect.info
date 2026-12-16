/**
 * Every Twilio webhook goes through `twilioRoute` (docs/spec-phone-line.md §6.1, §7).
 *
 * THE SIGNATURE CHECK IS ENFORCED IN EVERY ENVIRONMENT. There is no mode
 * switch and no bypass. For local work, set `APP_URL` to the tunnel's address.
 *
 * - The signed URL is rebuilt as `origin(APP_URL) + event.node.req.url` (the
 *   raw path and query). Nothing is taken from `Host` or `X-Forwarded-*`.
 * - Every POST field goes to the validator, not a known list.
 * - The token is the community's sub-account token (opened from its sealed
 *   value), then the platform's main token: Twilio's docs do not say which
 *   signs a sub-account's webhooks. The live walk records which one it is.
 * - A refusal is 403 with an empty `<Response/>`. Only the path and one reason
 *   are logged: never the query, a field or a token.
 */
import type { H3Event } from "h3";
import Twilio from "twilio";
import { connectionKeysFromRuntime, openSecret } from "#core/server/utils/connection-secrets";
import { appOrigin } from "#core/server/utils/twilio-master";
import { PHONE_ACCOUNT_FIELDS, type PhoneAccountRow } from "#core/server/utils/phone-account";
import { emptyResponse, failureDoc } from "#core/shared/phone/twiml";
import { readItems } from "@directus/sdk";

export type RefusalReason = "no_signature" | "unknown_account" | "no_token" | "mismatch" | "no_url";

/** What a handler is given once the signature has passed. */
export interface TwilioContext {
  event: H3Event;
  /** Every POST field, first value of each. Twilio adds fields without notice. */
  params: Readonly<Record<string, string>>;
  /** The query string's values, trusted because the whole URL is signed. */
  query: Readonly<Record<string, string>>;
  /** The sub-account that sent it (`AccountSid`). */
  accountSid: string;
  /** That sub-account's phone account row, without the sealed token. `account.organization` is the community. */
  account: PhoneAccountRow;
  /** `CallSid`, when the request has one. */
  callSid: string | null;
}

/** A handler answers TwiML (a complete document), or null/undefined for 204 with no body. */
export type TwilioHandler = (ctx: TwilioContext) => Promise<string | null | undefined | void>;

const SID = /^AC[0-9a-f]{32}$/;
const MAX_BODY = 64 * 1024;

/** The path of the request without its query, for the log. */
const pathOf = (event: H3Event): string => String(event.node?.req?.url ?? event.path ?? "").split("?")[0] || "/";

function parseFields(raw: string): { all: Record<string, string | string[]>; first: Record<string, string> } {
  const all: Record<string, string | string[]> = {};
  const first: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    first[k] ??= v;
    const prev = all[k];
    all[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  return { all, first };
}

export type Verified = { ok: true; accountSid: string; account: PhoneAccountRow; params: Record<string, string> } | { ok: false; reason: RefusalReason };

/**
 * Check `X-Twilio-Signature` against the request as Twilio sent it. Pure of
 * the answer: `twilioRoute` turns a refusal into the 403.
 */
export async function verifyTwilioRequest(event: H3Event, rawBody: string | null | undefined): Promise<Verified> {
  const signature = String(getHeader(event, "x-twilio-signature") ?? "");
  if (!signature) return { ok: false, reason: "no_signature" };
  const origin = appOrigin();
  const path = event.node?.req?.url;
  if (!origin || !path) return { ok: false, reason: "no_url" };
  const url = origin + path;

  const raw = rawBody ?? "";
  if (raw.length > MAX_BODY) return { ok: false, reason: "mismatch" };
  const { all, first } = parseFields(raw);

  const accountSid = first.AccountSid ?? "";
  if (!SID.test(accountSid)) return { ok: false, reason: "unknown_account" };
  const rows = (await getTypedDirectus().request(
    (readItems as any)("phone_accounts", {
      filter: { twilio_subaccount_sid: { _eq: accountSid } },
      fields: [...PHONE_ACCOUNT_FIELDS, "twilio_subaccount_token"],
      limit: 1,
    })
  )) as Array<PhoneAccountRow & { twilio_subaccount_token?: string | null }>;
  const row = rows?.[0];
  if (!row) return { ok: false, reason: "unknown_account" };

  const tokens: string[] = [];
  try {
    if (row.twilio_subaccount_token) tokens.push(openSecret(row.twilio_subaccount_token, String(row.organization), connectionKeysFromRuntime()));
  } catch {
    // Does not open (wrong key, copied from another community): the main token may still be right.
  }
  const main = String(useRuntimeConfig().twilioAuthToken ?? "");
  if (main) tokens.push(main);
  if (!tokens.length) return { ok: false, reason: "no_token" };

  if (!tokens.some((t) => Twilio.validateRequest(t, signature, url, all as Record<string, any>))) return { ok: false, reason: "mismatch" };

  const { twilio_subaccount_token: _sealed, ...account } = row;
  return { ok: true, accountSid, account: account as PhoneAccountRow, params: first };
}

function xml(event: H3Event) {
  setResponseHeader(event, "Content-Type", "text/xml; charset=utf-8");
  setResponseHeader(event, "Cache-Control", "no-store");
}

/**
 * Wrap a webhook handler. Reads the raw body, checks the signature, runs the
 * handler, and answers `text/xml; charset=utf-8` with `Cache-Control: no-store`.
 *
 * - Bad signature: 403, `<Response/>`, one log line (path and reason).
 * - The handler throws: logged (path, CallSid, error name), then 200 with the
 *   standard-voice "something went wrong" line for a caller-facing route
 *   (`kind: "caller"`, the default), or 204 for a callback (`kind: "callback"`).
 *   Never a 5xx: Twilio would play its own error to the caller.
 * - The handler returns nothing (or null): 204, no body.
 */
export async function twilioRoute(event: H3Event, handler: TwilioHandler, opts: { kind?: "caller" | "callback" } = {}): Promise<string> {
  const kind = opts.kind ?? "caller";
  let verified: Verified;
  try {
    verified = await verifyTwilioRequest(event, await readRawBody(event, "utf8"));
  } catch (e: any) {
    // The check itself could not run (Directus down). Refuse: nothing unsigned is ever served.
    console.error(`[twilio-webhook] ${pathOf(event)}: check failed (${e?.name ?? "error"})`);
    verified = { ok: false, reason: "no_token" };
  }
  if (!verified.ok) {
    console.warn(`[twilio-webhook] refused ${pathOf(event)}: ${verified.reason}`);
    setResponseStatus(event, 403);
    xml(event);
    return emptyResponse();
  }

  const query: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(String(event.node?.req?.url ?? "").split("?")[1] ?? "")) query[k] ??= v;
  const callSid = verified.params.CallSid ?? null;
  try {
    const out = await handler({ event, params: verified.params, query, accountSid: verified.accountSid, account: verified.account, callSid });
    if (out === null || out === undefined || out === "") {
      setResponseStatus(event, 204);
      return "";
    }
    xml(event);
    return out;
  } catch (e: any) {
    console.error(`[twilio-webhook] ${pathOf(event)} failed (call ${callSid ?? "none"}): ${e?.name ?? "error"} ${e?.statusCode ?? e?.status ?? e?.code ?? ""}`.trim());
    if (kind === "callback") {
      setResponseStatus(event, 204);
      return "";
    }
    xml(event);
    return failureDoc();
  }
}
