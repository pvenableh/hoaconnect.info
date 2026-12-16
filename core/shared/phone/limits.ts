/**
 * Timings, text limits and the monthly spend limit of the phone line
 * (docs/spec-phone-line.md §3, §12). Pure.
 */
import type { PhoneUsageRow } from "./types";

export const RING_SECONDS = 25;
export const MAX_CALL_SECONDS = 3600;
export const MENU_WAIT_SECONDS = 6;
export const MAX_MENU_TRIES = 3;
/** Twilio transcribes only recordings under 120 s. */
export const VOICEMAIL_MAX_SECONDS = 115;
export const VOICEMAIL_MIN_SECONDS = 3;
/** Seconds to wait for the person to press 1. */
export const SCREEN_WAIT_SECONDS = 4;
export const DEFAULT_MONTHLY_LIMIT_USD = 15;
export const ALERT_RATIO = 0.8;
export const HARD_STOP_RATIO = 2;
export const HOLD_DAYS = 30;
export const TRANSCRIPT_MAX_CHARS = 5000;

export const TEXT_MIN = 1;
export const TEXT_MAX = 300;
export const LABEL_MIN = 1;
export const LABEL_MAX = 40;

/** Greeting and after-hours text: 1 to 300 characters once trimmed. Returns the trimmed text or null. */
export function cleanPhoneText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= TEXT_MIN && text.length <= TEXT_MAX ? text : null;
}

/** A choice's label: 1 to 40 characters once trimmed. Returns the trimmed label or null. */
export function cleanLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= LABEL_MIN && text.length <= LABEL_MAX ? text : null;
}

// ---- Spend -----------------------------------------------------------------

/** The month Twilio counts in: UTC `YYYY-MM`. */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** The community's limit, else the platform default. A zero or negative stored limit counts as unset. */
export function effectiveLimit(account: Pick<PhoneUsageRow, "monthly_limit_usd"> | null | undefined, fallback: number = DEFAULT_MONTHLY_LIMIT_USD): number {
  const own = num(account?.monthly_limit_usd);
  if (own !== null && own > 0) return own;
  return fallback > 0 ? fallback : DEFAULT_MONTHLY_LIMIT_USD;
}

const cents = (usd: number) => Math.round(usd * 100);

/** Has `usd` reached `ratio` of `limit`? Compared in whole cents. */
export function reachedRatio(usd: number, limit: number, ratio: number): boolean {
  return cents(usd) >= Math.round(limit * ratio * 100);
}

/** Usage this month as a whole percent of the limit; 0 when the figures are from another month. */
export function usagePercent(account: PhoneUsageRow | null | undefined, now: Date, fallback?: number): number {
  if (!account || account.usage_month !== usageMonth(now)) return 0;
  const usd = num(account.usage_usd) ?? 0;
  return Math.max(0, Math.round((usd / effectiveLimit(account, fallback)) * 100));
}

/** The monthly limit is reached and calls go to voicemail for admins. If it cannot be read: not blocked. */
export function isBlocked(account: PhoneUsageRow | null | undefined, now: Date): boolean {
  return Boolean(account) && account!.blocked_month === usageMonth(now);
}

/** Twice the limit: calls get a busy signal. If the figures cannot be read, or are old: not stopped. */
export function isHardStopped(account: PhoneUsageRow | null | undefined, now: Date, fallback?: number): boolean {
  if (!account || account.usage_month !== usageMonth(now)) return false;
  const usd = num(account.usage_usd);
  return usd !== null && reachedRatio(usd, effectiveLimit(account, fallback), HARD_STOP_RATIO);
}

export type UsageEvent = "alert" | "blocked";

export interface UsageResult {
  /** Fields to write on `phone_accounts`. */
  patch: {
    usage_month: string;
    usage_usd: number;
    usage_checked_at: string;
    alert_sent_month?: string;
    blocked_month?: string | null;
  };
  /** Notify every admin, once a month each. */
  events: UsageEvent[];
}

/**
 * Fold a fresh reading of this month's spend into the account.
 * A new month starts from the new figure (the old month's alert and block marks
 * are by month, so they no longer match). 80%: `alert`, once a month. 100%:
 * `blocked`, once a month, and the only event if both cross together. Below the
 * limit while blocked (the limit was raised): the block is cleared.
 */
export function applyUsage(account: PhoneUsageRow | null | undefined, usd: number, now: Date, fallback?: number): UsageResult {
  const month = usageMonth(now);
  const limit = effectiveLimit(account, fallback);
  const patch: UsageResult["patch"] = {
    usage_month: month,
    usage_usd: Math.max(0, usd),
    usage_checked_at: now.toISOString(),
  };
  const events: UsageEvent[] = [];
  const atLimit = reachedRatio(usd, limit, 1);
  const atAlert = reachedRatio(usd, limit, ALERT_RATIO);
  const alerted = account?.alert_sent_month === month;
  const blocked = account?.blocked_month === month;

  if (atLimit) {
    if (!blocked) {
      patch.blocked_month = month;
      events.push("blocked");
    }
    if (!alerted) patch.alert_sent_month = month;
  } else {
    if (blocked) patch.blocked_month = null;
    if (atAlert && !alerted) {
      patch.alert_sent_month = month;
      events.push("alert");
    }
  }
  return { patch, events };
}
