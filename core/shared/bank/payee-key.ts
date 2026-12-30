/**
 * The payee key (docs/spec-bank-learner.md §2): one comparable form for every
 * way a bank writes the same merchant, so the learner can count answers per
 * payee. Pure.
 *
 * - Built on `payeeOf`/`nameKey` (payment-names.ts), which do not change:
 *   `payment_names.key` is built on them.
 * - `nameKey(payeeLabel(row)) === payeeKey(row)` holds by construction.
 * - "" when the row names no one: such a row gets no memory and no pack.
 * - Zelle, Venmo, Cash App and "payment to" rows are keyed but marked
 *   `rail: "person"`: never pack-matched, never sent to a model.
 */
import { nameKey, payeeOf } from "./payment-names";

export const MAX_PAYEE_KEY = 120;

/** Processor prefixes that hide the merchant, stripped from the front only. A list meant to grow. */
const PROCESSOR_PREFIXES: ReadonlyArray<readonly string[]> = [
  ["bill", "pay"],
  ["debit", "purchase"],
  ["sq"],
  ["tst"],
  ["paypal"],
  ["stripe"],
  ["sp"],
  ["in"],
  ["py"],
  ["cke"],
  ["ach"],
  ["pos"],
  ["checkcard"],
  ["recurring"],
];

const STATES = new Set(
  (
    "al ak az ar ca co ct de dc fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va " +
    "wa wv wi wy pr"
  ).split(" "),
);

/** Cities that trail a card merchant's name. A list meant to grow; multi-word cities are written with spaces. */
const CITIES = new Set([
  "springfield", "shelbyville", "riverton", "fairview", "franklin", "greenville", "madison", "clinton", "salem", "georgetown",
  "arlington", "ashland", "burlington", "chester", "dayton", "dover", "jackson", "lexington", "milton", "newport", "oxford",
  "portland", "richmond", "jacksonville", "orlando", "tampa", "miami", "atlanta", "charlotte", "raleigh", "nashville", "austin",
  "dallas", "houston", "phoenix", "denver", "chicago", "boston", "seattle", "columbus", "indianapolis", "san diego",
  "san jose", "san antonio", "los angeles", "las vegas", "new york", "st louis", "saint louis", "kansas city", "salt lake city",
]);
const MAX_CITY_WORDS = 3;

/** Trailing words that are never the payee. */
const TAIL_WORDS = new Set(["inc", "llc", "co", "corp", "www", "com"]);

/** Rails that pay a person: keyed, never pack-matched, never sent to a model. */
const PERSON_RAIL = /\b(?:zelle|venmo|cash\s?app)\b|\b(?:payment|transfer)\s+(?:#?\d+\s+)?(?:to|from)\b/i;

export interface PayeeKeyInput {
  name?: string | null;
  merchant?: string | null;
}

export interface Payee {
  /** The comparable form; "" when the row names no one. */
  key: string;
  /** The cleaned display form, for the queue; "" with the key. */
  label: string;
  /** "person" for Zelle, Venmo, Cash App and "payment to" rows. */
  rail: "person" | null;
}

const lower = (t: string) => t.toLowerCase();
const isState = (t: string) => STATES.has(lower(t));

/** Rule 1: split on - _ / : # * and on a dot between letters. */
function split(who: string): string[] {
  return who
    .replace(/[-_/:#*]/g, " ")
    .replace(/(?<=\p{L})\.(?=\p{L})/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Rule 2: listed processor prefixes, from the front only; an unknown first word stays. */
function stripPrefixes(tokens: string[]): string[] {
  const out = [...tokens];
  for (;;) {
    const hit = PROCESSOR_PREFIXES.find((p) => p.length <= out.length && p.every((w, i) => lower(out[i]!) === w));
    if (!hit) return out;
    out.splice(0, hit.length);
  }
}

/** Rule 3: ids. Unglue first ("lawn0042" → "lawn", "1203TO" → "TO"), then drop what is mostly digits. */
function dropIds(tokens: string[]): string[] {
  return tokens
    .map((t) => {
      const tail = /^(\p{L}{2,})\d{2,}$/u.exec(t);
      if (tail) return tail[1]!;
      const head = /^(?:\d{4}|\d{6})(\p{L}{2,})$/u.exec(t);
      return head ? head[1]! : t;
    })
    .filter((t) => {
      const digits = (t.match(/\d/g) ?? []).length;
      return digits < 3 && digits / t.length < 0.3;
    });
}

/** How many trailing tokens a city (and a state glued to it) covers; 0 when none. */
function cityTail(tokens: string[]): number {
  for (let n = Math.min(MAX_CITY_WORDS, tokens.length - 1); n >= 1; n--) {
    const words = tokens.slice(-n).map(lower);
    if (CITIES.has(words.join(" "))) return n;
    // A state glued to the city before it: "SHELBYVILLEIL".
    const last = words[n - 1]!;
    if (last.length > 4 && STATES.has(last.slice(-2)) && CITIES.has([...words.slice(0, -1), last.slice(0, -2)].join(" "))) return n;
  }
  return 0;
}

/** Rule 4: the tail, repeating; never a step that would leave the key empty. */
function dropTail(tokens: string[]): string[] {
  const out = [...tokens];
  for (;;) {
    if (out.length < 2) return out;
    const last = lower(out[out.length - 1]!);
    const city = cityTail(out);
    const n = city || (isState(last) || TAIL_WORDS.has(last) || last.length === 1 ? 1 : 0);
    if (!n) return out;
    const kept = out.slice(0, -n);
    if (!nameKey(kept.join(" "))) return out;
    out.splice(-n, n);
  }
}

const ACH_NAME = /\bORIG CO NAME:\s*/i;
/**
 * Where the company's name ends in an ACH description. Statements drop or
 * reorder the labels after it ("Orig Desc Date:", "Desc Entry Descr:", "Ind
 * Name:"), and each shape once made its own payee.
 */
const ACH_END = /\s(?:ORIG(?=\s|$)|DESC\b|CO ENTRY\b|ENTRY DESCR|SEC:|TRACE#|EED:|IND(?=\s+(?:ID|NAME|IND)\b|\s*$))/i;

/** An ACH description cut back to its company name; anything else as it is. */
function achName(text: string): string {
  const found = ACH_NAME.exec(text);
  if (!found) return text;
  const rest = text.slice(found.index + found[0].length).replace(/\s+/g, " ");
  const end = rest.search(ACH_END);
  return `ORIG CO NAME:${end > 0 ? rest.slice(0, end) : rest}`;
}

/** The label of one description, before falling back to the merchant field. */
function labelOf(text: string | null | undefined): string {
  const who = payeeOf(text && achName(text));
  if (!who) return "";
  const tokens = dropTail(dropIds(stripPrefixes(split(who))));
  let label = tokens.join(" ");
  // Cut so the key fits, at a word when it can.
  while (nameKey(label).length > MAX_PAYEE_KEY) {
    const cut = label.lastIndexOf(" ");
    label = cut > 0 ? label.slice(0, cut) : label.slice(0, -1);
  }
  return nameKey(label) ? label : "";
}

/** The row's payee: the bank's name, else its merchant field. */
export function payeeOfRow(row: PayeeKeyInput): Payee {
  for (const text of [row.name, row.merchant]) {
    const label = labelOf(text);
    if (label) return { key: nameKey(label), label, rail: PERSON_RAIL.test(String(text)) ? "person" : null };
  }
  return { key: "", label: "", rail: null };
}

/**
 * A stored row's payee key. An ACH row is read again from its words, so rows
 * saved before `achName` group and remember with the rest.
 */
export function storedPayeeKey(row: PayeeKeyInput & { payee_key?: unknown }): string {
  const stored = row.payee_key ? String(row.payee_key) : "";
  if (stored && !ACH_NAME.test(String(row.name ?? ""))) return stored;
  return payeeKey(row) || stored;
}

/** The comparable payee of a bank row; "" when it names no one. */
export const payeeKey = (row: PayeeKeyInput): string => payeeOfRow(row).key;

/** The cleaned display form of a bank row's payee; "" when it names no one. */
export const payeeLabel = (row: PayeeKeyInput): string => payeeOfRow(row).label;
