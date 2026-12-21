/**
 * Offline payments: a check, a bank transfer, cash handed to the treasurer
 * (docs/spec-receivables.md §2, §5). Pure: the record route validates with
 * these, and the receipt and the ledger read the method through them.
 *
 * `payment_transactions.method` is null for Stripe rows and old rows (it reads
 * `online`); an offline row carries one of `OFFLINE_METHODS`. The generated
 * reference `offline_<clientKey>` is both the row's `stripe_payment_intent_id`
 * and its replay key; rows written before Phase 3 carry `manual_<chargeId>`.
 */
import { cents } from "../money/charge-corrections";

export type OfflineMethod = "check" | "zelle" | "ach" | "cash" | "money_order" | "wire" | "other";
export type PaymentMethod = "online" | OfflineMethod;

export const OFFLINE_METHODS: readonly OfflineMethod[] = ["check", "zelle", "ach", "cash", "money_order", "wire", "other"];

/** How each method reads on a screen, a receipt and in a ledger sentence. */
export const METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  online: "Online payment",
  check: "Check",
  zelle: "Zelle",
  ach: "Bank transfer (ACH)",
  cash: "Cash",
  money_order: "Money order",
  wire: "Wire transfer",
  other: "Other",
};

export const REFERENCE_MAX = 80;
/** `decimal(12,2)`: the largest amount the column holds. */
const AMOUNT_MAX_CENTS = 9_999_999_999_99;

export const isOfflineMethod = (m: unknown): m is OfflineMethod =>
  typeof m === "string" && (OFFLINE_METHODS as readonly string[]).includes(m);

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day written `YYYY-MM-DD`. */
export function isCalendarDay(v: unknown): v is string {
  const m = DAY.exec(String(v ?? ""));
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Dollars as typed or sent: a positive number with at most two decimals, in cents; else null. */
function amountToCents(v: unknown): number | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return null;
    const c = Math.round(v * 100);
    return Math.abs(c - v * 100) < 1e-6 ? c : null;
  }
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const c = cents(s);
  return c > 0 ? c : null;
}

export type OfflinePaymentCheck =
  | { ok: true; amountCents: number; method: OfflineMethod; receivedOn: string; reference: string | null }
  | { ok: false; error: string };

/**
 * The facts a recorder enters, checked: the amount is positive with at most
 * two decimals, the method is an offline one, the day received is a real day
 * no later than `today`, the reference (optional) fits in 80 characters.
 */
export function validateOfflinePayment(input: {
  amount: unknown;
  method: unknown;
  receivedOn: unknown;
  reference?: unknown;
  today: string;
}): OfflinePaymentCheck {
  const amountCents = amountToCents(input.amount);
  if (amountCents == null) return { ok: false, error: "Enter an amount more than zero, with at most two decimals." };
  if (amountCents > AMOUNT_MAX_CENTS) return { ok: false, error: "That amount is too large." };
  if (!isOfflineMethod(input.method)) return { ok: false, error: "Pick how the payment was made." };
  const receivedOn = String(input.receivedOn ?? "").slice(0, 10);
  if (!isCalendarDay(receivedOn)) return { ok: false, error: "Enter the day the payment was received." };
  if (receivedOn > String(input.today).slice(0, 10)) return { ok: false, error: "The day received cannot be in the future." };
  let reference: string | null = null;
  if (input.reference != null && input.reference !== "") {
    if (typeof input.reference !== "string") return { ok: false, error: "The reference must be text." };
    reference = input.reference.trim() || null;
    if (reference && reference.length > REFERENCE_MAX) return { ok: false, error: `Keep the reference to ${REFERENCE_MAX} characters.` };
  }
  return { ok: true, amountCents, method: input.method, receivedOn, reference };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isClientKey = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/**
 * The generated reference and replay key for an offline payment:
 * `offline_<uuid>`, the UUID the record sheet made when it opened. Throws on
 * anything that is not a UUID, so a caller cannot key a payment on free text.
 */
export function offlineIntentId(clientKey: string): string {
  if (!isClientKey(clientKey)) throw new Error("The client key must be a UUID.");
  return `offline_${clientKey.toLowerCase()}`;
}

/**
 * Whether a transaction was received outside the app: `method` set to an
 * offline method, or (rows from before the method field) a `manual_` or
 * `offline_` generated reference.
 */
export function isOfflinePayment(p: { method?: unknown; stripe_payment_intent_id?: unknown }): boolean {
  if (p.method != null && p.method !== "" && p.method !== "online") return true;
  const ref = String(p.stripe_payment_intent_id ?? "");
  return ref.startsWith("manual_") || ref.startsWith("offline_");
}

/** The method a row reads as: an offline row from before the field is `other`; anything else unknown is `online`. */
export function methodOf(p: { method?: unknown; stripe_payment_intent_id?: unknown }): PaymentMethod {
  if (isOfflineMethod(p.method)) return p.method;
  return isOfflinePayment(p) ? "other" : "online";
}

/**
 * What an offline payment paid, for its description and ledger sentence:
 * "March dues", "March dues and Roof assessment", "3 charges"; null for credit
 * only. Lines that share a title (a plan payment's fund parts, "Payment plan 1
 * of 6" twice) read once (7.3 walk).
 */
export function describePaidCharges(titles: readonly string[]): string | null {
  if (!titles.length) return null;
  const names = [...new Set(titles)];
  if (names.length === 1) return names[0]!;
  if (titles.length === 2) return `${names[0]} and ${names[1]}`;
  return `${titles.length} charges`;
}
