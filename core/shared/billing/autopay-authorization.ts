/**
 * The words an owner agrees to when turning on autopay (12 CFR 1005.10(b): a
 * writing the owner authenticates, of which they keep a copy). The route
 * stores this exact text with `autopay_authorized_at` and emails it back.
 * Plain wording; the 10-day notice of a changed amount is promised in it
 * (1005.10(d)(1)), and we offer no "range" option.
 */
import type { AutopayScope } from "./autopay";

export interface AuthorizationInput {
  orgName: string;
  scope: AutopayScope;
  /** Dollars; null or 0 = no ceiling. */
  ceiling?: number | null;
  /** "Visa ending 4242", "Chase bank account ending 6789". */
  methodLabel: string;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export function autopayAuthorizationText(i: AuthorizationInput): string {
  const what = i.scope === "all" ? "everything I owe, including assessments and fees," : "my monthly dues and the late fees on them";
  const ceiling =
    i.ceiling && i.ceiling > 0
      ? ` If a charge would be more than ${usd(i.ceiling)}, ${i.orgName} will not charge it and will tell me.`
      : "";
  return [
    `I authorize ${i.orgName} to charge my ${i.methodLabel} for ${what} on each charge's due date.`,
    `Any payment fee shown to me when I paid online applies to these charges too.${ceiling}`,
    `${i.orgName} will send me written notice of the amount and date at least 10 days before the first charge, and again before any charge that differs in amount from the previous one, plus a reminder 3 days before every charge.`,
    `If a charge fails, ${i.orgName} will try once more 3 days later, then stop and tell me.`,
    `I can turn autopay off at any time.`,
  ].join(" ");
}
