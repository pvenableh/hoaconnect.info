/**
 * Phone numbers for the phone line (docs/spec-phone-line.md §3). US and Canada
 * only. Pure.
 */

/**
 * Area codes that look domestic but bill as international or premium. 787, 939
 * and 340 (Puerto Rico, US Virgin Islands) are billed as domestic and stay out.
 */
export const BLOCKED_AREA_CODES: ReadonlySet<string> = new Set([
  "242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721",
  "758", "767", "784", "809", "829", "849", "868", "869", "876", "900", "976",
]);

/**
 * Strip everything but digits and a leading `+`. Ten digits become `+1…`,
 * eleven starting with 1 become `+…`; anything else is null.
 */
export function toE164(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) {
    // An explicit plus must already be a whole North American number.
    return digits.length === 11 && digits.startsWith("1") ? `+${digits}` : null;
  }
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** A number we are willing to dial or buy: `+1`, a real area code, not on the blocked list. */
export function isDialableNumber(e164: string | null | undefined): boolean {
  if (typeof e164 !== "string") return false;
  const m = /^\+1([2-9]\d{2})[2-9]\d{6}$/.exec(e164);
  return m !== null && !BLOCKED_AREA_CODES.has(m[1]!);
}

/** `(555) 123-4567` for +1 numbers, the value as it is for others, "Unknown caller" otherwise. */
export function formatPhone(e164: string | null | undefined): string {
  if (typeof e164 !== "string" || !/^\+[1-9]\d{7,14}$/.test(e164)) return "Unknown caller";
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

/** Twilio's `From` as a number we may show to the person rung: a valid E.164 or null. */
export function callerIdFrom(from: string | null | undefined): string | null {
  return typeof from === "string" && /^\+[1-9]\d{7,14}$/.test(from) ? from : null;
}
