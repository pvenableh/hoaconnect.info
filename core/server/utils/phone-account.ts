/**
 * A community's phone account: Twilio's usage for its sub-account and the
 * monthly spend limit (docs/spec-phone-line.md §12). The pure rules are in
 * core/shared/phone/limits.ts (`applyUsage`, `isBlocked`, `isHardStopped`).
 *
 * Month is UTC `YYYY-MM`, as Twilio counts. The sealed sub-account token is
 * never read here: the signature check is the only thing that opens it.
 */
import { readItems, updateItem } from "@directus/sdk";
import { DEFAULT_MONTHLY_LIMIT_USD, ALERT_RATIO, applyUsage, effectiveLimit } from "#core/shared/phone/limits";
import type { PhoneUsageRow } from "#core/shared/phone/types";
import { getSubClient, twilioApiBase } from "#core/server/utils/twilio-master";
import { notifyPhoneUsage } from "#core/server/utils/phone-notify";

/** Fields of `phone_accounts` that are read; the sealed token is not one of them. */
export const PHONE_ACCOUNT_FIELDS = [
  "id",
  "organization",
  "twilio_subaccount_sid",
  "twilio_subaccount_status",
  "suspended_at",
  "monthly_limit_usd",
  "triggers_limit_usd",
  "alert_trigger_sid",
  "limit_trigger_sid",
  "usage_month",
  "usage_usd",
  "usage_checked_at",
  "alert_sent_month",
  "blocked_month",
] as const;

export interface PhoneAccountRow extends PhoneUsageRow {
  id: string;
  organization: string;
  twilio_subaccount_sid?: string | null;
  twilio_subaccount_status?: string | null;
  suspended_at?: string | null;
  triggers_limit_usd?: number | string | null;
  alert_trigger_sid?: string | null;
  limit_trigger_sid?: string | null;
  usage_checked_at?: string | null;
}

/** The platform's default monthly limit: `PHONE_MONTHLY_LIMIT_USD`, else $15. Pass it as `fallback` to the limits.ts helpers. */
export function phoneEnvLimit(): number {
  const n = Number(useRuntimeConfig().phoneMonthlyLimitUsd);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MONTHLY_LIMIT_USD;
}

/** The limit in force for a community: its own, else the environment's, else $15. */
export function phoneLimitUsd(account: PhoneUsageRow | null | undefined): number {
  return effectiveLimit(account, phoneEnvLimit());
}

/** The community's account row, or null. A failed read throws; it is never "no row". */
export async function getPhoneAccount(orgId: string): Promise<PhoneAccountRow | null> {
  const rows = (await getTypedDirectus().request(
    (readItems as any)("phone_accounts", { filter: { organization: { _eq: orgId } }, fields: [...PHONE_ACCOUNT_FIELDS], limit: 1 })
  )) as PhoneAccountRow[];
  return rows?.[0] ?? null;
}

async function patchAccount(account: PhoneAccountRow, patch: Record<string, unknown>): Promise<PhoneAccountRow> {
  await getTypedDirectus().request((updateItem as any)("phone_accounts", account.id, patch));
  return { ...account, ...patch } as PhoneAccountRow;
}

const TEN_MINUTES = 10 * 60_000;

/** This month's total spend on the sub-account, in USD, as Twilio reports it. */
async function monthSpend(subAccountSid: string): Promise<number> {
  const records = await getSubClient(subAccountSid).usage.records.thisMonth.list({ category: "totalprice", limit: 1 });
  const price = Number(records?.[0]?.price ?? 0);
  return Number.isFinite(price) ? Math.max(0, price) : 0;
}

/**
 * Read Twilio's figure for the month and fold it into the account (spec §12).
 * Unless `force`, it does nothing if this month's figures were read less than
 * 10 minutes ago. Writes the new figures, then sends the 80% / 100% notices
 * (`notifyPhoneUsage`, once a month each).
 *
 * Never throws. If Twilio or Directus fails the last figures stay and the
 * returned account is the one it was given (or read). Returns null only when
 * the community has no account row. Pass `account` when the caller has it
 * already, to save a read.
 */
export async function refreshUsage(orgId: string, opts: { force?: boolean; account?: PhoneAccountRow | null; now?: Date } = {}): Promise<PhoneAccountRow | null> {
  let account = opts.account ?? null;
  try {
    account ??= await getPhoneAccount(orgId);
    if (!account?.twilio_subaccount_sid) return account;
    const now = opts.now ?? new Date();
    const checked = account.usage_checked_at ? Date.parse(account.usage_checked_at) : 0;
    if (!opts.force && now.getTime() - checked < TEN_MINUTES && account.usage_month === now.toISOString().slice(0, 7)) return account;

    const spend = await monthSpend(account.twilio_subaccount_sid);
    const { patch, events } = applyUsage(account, spend, now, phoneEnvLimit());
    const next = await patchAccount(account, patch);
    for (const event of events) {
      await notifyPhoneUsage(orgId, event).catch((e) => console.error(`[phone-account] ${event} notice failed:`, e?.name ?? "error"));
    }
    return next;
  } catch (e: any) {
    // Advisory on read; the triggers and the sweep still enforce.
    console.warn(`[phone-account] usage refresh failed: ${e?.name ?? "error"} ${e?.status ?? e?.statusCode ?? e?.code ?? ""}`.trim());
    return account;
  }
}

/**
 * Make sure the sub-account has the two monthly usage triggers (80% and 100% of
 * the limit, `totalprice`, calling `{u}/usage-trigger`) for the limit in force.
 * Made once; re-made when `triggers_limit_usd` differs from the limit.
 *
 * Never throws: a failure is logged and answered `false` (the sweep and
 * `refreshUsage` do the same work). Needs the sub-account to exist.
 */
export async function ensureUsageTriggers(orgId: string, opts: { account?: PhoneAccountRow | null } = {}): Promise<boolean> {
  try {
    const account = opts.account ?? (await getPhoneAccount(orgId));
    if (!account?.twilio_subaccount_sid) return false;
    const limit = phoneLimitUsd(account);
    if (account.alert_trigger_sid && account.limit_trigger_sid && Number(account.triggers_limit_usd) === limit) return true;

    const client = getSubClient(account.twilio_subaccount_sid);
    for (const sid of [account.alert_trigger_sid, account.limit_trigger_sid]) {
      if (sid) await client.usage.triggers(sid).remove().catch(() => null);
    }
    const callbackUrl = `${twilioApiBase()}/usage-trigger`;
    const make = (value: number, friendlyName: string) =>
      client.usage.triggers.create({
        callbackUrl,
        callbackMethod: "POST",
        triggerValue: value.toFixed(2),
        usageCategory: "totalprice",
        triggerBy: "price",
        recurring: "monthly",
        friendlyName,
      });
    const alert = await make(limit * ALERT_RATIO, "HOA Connect usage alert");
    const stop = await make(limit * 1, "HOA Connect usage limit");
    await patchAccount(account, { alert_trigger_sid: alert.sid, limit_trigger_sid: stop.sid, triggers_limit_usd: limit });
    return true;
  } catch (e: any) {
    console.warn(`[phone-account] usage triggers not set: ${e?.name ?? "error"} ${e?.status ?? e?.statusCode ?? e?.code ?? ""}`.trim());
    return false;
  }
}
