/**
 * "I've sent it" (docs/spec-payment-options.md §3.4). A notice is never a
 * payment: it says one is on its way. Pure.
 */
import { isCalendarDay } from "../receivables/record";
import { dollars } from "./ways";

export const NOTICE_STALE_DAYS = 10;
export const NOTICE_MAX_AGE_DAYS = 60;
export type NoticeMethod = "zelle" | "check" | "bill_pay" | "wire" | "other";
export const NOTICE_METHODS: readonly NoticeMethod[] = ["zelle", "check", "bill_pay", "wire", "other"];
export const NOTICE_METHOD_LABELS: Readonly<Record<NoticeMethod, string>> = {
  zelle: "Zelle",
  check: "check",
  bill_pay: "bank bill pay",
  wire: "wire",
  other: "another way",
};

const dayMs = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / 86_400_000);

export type NoticeCheck =
  | { ok: true; amountCents: number; method: NoticeMethod; sentOn: string; reference: string | null; overpays: boolean }
  | { ok: false; error: string };

export function validateNotice(
  input: { amount: unknown; method: unknown; sentOn: unknown; reference?: unknown },
  ctx: { today: string; owedCents: number },
): NoticeCheck {
  const n = typeof input.amount === "number" ? input.amount : Number(String(input.amount ?? "").replace(/,/g, "").trim() || NaN);
  const cents = Math.round(n * 100);
  if (!Number.isFinite(n) || n <= 0 || Math.abs(cents - n * 100) > 1e-6) return { ok: false, error: "Enter an amount more than zero, with at most two decimals." };
  // payment_notices.amount is decimal(12,2).
  if (cents > 999_999_999_999) return { ok: false, error: "That amount is too large." };
  if (!(NOTICE_METHODS as readonly string[]).includes(String(input.method))) return { ok: false, error: "Pick how you sent it." };
  const sentOn = String(input.sentOn ?? "").slice(0, 10);
  if (!isCalendarDay(sentOn)) return { ok: false, error: "Enter the day you sent it." };
  if (sentOn > ctx.today) return { ok: false, error: "The day sent cannot be in the future." };
  if (daysBetween(sentOn, ctx.today) > NOTICE_MAX_AGE_DAYS) return { ok: false, error: `Enter a day in the last ${NOTICE_MAX_AGE_DAYS} days.` };
  const reference = typeof input.reference === "string" ? input.reference.trim() || null : null;
  if (reference && reference.length > 80) return { ok: false, error: "Keep the confirmation number to 80 characters." };
  return { ok: true, amountCents: cents, method: input.method as NoticeMethod, sentOn, reference, overpays: cents > ctx.owedCents };
}

export function isStale(notice: { status?: string | null; sent_on: string }, today: string): boolean {
  return (notice.status ?? "open") === "open" && daysBetween(notice.sent_on, today) >= NOTICE_STALE_DAYS;
}

/** "$350.00 by Zelle, sent Dec 18, on its way". */
export function noticeWords(notice: { amount: number | string; method: string; sent_on: string }): string {
  const day = new Date(dayMs(notice.sent_on)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const how = NOTICE_METHOD_LABELS[notice.method as NoticeMethod] ?? notice.method;
  return `${dollars(Math.round(Number(notice.amount) * 100))} by ${how}, sent ${day}, on its way`;
}

/** The same household, the same cents, received from 2 days before it was sent to 14 after. */
export function noticeMatches(
  notice: { member: string | null; cents: number; sent_on: string },
  payment: { memberId: string | null; cents: number; day: string },
): boolean {
  if (!notice.member || notice.member !== payment.memberId || notice.cents !== payment.cents) return false;
  const after = daysBetween(notice.sent_on, payment.day);
  return after >= -2 && after <= 14;
}
