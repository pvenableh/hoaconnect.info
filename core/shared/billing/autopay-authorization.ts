/**
 * The words an owner agrees to when turning on autopay (12 CFR 1005.10(b): a
 * writing the owner authenticates, of which they keep a copy). The route
 * stores this exact text with `autopay_authorized_at` and emails it back.
 * Plain wording; the 10-day notice of a changed amount is promised in it
 * (1005.10(d)(1)), and we offer no "range" option.
 */
import type { AutopayScope } from "./autopay";

/** Stored with each authorization; moves whenever the words below change. */
export const AUTHORIZATION_TEXT_VERSION = "2";

export interface AuthorizationInput {
  orgName: string;
  scope: AutopayScope;
  /** Dollars; null or 0 = no ceiling. */
  ceiling?: number | null;
  /** "Visa ending 4242", "Chase bank account ending 6789". */
  methodLabel: string;
}

const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

const CARD_BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };

/** The method as the agreement names it: "Visa card ending 4242", "Chase bank account ending 6789". */
export function authorizationMethodLabel(m: { type?: string | null; brand?: string | null; last4?: string | null }): string {
  const brand = (m.brand ?? "").trim();
  let what: string;
  if (m.type === "us_bank_account") what = !brand ? "bank account" : /bank/i.test(brand) ? `${brand} account` : `${brand} bank account`;
  else what = CARD_BRANDS[brand.toLowerCase()] ? `${CARD_BRANDS[brand.toLowerCase()]} card` : "card";
  return `${what} ending ${m.last4 ?? "????"}`;
}

export function autopayAuthorizationText(i: AuthorizationInput): string {
  // "any interest": dues autopay takes the interest on those dues once a community charges it (desk spec §19).
  const what = i.scope === "all" ? "everything I owe, including assessments, fees and any interest," : "my monthly dues, with any late fees and interest on them,";
  const ceiling =
    i.ceiling && i.ceiling > 0
      ? ` If autopay in a calendar month would be more than ${usd(i.ceiling)}, ${i.orgName} will not charge it and will tell me.`
      : "";
  return [
    `I authorize ${i.orgName} to charge my ${i.methodLabel} for ${what} on each charge's due date.`,
    `Any payment fee shown to me when I paid online applies to these charges too.${ceiling}`,
    `${i.orgName} will send me written notice of the amount and date at least 10 days before the first charge, and again before any charge that differs in amount from the previous one, plus a reminder 3 days before every charge.`,
    `If a charge fails, ${i.orgName} will try once more 3 days later, then stop and tell me.`,
    `I can turn autopay off at any time.`,
  ].join(" ");
}
