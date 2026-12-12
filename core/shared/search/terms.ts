/**
 * How guided search reads a typed query (docs/plan-ai-access.md §3.4).
 *
 * `askTerms` does the splitting and drops stopwords. On top of it: question
 * filler ("what do the rules say about…") is dropped, a small HOA synonym table
 * widens a term, every term must hit some field, and a hit ranks exact over
 * prefix over contains, with a lift for recent rows.
 *
 * Pure: no Directus, no H3, no clock (callers pass `now`).
 */
import { askTerms } from "../ai/ask";

export const SYNONYMS: readonly (readonly string[])[] = [
  ["dues", "assessment", "assessments", "fee", "fees"],
  ["pet", "pets", "animal", "animals", "dog", "dogs"],
  ["rental", "rentals", "rent", "renting", "lease", "leasing", "tenant", "tenants"],
  ["parking", "park", "vehicle", "vehicles", "car", "cars"],
  ["payment", "payments", "paid", "pay", "bill", "bills", "invoice", "invoices"],
];

/** Words that shape a question and name nothing to find. */
const FILLER = new Set(
  (
    "about am allowed any anyone association community could find get give have hoa know last latest me much many " +
    "need new next our please policy recent rule rules say said says see should show tell there upcoming unit want would " +
    "allow if not no " +
    // Words that ask for wording or a time frame, not for a record (P7's question set).
    "compare decided describe explain happen happened lately recently summarise summarize summary"
  ).split(" "),
);

/** The words worth finding. Falls back to every word, then the text itself, so a query is never emptied. */
export function searchTerms(q: string): string[] {
  const all = askTerms(q);
  // askTerms drops one-character words; a unit or section number is one.
  const digits = String(q ?? "").match(/(?<![\p{L}\p{N}])\p{N}(?![\p{L}\p{N}])/gu) ?? [];
  const content = all.filter((w) => !FILLER.has(w));
  const named = [...content, ...digits];
  const terms = [...new Set(named.length ? named : all)];
  if (terms.length) return terms.slice(0, 8);
  const raw = String(q ?? "").trim().toLowerCase();
  return raw ? [raw] : [];
}

const singular = (t: string) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);

/** What else a term may be written as: its synonyms (the typed term, singular, first). */
export function termVariants(term: string): string[] {
  const group = SYNONYMS.find((g) => g.includes(term) || g.includes(singular(term))) ?? [];
  return [...new Set([singular(term), ...group])];
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well one term is in a text: 3 a whole word, 2 the start of a word, 1
 * inside one, 0 not there. A synonym counts only as a whole word (or its
 * plural), so "car" does not find "card".
 */
export function termScore(text: string | null | undefined, term: string): 0 | 1 | 2 | 3 {
  const hay = String(text ?? "").toLowerCase();
  if (!hay || !term) return 0;
  const list = words(hay);
  const own = singular(term);
  if (list.some((w) => w === term || w === own || w === `${own}s`)) return 3;
  const synonym = termVariants(term).some((v) => list.some((w) => w === v || w === `${v}s`));
  // A short word starts too much ("owe" begins "Owen"): only a longer one counts as a start.
  if (own.length >= 4 && list.some((w) => w.startsWith(own))) return 2;
  if (synonym) return 2;
  return hay.includes(own) ? 1 : 0;
}

/** The share of terms the text holds as a word or the start of one (not buried inside another), 0 to 1. */
export function coverage(text: string | null | undefined, terms: readonly string[]): number {
  if (!terms.length) return 0;
  return terms.filter((t) => termScore(text, t) >= 2).length / terms.length;
}

/** 0 to 0.9: newer rows win ties, and never outrank a better match. */
export function recencyLift(date: string | null | undefined, now: Date): number {
  const at = Date.parse(String(date ?? ""));
  if (!Number.isFinite(at)) return 0;
  const days = Math.abs(now.getTime() - at) / 86_400_000;
  return 0.9 * Math.max(0, 1 - days / 365);
}

/** A record's rank, or null unless every term hits one of its fields. */
export function scoreFields(
  fields: readonly (string | null | undefined)[],
  terms: readonly string[],
  opts: { date?: string | null; now?: Date } = {},
): number | null {
  if (!terms.length) return null;
  let total = 0;
  for (const term of terms) {
    const best = Math.max(0, ...fields.map((f) => termScore(f, term)));
    if (!best) return null;
    total += best;
  }
  // The whole query as a field, or as its start, beats the same words scattered.
  const phrase = terms.join(" ");
  const flat = fields.map((f) => words(String(f ?? "")).join(" "));
  if (flat.includes(phrase)) total += 10;
  else if (flat.some((f) => f.startsWith(phrase))) total += 5;
  return total + recencyLift(opts.date, opts.now ?? new Date());
}

/** Stored HTML or markdown as plain text, for matching and quoting. */
export function plainText(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr)>|<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** A verbatim slice around the first term found, cut at word edges. Nothing is rephrased. */
export function excerpt(value: string | null | undefined, terms: readonly string[], length = 220): string {
  const text = plainText(value);
  if (text.length <= length) return text;
  const lower = text.toLowerCase();
  const hits = terms.flatMap(termVariants).map((v) => lower.indexOf(v)).filter((i) => i >= 0);
  const at = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, at - 70);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  let end = Math.min(text.length, start + length);
  if (end < text.length) end = text.lastIndexOf(" ", end) > start ? text.lastIndexOf(" ", end) : end;
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}
