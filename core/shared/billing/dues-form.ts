/**
 * The dues wizard's answers (docs/spec-payments-desk.md §4.2): the months a
 * first bill can be due, what each step still needs, and the group it sends.
 * Pure; dollars as typed, cents inside.
 */
import { toCsv } from "../export/csv";
import { longDay, usd } from "../money/opening";
import type { Cadence } from "./engine";
import { firstOfMonthDay } from "./dues-plan";
import type { CoOwnerSplit, SplitMethod } from "./split";
import type { GroupInput } from "./schedule-group";

export const CADENCES: ReadonlyArray<{ value: Cadence; label: string; per: string; title: string }> = [
  { value: "monthly", label: "Monthly", per: "a month", title: "Monthly dues" },
  { value: "quarterly", label: "Quarterly", per: "a quarter", title: "Quarterly dues" },
  { value: "semiannual", label: "Twice a Year", per: "every six months", title: "Semiannual dues" },
  { value: "annual", label: "Yearly", per: "a year", title: "Annual dues" },
];

export const cadenceWords = (c: Cadence) => CADENCES.find((x) => x.value === c) ?? CADENCES[0]!;

/** Typed dollars as whole cents; null when empty, negative or not a number. */
export function centsOf(value: unknown): number | null {
  const s = String(value ?? "").trim().replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export const dollarsOf = (cents: number): string => (cents / 100).toFixed(2);

/**
 * The first due dates a new schedule can take: the 1st of a month (dues are due
 * on a period's first day), from the books start date when the community has
 * one (4.11: earlier months are inside the opening), else from this month.
 */
export function startMonths(today: string, booksStart: string | null, count = 18): string[] {
  const from = booksStart ? firstOfMonthDay(booksStart) : firstOfMonthDay(today);
  const [y, m] = from.split("-").map(Number);
  const [ty, tm] = today.split("-").map(Number);
  // Far enough ahead even when the books started long ago.
  const length = Math.max(count, (ty! - y!) * 12 + (tm! - m!) + count);
  return Array.from({ length }, (_, i) => new Date(Date.UTC(y!, m! - 1 + i, 1)).toISOString().slice(0, 10));
}

/** The month preselected: the first one not yet past. */
export function defaultStart(months: readonly string[], today: string): string {
  return months.find((d) => d >= today) ?? months[months.length - 1] ?? "";
}

export interface FundLine {
  /** "" is Operating, as FundSelect says it. */
  fundId: string;
  /** Dollars, or percent under `unit_rate`. */
  value: string;
  /** The schedule this line changes, when editing a group. */
  rowId?: string;
}

export interface Placement {
  ok: boolean;
  /** "$400.00 a home, all placed" / "$20.00 not placed". */
  words: string;
}

/**
 * Whether every dollar (`equal`, `percent_interest`) or 100% (`unit_rate`) has
 * a fund. `totalCents` null: there is no total to reach (editing a group, whose
 * parts are its total).
 */
export function placement(method: SplitMethod, totalCents: number | null, lines: readonly FundLine[]): Placement {
  const ids = lines.map((l) => l.fundId);
  if (new Set(ids).size !== ids.length) return { ok: false, words: "Each fund can appear only once." };
  const values = lines.map((l) => centsOf(l.value));
  if (values.some((v) => v == null || v <= 0)) return { ok: false, words: "Give every fund an amount over zero." };
  const sum = values.reduce<number>((t, v) => t + v!, 0);
  if (method === "unit_rate") {
    if (sum === 10_000) return { ok: true, words: "100% placed" };
    return { ok: false, words: sum < 10_000 ? `${(10_000 - sum) / 100}% not placed` : `${(sum - 10_000) / 100}% too much` };
  }
  const per = method === "equal" ? " a home" : " in total";
  if (totalCents == null) return { ok: true, words: `${usd(sum)}${per}` };
  if (sum === totalCents) return { ok: true, words: `${usd(sum)}${per}, all placed` };
  return { ok: false, words: sum < totalCents ? `${usd(totalCents - sum)} not placed` : `${usd(sum - totalCents)} too much` };
}

export interface DuesAnswers {
  title: string;
  who: GroupInput["who"];
  method: SplitMethod;
  coOwner: CoOwnerSplit;
  cadence: Cadence;
  start: string;
  end: string | null;
  daysAhead: number;
  lines: readonly FundLine[];
}

export function groupInputOf(a: DuesAnswers): GroupInput {
  return {
    title: a.title.trim(),
    who: a.who,
    split_method: a.method,
    co_owner_split: a.coOwner,
    cadence: a.cadence,
    start_date: a.start,
    end_date: a.end || null,
    generate_days_ahead: a.daysAhead,
    funds: a.lines.map((l) =>
      a.method === "unit_rate"
        ? { fundId: l.fundId || null, bps: centsOf(l.value) ?? 0 }
        : { fundId: l.fundId || null, amount: (centsOf(l.value) ?? 0) / 100 },
    ),
  };
}

/** "Dues start Jan 1, 2027. Bills post Dec 18, 2026." */
export function startedWords(firstDue: string, postsOn: string, today: string): string {
  const posts = postsOn > today ? `Bills post ${longDay(postsOn)}.` : "The first bills post on the next billing run.";
  return `Dues start ${longDay(firstDue)}. ${posts}`;
}

// ── The preview's rows (step 5) ────────────────────────────────────────────

/** The preview route's answer. */
export interface DuesPreview {
  postsOn: string;
  firstDue: string | null;
  plan: {
    periods: Array<{
      key: string;
      start: string;
      end: string;
      due: string;
      charges: Array<{ unitId: string; memberId: string; fundId: string | null; cents: number; prorated: boolean }>;
      byFund: Array<{ fundId: string | null; cents: number }>;
      totalCents: number;
    }>;
    skipped: Array<{ reason: "no_rate" | "no_weight" | "no_owner"; unitIds: string[] }>;
    /** Funds whose lines funds-off has paused: not in these bills. */
    paused?: string[];
  };
  credit: { applied: Record<string, number>; waiting: Record<string, number> };
  units: Record<string, string>;
  members: Record<string, string>;
  funds: Record<string, string>;
}

export interface PreviewRow {
  id: string;
  unit: string;
  who: string;
  due: string;
  cents: number;
  funds: string;
  /** Held credit that will pay part of it. */
  creditCents: number;
  /** Paid-ahead credit for this owner still waiting on the board. */
  waitingCents: number;
  prorated: boolean;
}

const fundNameOf = (p: DuesPreview, id: string | null) => (id ? p.funds[id] || "Fund" : "Operating");

/** One row per home, payer and period, its fund lines folded in. */
export function previewRows(p: DuesPreview): PreviewRow[] {
  const rows = new Map<string, PreviewRow & { parts: string[] }>();
  const waited = new Set<string>();
  for (const period of p.plan.periods) {
    period.charges.forEach((c, i) => {
      const id = `${period.key}:${c.unitId}:${c.memberId}`;
      let row = rows.get(id);
      if (!row) {
        const waiting = waited.has(c.memberId) ? 0 : (p.credit.waiting[c.memberId] ?? 0);
        waited.add(c.memberId);
        row = { id, unit: `Unit ${p.units[c.unitId] || "?"}`, who: p.members[c.memberId] || "Owner", due: period.due, cents: 0, funds: "", creditCents: 0, waitingCents: waiting, prorated: false, parts: [] };
        rows.set(id, row);
      }
      row.cents += c.cents;
      row.creditCents += p.credit.applied[`${period.key}:${i}`] ?? 0;
      row.prorated ||= c.prorated;
      row.parts.push(`${fundNameOf(p, c.fundId)} ${usd(c.cents)}`);
    });
  }
  return [...rows.values()]
    .map(({ parts, ...row }) => ({ ...row, funds: parts.join(" · ") }))
    .sort((a, b) => a.due.localeCompare(b.due) || a.unit.localeCompare(b.unit, "en", { numeric: true }));
}

/** "40 homes · $16,000.00 a month · Operating $12,800.00 · Reserve savings $3,200.00" (the first period). */
export function previewFacts(p: DuesPreview, cadence: Cadence): string {
  const first = p.plan.periods[0];
  if (!first) return "";
  const homes = new Set(first.charges.map((c) => c.unitId)).size;
  return [
    `${homes} ${homes === 1 ? "home" : "homes"}`,
    `${usd(first.totalCents)} ${cadenceWords(cadence).per}`,
    ...first.byFund.map((f) => `${fundNameOf(p, f.fundId)} ${usd(f.cents)}`),
  ].join(" · ");
}

export function skippedWords(s: DuesPreview["plan"]["skipped"][number], units: Record<string, string>): string {
  const names = s.unitIds.map((u) => `Unit ${units[u] || "?"}`).join(", ");
  const one = s.unitIds.length === 1;
  if (s.reason === "no_owner") return `${names}: no owner to bill.`;
  if (s.reason === "no_rate") return `${names}: ${one ? "it has" : "they have"} no dues amount.`;
  return `${names}: no percentage interest.`;
}

/** A cell a spreadsheet would run as a formula is kept as text. */
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

export function previewCsv(rows: readonly PreviewRow[]): string {
  return toCsv(
    ["Home", "Who pays", "Due", "Amount", "By fund", "Covered by credit"],
    rows.map((r) => [safe(r.unit), safe(r.who), r.due, dollarsOf(r.cents), safe(r.funds), dollarsOf(r.creditCents)]),
  );
}
