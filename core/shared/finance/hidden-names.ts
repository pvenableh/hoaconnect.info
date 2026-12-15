/**
 * Names an owner may not be shown, found inside free text (docs/plan-finance-dashboard.md §4).
 *
 * An expense's title is typed by a person, so hiding the vendor column is not
 * enough: "Acme Roofing flashing" and "Refund to Jane Doe" name who was paid.
 * One pattern finds the names whatever their case, spacing or punctuation, as
 * whole words, with or without a trailing "LLC" or "Inc.". Pure.
 */
const LEGAL = new Set(["llc", "inc", "incorporated", "co", "company", "corp", "corporation", "ltd", "lp", "llp", "pllc", "pa"]);

const wordsOf = (s: string | null | undefined): string[] => String(s ?? "").match(/[\p{L}\p{N}]+/gu) ?? [];

const phrase = (words: readonly string[]) => words.join("[^\\p{L}\\p{N}]+");

/** A pattern that finds any of `names` in a text (global, so it can also replace), or null when there is nothing to find. */
export function namesPattern(names: Iterable<string | null | undefined>): RegExp | null {
  const found = new Set<string>();
  for (const name of names) {
    const words = wordsOf(name);
    const core = [...words];
    while (core.length > 1 && LEGAL.has(core[core.length - 1]!.toLowerCase())) core.pop();
    // Longest first below, so "Acme Roofing LLC" goes whole before "Acme Roofing".
    for (const w of [words, core]) if (w.join("").length >= 3) found.add(phrase(w));
  }
  if (!found.size) return null;
  const any = [...found].sort((a, b) => b.length - a.length).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, "giu");
}

/** Does `text` hold one of the pattern's names? (A global RegExp keeps its place between calls; this does not.) */
export function namesOne(text: string | null | undefined, pattern: RegExp | null): boolean {
  if (!pattern || !text) return false;
  pattern.lastIndex = 0;
  return pattern.test(text);
}

/** People's names as typed or filed: "Jane Doe" and "Doe, Jane". A single word is left out: it is too often an ordinary one. */
export function peoplePattern(fullNames: Iterable<string>): RegExp | null {
  const all: string[] = [];
  for (const n of fullNames) {
    const w = wordsOf(n);
    if (w.length < 2) continue;
    all.push(w.join(" "), [w[w.length - 1], ...w.slice(0, -1)].join(" "));
  }
  return namesPattern(all);
}
