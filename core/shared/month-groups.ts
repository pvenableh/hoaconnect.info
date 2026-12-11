/**
 * Group dated rows by calendar month, for the phone's grouped lists
 * (docs/plan-ux-rollout.md W1.1 payment history, W1.6 meetings).
 *
 * The rows keep their order inside a month and the months come in the order
 * their first row appears, so the caller sorts once (newest first for a
 * history, soonest first for a calendar). A row with no readable date goes in
 * one trailing group labelled `undatedLabel`.
 */
export interface MonthGroup<T> {
  /** `YYYY-MM`, or `""` for the undated group. */
  key: string;
  /** "December 2026"; the year is left out for `currentYear` when asked. */
  label: string;
  items: T[];
}

export interface MonthGroupOptions {
  /** Drop the year from months in this year ("December" rather than "December 2026"). */
  currentYear?: number;
  undatedLabel?: string;
}

/** `YYYY-MM` of a date string or Date, read as written for a bare `YYYY-MM-DD` day. */
export function monthKeyOf(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    // A calendar day ("2026-12-01") is that day wherever the reader is;
    // `new Date` would read it as UTC midnight and move it a month back in the west.
    const day = /^(\d{4})-(\d{2})-\d{2}$/.exec(value);
    if (day) return `${day[1]}-${day[2]}`;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(key: string, currentYear?: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y!, (m ?? 1) - 1, 1);
  return d.toLocaleDateString("en-US", y === currentYear ? { month: "long" } : { month: "long", year: "numeric" });
}

export function groupByMonth<T>(
  rows: readonly T[],
  dateOf: (row: T) => string | Date | null | undefined,
  opts: MonthGroupOptions = {},
): MonthGroup<T>[] {
  const groups = new Map<string, MonthGroup<T>>();
  let undated: MonthGroup<T> | null = null;
  for (const row of rows) {
    const key = monthKeyOf(dateOf(row));
    if (!key) {
      undated ??= { key: "", label: opts.undatedLabel ?? "No date", items: [] };
      undated.items.push(row);
      continue;
    }
    let g = groups.get(key);
    if (!g) {
      g = { key, label: monthLabel(key, opts.currentYear), items: [] };
      groups.set(key, g);
    }
    g.items.push(row);
  }
  const out = [...groups.values()];
  if (undated) out.push(undated);
  return out;
}
