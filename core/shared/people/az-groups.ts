// A–Z lookup lists (docs/plan-ux-rollout.md 2.9 "Member management": "a sticky
// search, then an A–Z grouped list"). Pure, so members, units and the manager
// directory group and search the same way.

export interface AzGroup<T> {
  /** "A" to "Z", or "#" for a key that starts with anything else. */
  letter: string;
  rows: T[];
}

const fold = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();

/** The letter a sort key files under. */
export function azLetter(key: unknown): string {
  const c = fold(key).charAt(0).toUpperCase();
  return c >= "A" && c <= "Z" ? c : "#";
}

/**
 * Rows grouped by the first letter of `keyOf` (a person's last name, a unit's
 * number), letters in order with "#" last, rows in order of their key inside a
 * letter (numbers in natural order: "2" before "10").
 */
export function azGroups<T>(rows: readonly T[], keyOf: (r: T) => unknown): AzGroup<T>[] {
  const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const sorted = [...rows].sort((a, b) => coll.compare(fold(keyOf(a)), fold(keyOf(b))));
  const by = new Map<string, T[]>();
  for (const r of sorted) {
    const l = azLetter(keyOf(r));
    const list = by.get(l);
    if (list) list.push(r);
    else by.set(l, [r]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === "#" ? 1 : b === "#" ? -1 : a.localeCompare(b)))
    .map(([letter, rows]) => ({ letter, rows }));
}

/**
 * Every word of the query appears somewhere in the row's fields (name, unit,
 * email, phone digits), accents and case ignored. An empty query matches all.
 */
export function matchesQuery(query: string, fields: readonly unknown[]): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.map(fold).join(" ");
  const digits = hay.replace(/\D/g, "");
  return words.every((w) => hay.includes(w) || (/^\d{3,}$/.test(w.replace(/\D/g, "")) && digits.includes(w.replace(/\D/g, ""))));
}
