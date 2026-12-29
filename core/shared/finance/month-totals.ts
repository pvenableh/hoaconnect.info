/**
 * Monthly totals typed by the board (docs/spec-finance-dashboard.md §6): what a
 * month may hold, which source a year reads, when typing is refused, and the
 * month sheet's form. The Finances reader takes `monthEntries` in the same
 * shape as a past year's. Nothing here compares typed and recorded money.
 *
 * Pure: no Directus, no clock.
 */
import type { LedgerEntry } from "../reporting/ledger";
import { fiscalYearOf } from "./reports";
import { EXPENSE_CATEGORIES, INCOME_GROUPS } from "./categories";

export type MonthKind = "income" | "expense";

export interface MonthLine {
  kind: MonthKind;
  /** Money out: an expense category. Money in: an income group. */
  category: string;
  /** Null is Operating. */
  fund: string | null;
  amount: number;
}

/** Income a person can read off a statement; paid ahead and past balances need the app's own charges. */
const INCOME_KEYS = ["dues", "assessments", "fees", "other"];
export const MONTH_SECTIONS: ReadonlyArray<{ kind: MonthKind; title: string; rows: ReadonlyArray<{ key: string; label: string }> }> = [
  { kind: "income", title: "Money in", rows: INCOME_GROUPS.filter((g) => INCOME_KEYS.includes(g.key)).map(({ key, label }) => ({ key, label })) },
  { kind: "expense", title: "Money out", rows: EXPENSE_CATEGORIES },
];
export const STATEMENT_NAMES_NOTE = "A bank statement can show who paid and who was paid.";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const cents = (n: number) => Math.round(n * 100);

export const isMonth = (v: unknown): v is string => typeof v === "string" && MONTH.test(v);
/** "May 2027". */
export const monthName = (month: string): string => `${NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const monthEnd = (month: string): string =>
  `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
export const monthYear = (month: string, startMonth: number): number => fiscalYearOf(`${month}-01`, startMonth);
export const monthScopeKey = (orgId: string, month: string): string => `${orgId}:${month}`;

/** The months that have ended before `today`, newest first. */
export function endedMonths(today: string, count = 72): string[] {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  return Array.from({ length: count }, () => {
    m = m === 1 ? 12 : m - 1;
    if (m === 12) y--;
    return `${y}-${String(m).padStart(2, "0")}`;
  });
}

/** "$1,200.50" → 1200.5; empty → 0; anything else → NaN. `signed` allows a minus. */
export function parseAmount(text: unknown, signed = false): number {
  const t = String(text ?? "").replace(/[$,\s]/g, "").replace("−", "-");
  if (!t) return 0;
  if (t.startsWith("-") && !signed) return NaN;
  return /^-?(\d{1,10}(\.\d{1,2})?|\.\d{1,2})$/.test(t) ? Number(t) : NaN;
}

/** Stored or sent lines, one per kind, category and fund, zeroes left out; null when anything in them is not a month line. */
export function readMonthLines(raw: unknown, fundIds?: ReadonlySet<string>): MonthLine[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, MonthLine>();
  for (const l of raw as any[]) {
    const section = MONTH_SECTIONS.find((s) => s.kind === l?.kind);
    const amount = Number(l?.amount);
    const fund = l?.fund ? String(l.fund) : null;
    if (!section?.rows.some((r) => r.key === l.category) || !Number.isFinite(amount) || amount < 0 || amount > 9_999_999_999) return null;
    if (fund && fundIds && !fundIds.has(fund)) return null;
    if (!cents(amount)) continue;
    const key = `${l.kind}:${l.category}:${fund ?? ""}`;
    const had = out.get(key)?.amount ?? 0;
    out.set(key, { kind: l.kind, category: l.category, fund, amount: (cents(had) + cents(amount)) / 100 });
  }
  return [...out.values()];
}

/** A typed month as ledger entries, dated its first day. */
export const monthEntries = (month: string, lines: readonly MonthLine[]): LedgerEntry[] =>
  lines.map((l) => ({ date: `${month}-01`, direction: l.kind === "income" ? "in" : "out", amount: l.amount, category: l.category, fund: l.fund }) as LedgerEntry);

// ── A month's source (spec-finance-year-parts §2.3) ─────────────────────────

export interface MonthFacts {
  /** The month has typed figures in use. */
  typed: boolean;
  /** Its typed figures are set aside: it uses recorded money. */
  setAside: boolean;
  /** It has recorded money the Finances page counts. */
  recorded: boolean;
  /** Owners read it from Past Years. */
  shared: boolean;
  /** It is before the books' start. */
  beforeStart: boolean;
}

/** Why the month cannot be typed; null when it can. `name` is "April 2027". */
export function typingRefusal(name: string, f: MonthFacts): string | null {
  if (f.typed) return null;
  if (f.shared) return `${name} is shared with owners from Past Years. Shorten the sharing there before you type it.`;
  if (f.setAside) return `${name} uses recorded money. To use the typed figures again, choose Use Typed Months.`;
  return null;
}

/** Why the month cannot be switched to `to`; null when it can. */
export function switchRefusal(name: string, to: "typed" | "recorded", f: MonthFacts): string | null {
  if (to === "recorded") {
    if (!f.typed) return `${name} has no typed figures in use.`;
    if (f.beforeStart) return `${name} is before your books start. Remove its typed figures instead.`;
    return f.recorded ? null : `${name} has no recorded money to show. Remove its typed figures instead.`;
  }
  if (f.typed || !f.setAside) return `${name} has no typed figures set aside.`;
  return f.shared ? `${name} is shared with owners from Past Years. Shorten the sharing there first.` : null;
}

/** What an edit changed, with the old figures, for the Community Ledger. */
export function changedMonthLines(before: readonly MonthLine[], after: readonly MonthLine[]): Array<Omit<MonthLine, "amount"> & { label: string; from: number; to: number }> {
  const keyOf = (l: MonthLine) => `${l.kind}:${l.category}:${l.fund ?? ""}`;
  const was = new Map(before.map((l) => [keyOf(l), l]));
  const is = new Map(after.map((l) => [keyOf(l), l]));
  return [...new Set([...was.keys(), ...is.keys()])].flatMap((k) => {
    const { kind, category, fund } = (is.get(k) ?? was.get(k))!;
    const from = was.get(k)?.amount ?? 0;
    const to = is.get(k)?.amount ?? 0;
    const name = MONTH_SECTIONS.find((s) => s.kind === kind)?.rows.find((r) => r.key === category)?.label ?? category;
    return cents(from) === cents(to) ? [] : [{ kind, category, fund, label: kind === "income" ? `${name} (money in)` : name, from, to }];
  });
}

// ── The sheet's form ────────────────────────────────────────────────────────

/** What GET /api/org/money/month-totals answers. */
export interface MonthTotalsAnswer {
  today: string;
  startMonth: number;
  /** Open funds; Operating is first and its id is null. */
  funds: Array<{ id: string | null; name: string }>;
  months: Array<{ month: string; lines: MonthLine[]; closingBalance: number; setAside: boolean; statement: { fileId: string; title: string; open: boolean } | null }>;
  /** Every month the sheet offers. `statements`: Past Years has bank statements for it. */
  facts: Record<string, MonthFacts & { statements: boolean }>;
}

export interface MonthForm {
  /** Typed text by `<kind>:<category>:<fund id or empty>`. */
  amounts: Record<string, string>;
  closing: string;
  open: boolean;
}

export const fieldKey = (kind: MonthKind, category: string, fund: string | null): string => `${kind}:${category}:${fund ?? ""}`;

export function formOf(m: MonthTotalsAnswer["months"][number] | null | undefined): MonthForm {
  return {
    amounts: Object.fromEntries((m?.lines ?? []).map((l) => [fieldKey(l.kind, l.category, l.fund), String(l.amount)])),
    closing: m ? String(m.closingBalance) : "",
    open: m?.statement?.open ?? false,
  };
}

/** The form as it is sent, or what to fix. */
export function readForm(form: MonthForm): { lines: MonthLine[]; closing: number } | { error: string } {
  const lines: MonthLine[] = [];
  for (const [key, text] of Object.entries(form.amounts)) {
    const [kind, category, fund] = key.split(":") as [MonthKind, string, string];
    const amount = parseAmount(text);
    const label = MONTH_SECTIONS.find((s) => s.kind === kind)?.rows.find((r) => r.key === category)?.label ?? category;
    if (Number.isNaN(amount)) return { error: `${label}: use a number, such as 1200 or 1,200.50.` };
    if (amount) lines.push({ kind, category, fund: fund || null, amount });
  }
  const closing = parseAmount(form.closing, true);
  if (!form.closing.trim() || Number.isNaN(closing)) return { error: "Type the closing balance from the bank statement." };
  return { lines, closing };
}

export const formTotal = (form: MonthForm, kind: MonthKind): number =>
  Object.entries(form.amounts).reduce((c, [key, text]) => (key.startsWith(`${kind}:`) ? c + cents(parseAmount(text) || 0) : c), 0) / 100;
