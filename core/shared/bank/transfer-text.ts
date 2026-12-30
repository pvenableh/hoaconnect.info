/**
 * What a bank's own words say about a transfer between accounts
 * (docs/spec-bank-history-import.md F11). Both sides of a Chase transfer carry
 * the same transaction number and name the other account's last four. Pure.
 */
import { payeeOfRow } from "./payee-key";

const TRANSFER = /^online\s+transfer\s+(to|from)\s+[a-z]+\s*\.{2,}\s*(\d{4})\s+transaction\s*#\s*:?\s*(\d+)/i;

/** "Online Transfer to MMA ...2222 transaction#: 20000000001 03/05" */
export function transferTextOf(name: string | null | undefined): { direction: "to" | "from"; last4: string; ref: string } | null {
  const m = TRANSFER.exec(String(name ?? "").trim());
  return m ? { direction: m[1]!.toLowerCase() as "to" | "from", last4: m[2]!, ref: m[3]! } : null;
}

/** Zelle and its like pay a person, whatever the bank calls it. */
const PERSON_APP = /\b(?:zelle|venmo|cash\s?app)\b/i;
const SAYS_TRANSFER = /\b(?:transfer|xfer|trf|tfr)\b/i;

/**
 * Whether a row may be half of a transfer between the community's accounts.
 * One that names who it paid, or who paid it, is not, unless the bank calls it
 * a transfer (in its words, or in the feed's category): two $700 bill payments
 * once paired with two $700 check deposits.
 */
export function mayBeTransfer(row: { name?: string | null; merchant?: string | null; category_hint?: string | null }): boolean {
  const name = String(row.name ?? "");
  if (PERSON_APP.test(name)) return false;
  return SAYS_TRANSFER.test(name) || /^transfer/i.test(String(row.category_hint ?? "")) || !payeeOfRow(row).key;
}
