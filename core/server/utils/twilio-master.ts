/**
 * The platform's own Twilio account and the sub-account each community gets
 * (docs/spec-phone-line.md §10.4, §11, decisions 12 and 13).
 *
 * Every REST call here uses the PLATFORM's credentials, scoped to the
 * community's sub-account with `accountSid`. The sub-account's own token is
 * kept sealed (connection-secrets.ts, bound to the community) and is used for
 * one thing only: checking webhook signatures (twilio-webhook.ts). So search,
 * buying, release and playback keep working while a sub-account is suspended.
 *
 * Nothing here checks the add-on or the caller's role; the route does that
 * first (`requirePhoneAdmin`, then `requireAddon`). Nothing here logs a token,
 * a SID's owner or a request field; Twilio failures are logged as a code.
 */
import Twilio from "twilio";
import { createItem, readItems, updateItem } from "@directus/sdk";
import { connectionKeysFromRuntime, sealSecret } from "#core/server/utils/connection-secrets";
import { formatPhone } from "#core/shared/phone/numbers";

type Client = ReturnType<typeof Twilio>;

const refuse = (statusCode: number, statusMessage: string, reason: string) => createError({ statusCode, statusMessage, data: { reason } });

// ---- Configuration -----------------------------------------------------------

/** The platform's Twilio credentials are present. */
export function isTwilioConfigured(): boolean {
  const config = useRuntimeConfig();
  return Boolean(config.twilioAccountSid && config.twilioAuthToken);
}

/**
 * `PhoneState.configured` (spec §10.1): Twilio credentials, the sealing key and
 * an https `APP_URL` are all present. Never throws.
 */
export function isPhoneConfigured(): boolean {
  if (!isTwilioConfigured()) return false;
  try {
    connectionKeysFromRuntime();
  } catch {
    return false;
  }
  return appOrigin()?.startsWith("https://") === true;
}

/**
 * The origin of `APP_URL` (`https://app.example.com`), or null when it is
 * missing or not a URL. This, and nothing taken from `Host` or `X-Forwarded-*`,
 * is what every Twilio-facing address and the signature check are built from.
 */
export function appOrigin(): string | null {
  const raw = String(useRuntimeConfig().public?.appUrl ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** `{u}` of the spec: `https://{app}/api/twilio`. 503 `not_configured` when `APP_URL` is not usable. */
export function twilioApiBase(): string {
  const origin = appOrigin();
  if (!origin) throw refuse(503, "Phone service isn't set up on this server yet.", "not_configured");
  return `${origin}/api/twilio`;
}

/** The address a number's voice URL is set to: `{u}/voice?line=L` (POST). */
export function phoneVoiceUrl(lineId: string): string {
  return `${twilioApiBase()}/voice?line=${encodeURIComponent(lineId)}`;
}

// ---- Clients -----------------------------------------------------------------

let cached: { sid: string; token: string; client: Client } | null = null;

/** The main account's client. 503 `not_configured` without credentials. */
export function getMasterClient(): Client {
  const config = useRuntimeConfig();
  const sid = String(config.twilioAccountSid ?? "");
  const token = String(config.twilioAuthToken ?? "");
  if (!sid || !token) throw refuse(503, "Phone service isn't set up on this server yet.", "not_configured");
  if (cached && cached.sid === sid && cached.token === token) return cached.client;
  cached = { sid, token, client: Twilio(sid, token) };
  return cached.client;
}

/** A client that acts on one sub-account with the platform's credentials. */
export function getSubClient(subAccountSid: string): Client {
  const config = useRuntimeConfig();
  const sid = String(config.twilioAccountSid ?? "");
  const token = String(config.twilioAuthToken ?? "");
  if (!sid || !token) throw refuse(503, "Phone service isn't set up on this server yet.", "not_configured");
  if (!/^AC[0-9a-f]{32}$/.test(subAccountSid)) throw new Error("not a Twilio account SID");
  return Twilio(sid, token, { accountSid: subAccountSid });
}

// ---- Errors ------------------------------------------------------------------

export interface TwilioFailure {
  /** What the route answers: `number_taken` for 21422 or 21452, else `provider`. */
  reason: "number_taken" | "provider";
  /** Twilio's own code, for the server log. */
  code: number | null;
  /** HTTP status Twilio answered, if any. */
  status: number | null;
}

/** Sort a Twilio error. Any code not recognised is `provider` (spec §18: 21422 and 21452 are from memory). */
export function classifyTwilioError(e: unknown): TwilioFailure {
  const err = e as { code?: unknown; status?: unknown };
  const code = typeof err?.code === "number" ? err.code : Number.isFinite(Number(err?.code)) && err?.code !== "" && err?.code != null ? Number(err.code) : null;
  const status = typeof err?.status === "number" ? err.status : null;
  return { reason: code === 21422 || code === 21452 ? "number_taken" : "provider", code, status };
}

/** Log a Twilio failure as its code and status only: never a message, field or credential. */
export function logTwilioFailure(where: string, e: unknown): TwilioFailure {
  const f = classifyTwilioError(e);
  console.error(`[twilio] ${where} failed: code ${f.code ?? "none"}, status ${f.status ?? "none"}`);
  return f;
}

const isNotFound = (e: unknown) => (e as { status?: unknown })?.status === 404;

// ---- The community's sub-account ---------------------------------------------

interface AccountRow {
  id: string;
  twilio_subaccount_sid: string | null;
  twilio_subaccount_status: string | null;
}

/** Read the account row. A failed read throws: it is never "no row". */
async function readAccountRow(orgId: string): Promise<AccountRow | null> {
  const rows = (await getTypedDirectus().request(
    (readItems as any)("phone_accounts", {
      filter: { organization: { _eq: orgId } },
      fields: ["id", "twilio_subaccount_sid", "twilio_subaccount_status"],
      limit: 1,
    })
  )) as AccountRow[];
  return rows?.[0] ?? null;
}

const isUnique = (e: any) =>
  e?.extensions?.code === "RECORD_NOT_UNIQUE" ||
  e?.code === "RECORD_NOT_UNIQUE" ||
  (Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE"));

/** Write `fields` on the community's account row, creating the row when there is none. */
async function writeAccountRow(orgId: string, row: AccountRow | null, fields: Record<string, unknown>): Promise<void> {
  const admin = getTypedDirectus();
  if (row) {
    await admin.request((updateItem as any)("phone_accounts", row.id, fields));
    return;
  }
  try {
    await admin.request((createItem as any)("phone_accounts", { organization: orgId, ...fields }));
  } catch (e) {
    // Another request made the row first: read it and write onto it.
    if (!isUnique(e)) throw e;
    const made = await readAccountRow(orgId);
    if (!made) throw e;
    await admin.request((updateItem as any)("phone_accounts", made.id, fields));
  }
}

export const subAccountName = (orgId: string) => `HOA Connect ${orgId}`;

/**
 * The community's sub-account SID (spec §10.4 "Sub-account").
 *
 * - The row's SID, when it has one (reactivated first if it is suspended: the
 *   caller has already checked the add-on, and a suspended account cannot buy).
 * - Otherwise an existing account named `HOA Connect {org id}` (left by a save
 *   that failed), else a new one. The token is sealed before it is written.
 * - If the *read* of the row fails this throws; it is never treated as "none",
 *   which would buy a second sub-account and orphan the first.
 */
export async function getOrCreateSubAccount(orgId: string): Promise<{ accountSid: string }> {
  const row = await readAccountRow(orgId);
  if (row?.twilio_subaccount_sid) {
    if (row.twilio_subaccount_status === "suspended") await reactivateSubAccount(orgId);
    return { accountSid: row.twilio_subaccount_sid };
  }

  const master = getMasterClient();
  const keys = connectionKeysFromRuntime(); // fail before creating anything at Twilio
  const name = subAccountName(orgId);

  const found = (await master.api.v2010.accounts.list({ friendlyName: name, limit: 5 })).find((a: any) => a.status !== "closed");
  const account = found ?? (await master.api.v2010.accounts.create({ friendlyName: name }));

  const sealed = sealSecret(String(account.authToken), orgId, keys);
  await writeAccountRow(orgId, row, {
    twilio_subaccount_sid: account.sid,
    twilio_subaccount_token: sealed.sealed,
    key_version: sealed.keyVersion,
    twilio_subaccount_status: account.status === "suspended" ? "suspended" : "active",
  });
  if (account.status === "suspended") await reactivateSubAccount(orgId);
  return { accountSid: account.sid };
}

/** Set the sub-account's status at Twilio, then on the row. Throws on a Twilio failure. */
async function setSubAccountStatus(orgId: string, status: "active" | "suspended"): Promise<boolean> {
  const row = await readAccountRow(orgId);
  if (!row?.twilio_subaccount_sid) return false;
  await getMasterClient().api.v2010.accounts(row.twilio_subaccount_sid).update({ status });
  await writeAccountRow(orgId, row, { twilio_subaccount_status: status });
  return true;
}

/** Suspend the sub-account (it takes no calls, keeps its numbers). False when the community has none. Throws on a Twilio failure. */
export const suspendSubAccount = (orgId: string) => setSubAccountStatus(orgId, "suspended");

/** Reactivate the sub-account. False when the community has none. Throws on a Twilio failure. */
export const reactivateSubAccount = (orgId: string) => setSubAccountStatus(orgId, "active");

// ---- Numbers -----------------------------------------------------------------

export interface NumberOffer {
  /** E.164 */
  number: string;
  /** "(555) 123-4567" */
  label: string;
  /** "Oakland, CA", or "" */
  place: string;
}

/**
 * Local numbers with voice, up to 20, in a three-digit area code. Read only: it
 * does not create the sub-account (that waits for the purchase).
 */
export async function searchNumbers(areaCode: string): Promise<NumberOffer[]> {
  if (!/^[2-9]\d{2}$/.test(areaCode)) throw refuse(400, "Enter a three-digit area code.", "area_code");
  const list = await getMasterClient().availablePhoneNumbers("US").local.list({ areaCode: Number(areaCode), voiceEnabled: true, limit: 20 });
  return list.slice(0, 20).map((n: any) => ({
    number: String(n.phoneNumber),
    label: formatPhone(String(n.phoneNumber)),
    place: [n.locality, n.region].filter(Boolean).join(", "),
  }));
}

/**
 * Buy `phoneNumber` on the community's sub-account and point its voice URL at
 * the line (`{u}/voice?line=L`, POST). Returns the `PN…` SID.
 *
 * Throws what Twilio throws: sort it with `classifyTwilioError` (21422 and
 * 21452 are `number_taken`, anything else `provider`) and log it with
 * `logTwilioFailure`. Make the sub-account first with `getOrCreateSubAccount`;
 * this does it too, so a caller needs no separate step, but it is a separate
 * failure point (spec §10.4 steps 3 and 4 roll back the same way).
 */
export async function buyNumber(orgId: string, input: { phoneNumber: string; lineId: string }): Promise<{ sid: string; phoneNumber: string }> {
  const { accountSid } = await getOrCreateSubAccount(orgId);
  const bought = await getSubClient(accountSid).incomingPhoneNumbers.create({
    phoneNumber: input.phoneNumber,
    friendlyName: `HOA Connect line ${input.lineId.slice(0, 8)}`,
    voiceUrl: phoneVoiceUrl(input.lineId),
    voiceMethod: "POST",
  });
  return { sid: bought.sid, phoneNumber: bought.phoneNumber };
}

/**
 * Find a number already on the community's sub-account (a purchase that
 * Twilio finished but we did not record). Null when it is not there or the
 * community has no sub-account.
 */
export async function findOwnedNumber(orgId: string, phoneNumber: string): Promise<{ sid: string; phoneNumber: string } | null> {
  const row = await readAccountRow(orgId);
  if (!row?.twilio_subaccount_sid) return null;
  const list = await getSubClient(row.twilio_subaccount_sid).incomingPhoneNumbers.list({ phoneNumber, limit: 1 });
  return list[0] ? { sid: list[0].sid, phoneNumber: list[0].phoneNumber } : null;
}

/**
 * Give the number back (spec §10.4 "Release", §11.5 step 1). Irreversible. A
 * number Twilio no longer has (404) counts as done. If Twilio refuses and our
 * row says the sub-account is suspended, the account is reactivated, the number
 * removed and the account suspended again (whatever happens in between).
 * Throws when it cannot be done; the number is then still held.
 */
export async function releaseNumber(orgId: string, numberSid: string): Promise<void> {
  const row = await readAccountRow(orgId);
  if (!row?.twilio_subaccount_sid) return; // no sub-account, no number
  if (!/^PN[0-9a-f]{32}$/.test(numberSid)) throw new Error("not a Twilio number SID");
  const remove = async () => {
    try {
      await getSubClient(row.twilio_subaccount_sid!).incomingPhoneNumbers(numberSid).remove();
    } catch (e) {
      if (!isNotFound(e)) throw e;
    }
  };
  try {
    await remove();
  } catch (e) {
    if (row.twilio_subaccount_status !== "suspended") throw e;
    logTwilioFailure("release while suspended", e);
    await reactivateSubAccount(orgId);
    try {
      await remove();
    } finally {
      await suspendSubAccount(orgId).catch((err) => logTwilioFailure("suspend after release", err));
    }
  }
}
