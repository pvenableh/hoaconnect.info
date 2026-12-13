/**
 * The late-fee settings in force on each day (package 4.12), as
 * `interest_rate_history` keeps the rate: `hoa_organizations.late_fee_history`
 * is `[{ from: "YYYY-MM-DD", enabled, kind, amount, percent, repeat, cap,
 * graceDays }]`. PATCH /api/org/money/collection-rules appends an entry from
 * today when a setting changes (a second change the same day replaces that
 * day's); books rule 18 checks each late fee against the entry of its day.
 *
 * Unlike the interest rate (0 before its first change), late fees had settings
 * before the history began: the first entry covers every earlier day, and a
 * community with no history reads its settings now. Pure.
 */
import { lateFeeSettingsOf, type LateFeeKind, type LateFeeSettings } from "./late-fee-defaults";

export interface LateFeeEntry extends LateFeeSettings {
  from: string;
}

const KINDS: readonly LateFeeKind[] = ["flat", "percent", "greater_of"];
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** `late_fee_history` as stored (an array, or JSON of one): valid entries, oldest first. */
export function lateFeeHistoryOf(raw: unknown): LateFeeEntry[] {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((r) => !!r && typeof r === "object" && /^\d{4}-\d{2}-\d{2}/.test(String((r as LateFeeEntry).from)))
    .map((r: any): LateFeeEntry => ({
      from: String(r.from).slice(0, 10),
      enabled: r.enabled === true,
      kind: KINDS.includes(r.kind) ? (r.kind as LateFeeKind) : "flat",
      amount: num(r.amount) ?? 0,
      percent: num(r.percent),
      repeat: r.repeat === "monthly" ? ("monthly" as const) : ("once" as const),
      cap: num(r.cap) != null && num(r.cap)! > 0 ? num(r.cap) : null,
      graceDays: num(r.graceDays) ?? 0,
    }))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** The settings on `day`: the last entry from on or before it; the first entry before any; `now` with no history. */
export function lateFeeSettingsOn(day: string, history: readonly LateFeeEntry[], now: LateFeeSettings): LateFeeSettings {
  if (!history.length) return now;
  let on: LateFeeEntry = history[0]!;
  for (const h of history) {
    if (h.from <= day.slice(0, 10)) on = h;
    else break;
  }
  const { from: _from, ...settings } = on;
  return settings;
}

/** The `from` of a first entry when nothing says when the community began. */
const EARLIEST = "2000-01-01";

const same = (a: LateFeeSettings, b: LateFeeSettings) =>
  a.enabled === b.enabled && a.kind === b.kind && a.amount === b.amount && a.percent === b.percent && a.repeat === b.repeat && a.cap === b.cap && a.graceDays === b.graceDays;

/**
 * `late_fee_history` after a save: an entry from `today` when the settings in
 * force changed. With no history yet, the settings before the save are kept
 * from `since` (the community's first day, else 2000-01-01), so fees posted
 * under them still read them. Null: nothing to write.
 */
export function nextLateFeeHistory(
  history: readonly LateFeeEntry[],
  before: LateFeeSettings,
  after: LateFeeSettings,
  today: string,
  since?: string | null,
): LateFeeEntry[] | null {
  const was = history.length ? lateFeeSettingsOn(today, history, before) : before;
  // No history yet: the settings before the save stand for every earlier day.
  const first = since && /^\d{4}-\d{2}-\d{2}/.test(since) ? since.slice(0, 10) : EARLIEST;
  const base: LateFeeEntry[] = history.length ? [...history] : first < today ? [{ from: first, ...before }] : [];
  if (same(was, after)) return null;
  return [...base.filter((h) => h.from !== today), { from: today, ...after }];
}

/** A community row's settings, for `nextLateFeeHistory` and the reader's fallback. */
export const lateFeeSettingsOfRow = (row: Record<string, unknown>): LateFeeSettings => lateFeeSettingsOf(row as never);
