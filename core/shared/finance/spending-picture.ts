/**
 * "Spending at a glance" on Finances: the period's spending by category as a
 * ring, with one sentence an owner can read. Pure; money is dollars, as the
 * Finances answer sends it.
 */

/** Money the board has not labelled yet: always its own slice, never the "biggest cost". */
const UNLABELLED = "not_labelled";
/** Categories named on the ring; the rest are one slice. */
const NAMED = 4;

export interface SpendingSlice {
  key: string;
  label: string;
  value: number;
  /** "49%", or "under 1%". */
  share: string;
  color: string;
}

export interface SpendingPicture {
  total: number;
  slices: SpendingSlice[];
  sentences: string[];
}

export function spendingPicture(
  byCategory: ReadonlyArray<{ category: string; label: string; total: number }>,
  money: (n: number) => string,
): SpendingPicture | null {
  const paid = byCategory.filter((c) => c.total > 0).sort((a, b) => b.total - a.total);
  const total = Math.round(paid.reduce((s, c) => s + c.total, 0) * 100) / 100;
  if (!total) return null;
  const share = (n: number) => {
    const p = Math.round((n / total) * 100);
    return p ? `${p}%` : "under 1%";
  };
  const slice = (key: string, label: string, value: number, color: string): SpendingSlice => ({ key, label, value, share: share(value), color });

  const labelled = paid.filter((c) => c.category !== UNLABELLED);
  // One category left over is named, not hidden behind "Everything else".
  const named = labelled.length <= NAMED + 1 ? labelled : labelled.slice(0, NAMED);
  const rest = labelled.slice(named.length);
  const slices = named.map((c, i) => slice(c.category, c.label, c.total, `var(--chart-${i + 1})`));
  if (rest.length) slices.push(slice("everything_else", "Everything else", Math.round(rest.reduce((s, c) => s + c.total, 0) * 100) / 100, "var(--chart-5)"));
  const open = paid.find((c) => c.category === UNLABELLED);
  if (open) slices.push(slice(UNLABELLED, open.label, open.total, "var(--theme-text-muted)"));

  const sentences: string[] = [];
  const top = labelled[0];
  if (top) {
    // "Other" is not a cost anyone can picture: name the biggest real category.
    const biggest = labelled.find((c) => c.category !== "other");
    if (biggest) sentences.push(`The biggest ${biggest === top ? "cost" : "named cost"} was ${biggest.label}: ${money(biggest.total)} of the ${money(total)} spent (${share(biggest.total)}).`);
  }
  if (open) sentences.push(`${money(open.total)} (${share(open.total)}) has not been labelled yet.`);
  return { total, slices, sentences };
}
