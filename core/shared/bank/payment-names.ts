/**
 * Names on payments (docs/spec-bank-accounts.md §12): the names a unit or a
 * vendor goes by at the bank, and which of them a bank row could be. Pure.
 *
 * - Suggestions only. A person confirms, and the unit or vendor is saved on the
 *   bank row itself, so renaming or ending a name never moves a past payment.
 * - A match is the WHOLE name. Never one shared word: "LLC" or "Florida" in
 *   common once filed payments under the wrong vendor.
 * - The parts of a description that change every time (Zelle references, ACH
 *   wrapping, dates, capitals, punctuation) are not part of the name.
 */

export const MAX_PAYMENT_NAME = 200;

/** The bank's letters that start a 12-character Zelle reference with no digit in it ("BACoowfxtkvg"). */
const ZELLE_BANK = /^(bac|wfc|usb|cti|ctz|cof|tdp|pnc|nav|hna|jpm)/i;

/** Words that say what a row is, not who it is with. */
const FILLER = new Set([
  "a", "ach", "atm", "bank", "card", "cash", "check", "checking", "chk", "co", "company", "corp", "corporation", "credit", "debit", "deposit", "fee",
  "fees", "general", "inc", "interest", "limited", "llc", "ltd", "mobile", "monthly", "of", "online", "payment", "purchase", "remote", "sav", "savings",
  "domestic", "id", "incoming", "mma", "money", "number", "outgoing", "ref", "reference", "service", "transaction", "the", "to", "from", "transfer", "wire", "withdrawal", "zelle",
]);

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/** "ALEXA STYLIANOU TDP020KUTLLC" → "ALEXA STYLIANOU". A lone word is a name, never a reference. */
function dropReference(name: string): string {
  const words = name.split(" ");
  while (words.length > 1) {
    const last = words[words.length - 1]!;
    const digits = /^#?\d{6,}$/.test(last);
    const coded = /^[a-z0-9]{12}$/i.test(last) && (/\d/.test(last) || (words.length > 2 && ZELLE_BANK.test(last)));
    if (!digits && !coded) break;
    words.pop();
  }
  return words.join(" ");
}

/**
 * Who a bank description is with, in the bank's own words: the name without
 * the wrapping. Null when it names nobody ("REMOTE ONLINE DEPOSIT #  1").
 */
export function payeeOf(description: string | null | undefined): string | null {
  const text = squeeze(String(description ?? ""));
  if (!text) return null;
  let name: string;
  const ach = /\bORIG CO NAME:\s*(.*?)\s*(?:ORIG ID:|DESC DATE:|CO ENTRY|SEC:|TRACE#|$)/i.exec(text);
  // A wire: the sender follows "B/O:" (by order of), then their address.
  const wire = /\bB\/O:\s*(?:\d+\/)?\s*(.+?)(?=\s*C\/O|\s+(?:REF:|ORG=|\d)|$)/i.exec(text);
  const zelle = /\bzelle\b.*?\b(?:from|to)\s+(.+)$/i.exec(text);
  const paid = /\b(?:payment|transfer|wire)\b(?:\s+#?\d+)?\s+(?:from|to)\s+(.+)$/i.exec(text);
  if (ach) name = ach[1]!;
  else if (wire) name = wire[1]!;
  else if (zelle) name = dropReference(squeeze(zelle[1]!.replace(/\bconf(?:irmation)?\s*#.*$/i, "")));
  else if (paid) name = paid[1]!.replace(/\s*\([^)]*#[^)]*\)\s*$/, "").replace(/\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/, "");
  else name = text;
  name = squeeze(name);
  return nameKeyOfClean(name) ? name.slice(0, MAX_PAYMENT_NAME) : null;
}

/** The comparable form of a name; "" when only filler is left. */
function nameKeyOfClean(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ'’.]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const telling = words.filter((w) => !FILLER.has(w) && !/^\d+$/.test(w)).join("");
  return telling.length >= 2 ? words.join(" ") : "";
}

/**
 * The key two names share when they are the same name: case, accents,
 * punctuation and the bank's wrapping aside. "" when it names nobody, and then
 * it can be neither saved nor matched. A pasted bank line gives the same key
 * as the name typed by hand.
 */
export function nameKey(name: string | null | undefined): string {
  const payee = payeeOf(name);
  return payee ? nameKeyOfClean(payee).slice(0, MAX_PAYMENT_NAME) : "";
}

export interface PaymentNameFacts {
  id: string;
  unit: string | null;
  vendor: string | null;
  name: string;
  key: string;
  /** YYYY-MM-DD, or null: not known, so any earlier day counts. */
  start_date: string | null;
  /** YYYY-MM-DD, the last day it was used; null: still used. */
  end_date: string | null;
}

/** Whether the name was in use on a day. Both ends count: a rename or a sale shares its day. */
export function nameInUse(n: Pick<PaymentNameFacts, "start_date" | "end_date">, day: string): boolean {
  return (!n.start_date || n.start_date.slice(0, 10) <= day) && (!n.end_date || day <= n.end_date.slice(0, 10));
}

export interface PartySuggestion {
  kind: "unit" | "vendor";
  id: string;
  /** The saved name that matched. */
  name: string;
}

/**
 * Every unit or vendor whose name, in use that day, is the one on the row. One
 * name can belong to several (an LLC with two units): all are offered and a
 * person picks.
 */
export function suggestParties(
  row: { name?: string | null; merchant?: string | null; date: string | null },
  names: readonly PaymentNameFacts[],
): PartySuggestion[] {
  const keys = new Set([nameKey(row.name), nameKey(row.merchant)].filter(Boolean));
  const day = String(row.date ?? "").slice(0, 10);
  if (!keys.size || !day) return [];
  const out = new Map<string, PartySuggestion>();
  for (const n of names) {
    if (!keys.has(n.key) || !nameInUse(n, day)) continue;
    const kind = n.unit ? "unit" : "vendor";
    const id = n.unit ?? n.vendor;
    if (id && !out.has(`${kind}:${id}`)) out.set(`${kind}:${id}`, { kind, id, name: n.name });
  }
  return [...out.values()];
}

/** A real calendar day written YYYY-MM-DD. */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
