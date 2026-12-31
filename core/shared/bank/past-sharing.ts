/**
 * Sharing a past year with owners by month (docs/spec-finance-year-parts.md
 * §3.5, §4): which months are ready, and the words. A shared range is
 * consecutive months from the year's first month with a past bank row; which
 * months are shared is `lockedMonthsOf` (finance/month-sources.ts). A month
 * with rows not labelled may be shared, with a warning; such a row may then be
 * labelled once (docs/plan-past-years-shared-unlabelled.md).
 *
 * Pure: no Directus, no clock.
 */
import { monthName } from "../finance/month-totals";
import { monthsCovered, shiftMonth } from "../finance/month-sources";
import { monthProof, type PastStatement } from "./past-summary";
import { rowState } from "./row-lines";

/** "February". */
export const monthWord = (month: string): string => monthName(month).split(" ")[0]!;

/** "January 2027", "January to March 2027", "November 2026 to February 2027". */
export function monthSpan(first: string, last: string): string {
  if (first === last) return monthName(first);
  return `${first.slice(0, 4) === last.slice(0, 4) ? monthWord(first) : monthName(first)} to ${monthName(last)}`;
}

/** "October 2026 and January to March 2027": each run of consecutive months. */
export function monthSpans(months: readonly string[]): string {
  const runs: Array<[string, string]> = [];
  for (const m of [...new Set(months)].sort()) {
    const last = runs.at(-1);
    if (last && shiftMonth(last[1], 1) === m) last[1] = m;
    else runs.push([m, m]);
  }
  const words = runs.map(([a, b]) => monthSpan(a, b));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "");
}

/** Why a write to these shared months is refused (409 `month_shared`). */
export function monthSharedText(months: readonly string[]): string {
  return new Set(months).size > 1
    ? `${monthSpans(months)} are shared with owners, so they are read only. Shorten the sharing to change them.`
    : `${monthSpans(months)} is shared with owners, so it is read only. Shorten the sharing to change it.`;
}

/** What owners see of the year, for the board. `months`: the year's months before the books' start; `seen`: the ones owners see. */
export function sharedStateWords(year: number, months: readonly string[], seen: readonly string[], wholeYear = false): string {
  if (wholeYear) return `Owners see all of ${year}.`;
  if (!seen.length) return `Not shared. Owners do not see any of ${year}.`;
  const span = `Owners see ${monthSpan(seen[0]!, seen.at(-1)!)}`;
  if (seen.at(-1)! < months.at(-1)!) return `${span}.`;
  return months.length < 12 ? `${span}, every month before your books start.` : `Owners see all of ${year}.`;
}

/** Said before sharing a month with rows not labelled; it stops nothing. "March has 4 rows not labelled yet. …" */
export const openRowsText = (month: string, n: number): string =>
  `${monthWord(month)} has ${n} ${n === 1 ? "row" : "rows"} not labelled yet. Owners see ${n === 1 ? "it" : "them"} as Not yet labelled.`;

/**
 * Who labelled a row in a shared month after it was shared, and when: its
 * newest confirmed line stamped after `sharedAt`; null with none. Sharing
 * again or changing what owners see moves `sharedAt`.
 */
export function labelledAfterSharing(lines: ReadonlyArray<{ by: string | null; at: string | null | undefined }>, sharedAt: unknown): { by: string; at: string } | null {
  if (!sharedAt) return null;
  const since = Date.parse(String(sharedAt));
  const later = lines.filter((l): l is { by: string; at: string } => !!l.by && !!l.at && Date.parse(l.at) > since).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return later.at(-1) ?? null;
}

export type ShareReason = "month_not_ended" | "does_not_add_up";

export interface ShareMonth {
  month: string;
  /** "March 2027". */
  label: string;
  /** Null when the month is ready. */
  reason: ShareReason | null;
  problem: string | null;
  /** Rows not fully labelled. */
  openRows: number;
  /** Said before sharing; they stop nothing. */
  warnings: string[];
}

export interface ShareFacts {
  /** The year's months before the books' start (`monthsOfYear`). */
  months: readonly string[];
  /** The community's calendar day. */
  today: string;
  /** Every past bank row, whatever year: a statement's proof reads across years. */
  rows: ReadonlyArray<{ accountId: string | null; date: string; cents: number; lines: ReadonlyArray<{ cents: number; kind: string; confirmed: boolean }> }>;
  statements: readonly PastStatement[];
  accounts: ReadonlyArray<{ id: string; label: string }>;
}

/** Each month from the first with a past bank row, and whether it is ready to share. Empty when the year has no row. */
export function shareMonthsOf(f: ShareFacts): ShareMonth[] {
  const inYear = new Set(f.months);
  const first = f.rows.map((r) => r.date.slice(0, 7)).filter((m) => inYear.has(m)).sort()[0];
  if (!first) return [];
  const accounts = f.accounts.flatMap((a) => {
    const rows = f.rows.filter((r) => r.accountId === a.id);
    const statements = f.statements.filter((s) => s.accountId === a.id);
    const known = [...rows.map((r) => r.date.slice(0, 7)), ...statements.flatMap(monthsCovered)];
    return known.some((m) => inYear.has(m)) ? [{ label: a.label, rows, statements, since: [...known].sort()[0]! }] : [];
  });
  return f.months.filter((m) => m >= first).map((month) => {
    const label = monthName(month);
    const open = f.rows.filter((r) => r.date.startsWith(month) && rowState(r.lines.map((l) => ({ amountCents: l.cents, kind: l.kind, confirmed: l.confirmed })), r.cents) !== "labelled").length;
    const proofs = accounts.map((a) => ({ ...a, proof: monthProof(month, a.statements, a.rows) }));
    const off = proofs.filter((a) => a.proof === "does_not_add_up").map((a) => a.label);
    const [reason, problem]: [ShareReason | null, string | null] = month >= f.today.slice(0, 7)
      ? ["month_not_ended", `${label} has not ended.`]
      : off.length
        ? ["does_not_add_up", `${label}: the statement for ${off.join(" and ")} does not add up.`]
        : [null, null];
    return {
      month, label, reason, problem, openRows: open,
      warnings: [
        ...(open ? [openRowsText(month, open)] : []),
        ...proofs.filter((a) => a.proof === "not_proved" && month >= a.since).map((a) => `No statement covers ${monthWord(month)} for ${a.label}.`),
      ],
    };
  });
}

/**
 * The months the board may pick as the last one owners see: from the first with
 * records to the first that is not ready, which cannot be picked. A month
 * before the present end can always be picked, to shorten.
 */
export function shareChoicesOf(months: readonly ShareMonth[], sharedThrough: string | null): Array<ShareMonth & { canPick: boolean }> {
  const stop = months.find((m) => m.problem)?.month ?? null;
  return months
    .filter((m) => !stop || m.month <= stop || (!!sharedThrough && m.month <= sharedThrough))
    .map((m) => ({ ...m, canPick: !stop || m.month < stop || (!!sharedThrough && m.month < sharedThrough) }));
}
