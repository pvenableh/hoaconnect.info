/**
 * The Past Years labelling screen's model (docs/spec-past-books.md §4, §14):
 * what the routes answer, the views and filters over a year's rows, and the
 * editor's drafts as the routes take them. Pure; money is dollars on the wire,
 * cents inside, and the refusals are the routes' own (`lineRefusal`).
 */
import { money } from "~/components/Bank/bank";
import type { AdjustmentProposal, BroughtForwardFallback, BroughtForwardProposal, BroughtForwardState, CloseProblem, PaidAheadProposal, PaidAheadState } from "#core/shared/bank/into-books";
import { EXPENSE_CATEGORIES, PAST_INCOME, OWNER_PAYMENT_KEYS } from "#core/shared/finance/categories";
import {
  HOME_KINDS, lacksHome, lineRefusal, normaliseLine, REFUSAL_TEXT, rowState, type LineDraft, type LineKind, type RowState,
} from "#core/shared/bank/row-lines";
import type { Figure, YearSummary } from "#core/shared/bank/past-summary";
import { groupIdOf, isStillToExplain } from "#core/shared/bank/past-payees";
import type { HomeCharges } from "#core/shared/bank/past-charges";
import type { SaidAnswer } from "#core/shared/bank/past-say";
import type { Comparison } from "#core/shared/bank/old-records";
import { operatingOf, throughAccountText, throughOtherFund, type FundFigures } from "#core/shared/bank/past-year-figures";
import type { QuestionState } from "#core/shared/bank/open-questions";
import { RATE_REFUSAL_TEXT, rateRefusal, type PastRate, type RateFrequency, type RateFundLine, type RateMethod, type RateScope, type RateStream } from "#core/shared/bank/past-rates";

export interface RowLine {
  id: string;
  amount: number;
  kind: LineKind;
  unit: string | null;
  member: string | null;
  fund: string | null;
  category: string | null;
  forMonths: Array<{ month: string; amount: number }> | null;
  monthsBy: string | null;
  vendor: string | null;
  otherRow: string | null;
  note: string | null;
  /** The loan the line belongs to. */
  loan?: string | null;
  suggestedFrom: string | null;
  /** Why it was suggested (the assistant's reason, the rule's). */
  suggestedReason?: string | null;
  /** A past books helper's suggestion: the helper's name (PB.11). */
  suggestedBy?: string | null;
  confirmed: boolean;
}

/** A note on a past row (PB.11). Changes no figure. */
export interface RowNote {
  id: string;
  note: string;
  author: string;
  /** Written by a past books helper. */
  byHelper: boolean;
  at: string | null;
}

/** A suggestion computed on read: one line, or `parts` when the row is more than one (§6.4). */
export type PastSuggestion = RowLine & {
  strength?: "strong" | "suggest";
  parts?: RowLine[];
  /** The amount is neither dues nor an assessment. */
  misfit?: true;
};

/** A suggestion's lines, each with its own amount. */
export const suggestionLines = (s: PastSuggestion): RowLine[] => s.parts ?? [s];

/** Here as a past books helper only (PB.11): what they may do, and until when. */
export interface HelperView {
  level: "read_note" | "suggest";
  expiresAt: string | null;
}

export interface RowQuestion {
  id: string;
  state: QuestionState;
  /** Who it is for. */
  forName: string;
  forMe: boolean;
}

export interface PastRow {
  id: string;
  date: string;
  amount: number;
  name: string;
  account: string | null;
  unit: string | null;
  vendor: string | null;
  lines: RowLine[];
  /** Notes on the row (PB.11), oldest first; absent before the schema is there. */
  notes?: RowNote[];
  /** Questions about the row not yet closed (§14.5), written on by the screen from its question read. */
  questions?: RowQuestion[];
  /** The projects it is connected to. */
  projects?: { id: string; title: string }[];
  /** Computed by the read for a row with no lines; never stored. */
  suggestion?: PastSuggestion | null;
  /** Why no home is suggested: the sender is on several. */
  homeChoice?: string | null;
  /** The payee's key (bank learner §2). */
  payeeKey?: string;
  /** From an uploaded statement: clearing its label clears its home too. */
  uploaded?: boolean;
  /** The check or slip number and the bank's type, from the statement. */
  bankNote?: string | null;
  /** Labelled after its month was shared with owners: when, and by whom. */
  afterSharing?: { at: string; by: string } | null;
}

export interface PastYearSummary {
  year: number;
  state: string | null;
  /** `statements`, or `reference_ledger` for earlier records loaded from the old system (PB.7a). */
  source?: string | null;
  rows: number;
  labelled: number;
  partly: number;
  unlabelled: number;
  notLabelled: number;
  /** Owners' messages on the year with no answer (not sent to a helper). */
  ownerNotes?: number;
  sharedThrough?: string | null;
  lockedMonths?: string[];
}

export interface YearsAnswer {
  startDate: string | null;
  canLabel: boolean;
  canUpload: boolean;
  /** May grant past books helpers (PB.11). */
  canGrant?: boolean;
  helper?: HelperView | null;
  years: PastYearSummary[];
}

export interface Named {
  id: string;
  name: string;
}

export interface YearAnswer {
  year: number;
  state: string | null;
  source?: string | null;
  closedAt: string | null;
  closedBy: string | null;
  startDate: string | null;
  fundsOn: boolean;
  canLabel: boolean;
  canUpload: boolean;
  /** An admin: reopens a closed year (PB.7). */
  canReopen?: boolean;
  /** The last month owners see of the year, and every month shared: a labelled row there is read only. */
  sharedThrough?: string | null;
  lockedMonths?: string[];
  /** May leave notes on rows (PB.11). */
  canNote?: boolean;
  /** A helper who may suggest labels (PB.11). */
  canSuggest?: boolean;
  /** May confirm a helper's suggestion (PB.11a). */
  canConfirmHelper?: boolean;
  /** May add a vendor from a line (money entry, Expenses on). */
  canAddVendors?: boolean;
  helper?: HelperView | null;
  /** Each home's past bills, by home; sent to those who label an open year. */
  charges?: Record<string, HomeCharges>;
  rows: PastRow[];
  units: Array<{ id: string; label: string }>;
  /** The loans a line may name, with each one's fund; absent with none, and for helpers. */
  loans?: Array<Named & { fund: string | null; lender?: string }>;
  funds: Array<Named & { kind?: string | null }>;
  vendors: Named[];
  accounts: Array<{ id: string; name: string | null; mask: string | null; fund: string | null }>;
}

export const toCents = (dollars: number) => Math.round(dollars * 100);

// ── Views and filters ───────────────────────────────────────────────────────

export function stateOf(row: PastRow): RowState {
  return rowState(row.lines.map((l) => ({ amountCents: toCents(l.amount), kind: l.kind, confirmed: l.confirmed })), toCents(row.amount));
}

const hasKind = (row: PastRow, kinds: readonly LineKind[]) => row.lines.some((l) => l.confirmed && kinds.includes(l.kind));

/** The views over a year's rows (docs/plan-past-years-simpler.md, change 2). */
export type ViewKey = "all" | "todo" | "in" | "out";

// A suggestion counts as unlabelled until a person confirms it (§4.3).
const isUnlabelled = (r: PastRow) => ["unlabelled", "suggested"].includes(stateOf(r));
const needsALook = (r: PastRow) => ["partly", "suggested"].includes(stateOf(r)) || r.lines.some((l) => l.kind === "unexplained");

/**
 * A row still waiting on someone: not labelled, needing a look, or still to
 * explain. A row that is all three counts once. The To do view and the year bar.
 */
export function isToDo(row: PastRow): boolean {
  return isUnlabelled(row) || needsALook(row) || isStillToExplain(row);
}
export const toDoCount = (rows: readonly PastRow[]): number => rows.filter(isToDo).length;

/** Money in and out go by the bank's sign, labelled or not, loan rows too (C6). */
export const VIEWS: ReadonlyArray<{ key: ViewKey; label: string; keep: (row: PastRow) => boolean }> = [
  { key: "all", label: "All", keep: () => true },
  { key: "todo", label: "To do", keep: isToDo },
  { key: "in", label: "Money in", keep: (r) => toCents(r.amount) > 0 },
  { key: "out", label: "Money out", keep: (r) => toCents(r.amount) < 0 },
];

/** Filter's "Show only": works with the other filters and any view. */
export type ShowKey = "nohome" | "ignored" | "notes" | "question";

export const SHOWS: ReadonlyArray<{ key: ShowKey; label: string; /** Offered only while it keeps a row, or is chosen. */ whenAny?: boolean; keep: (row: PastRow) => boolean }> = [
  { key: "nohome", label: "No home yet", whenAny: true, keep: (r) => r.lines.some((l) => l.confirmed && lacksHome(l)) },
  { key: "ignored", label: "Ignored", keep: (r) => hasKind(r, ["not_ours"]) },
  { key: "notes", label: "Has a note", whenAny: true, keep: (r) => !!r.notes?.length },
  { key: "question", label: "Has an open question", whenAny: true, keep: (r) => !!r.questions?.length },
];

export interface RowFilters {
  account: string;
  unit: string;
  fund: string;
  /** YYYY-MM of the row's date. */
  month: string;
  /** A payee group (`past-payees.ts`). */
  payee: string;
  /** Words to find: every one must be on the row. */
  search: string;
  /** Row ids, comma-separated: the rows an answer labelled, or a question is about. */
  only: string;
  show: ShowKey | "";
  /** "yes": the rows the bank gives no name for (Still to explain, E.4). */
  explain: "yes" | "";
}

export const emptyFilters = (): RowFilters => ({ account: "", unit: "", fund: "", month: "", payee: "", search: "", only: "", show: "", explain: "" });

const plain = (text: string) => text.toLowerCase().replace(/[$,]/g, "");

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_DAY = new RegExp(`(?:^|\\s)((?:${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|")}|sept)\\.?\\s+(\\d{1,2})(?:\\s+(\\d{4}))?)(?=\\s|$)`);
const SLASHED = /(?:^|\s)((\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?)(?=\s|$)/;

/** A whole day in a search ("jan 5 2023", "1/5/23", "1/5"), and the words left without it. */
function dayIn(search: string): { said: string; month: number; day: number; year: number | null; rest: string } | null {
  const named = MONTH_DAY.exec(search);
  const found = named ?? SLASHED.exec(search);
  if (!found) return null;
  const month = named ? MONTHS.findIndex((m) => m.startsWith(named[1]!.slice(0, 3))) + 1 : Number(found[2]);
  const day = Number(named ? found[2] : found[3]);
  const y = named ? found[3] : found[4];
  return { said: found[1]!, month, day, year: y ? Number(y.length === 2 ? `20${y}` : y) : null, rest: search.replace(found[1]!, " ") };
}

/** What a search reads: the bank's words, the date, the amount, and what the row is labelled or suggested as. */
function rowText(row: PastRow, names?: Names): string {
  const [y, m, d] = row.date.split("-").map(Number);
  const said = names ? [row.vendor ? names.vendor(row.vendor) : "", ...(row.lines.length ? row.lines : row.suggestion ? suggestionLines(row.suggestion) : []).map((l) => `${lineSummary(l, names)} ${l.note ?? ""}`)] : [];
  return plain([row.name, row.bankNote ?? "", row.date, `${m}/${d}/${y}`, `${MONTHS[m! - 1]} ${d} ${y}`, Math.abs(row.amount).toFixed(2), ...said].join(" "));
}

export function matchesSearch(row: PastRow, search: string, names?: Names): boolean {
  const asked = plain(search).trim();
  if (!asked) return true;
  const text = rowText(row, names);
  const has = (words: string) => words.split(/\s+/).filter(Boolean).every((w) => text.includes(w));
  const on = dayIn(asked);
  if (!on) return has(asked);
  // A day is the row's own, not any "5" in it, or that day in the bank's words.
  const [y, m, d] = row.date.split("-").map(Number);
  const own = m === on.month && d === on.day && (on.year === null || y === on.year);
  const at = plain(`${row.name} ${row.bankNote ?? ""}`).split(on.said);
  const inWords = at.some((before, i) => i < at.length - 1 && !/[\d/]$/.test(before) && !/^[\d/]/.test(at[i + 1]!));
  return (own || inWords) && has(on.rest);
}

/** The amounts that repeat among rows of more than one amount, commonest first: what "Tick by amount" offers. */
export function repeatedAmounts(rows: readonly PastRow[], most = 6): Array<{ cents: number; ids: string[] }> {
  const by = new Map<number, string[]>();
  for (const r of rows) {
    const c = toCents(r.amount);
    by.set(c, [...(by.get(c) ?? []), r.id]);
  }
  if (by.size < 2) return [];
  return [...by].map(([cents, ids]) => ({ cents, ids })).filter((a) => a.ids.length > 1).sort((a, b) => b.ids.length - a.ids.length).slice(0, most);
}

export function matchesFilters(row: PastRow, f: RowFilters, names?: Names): boolean {
  if (f.account && row.account !== f.account) return false;
  if (f.unit && row.unit !== f.unit && !row.lines.some((l) => l.unit === f.unit)) return false;
  if (f.fund && !row.lines.some((l) => l.fund === f.fund)) return false;
  if (f.payee && groupIdOf(row) !== f.payee) return false;
  if (f.search && !matchesSearch(row, f.search, names)) return false;
  if (f.only && !f.only.split(",").includes(row.id)) return false;
  if (f.show && !SHOWS.find((s) => s.key === f.show)!.keep(row)) return false;
  if (f.explain && !isStillToExplain(row)) return false;
  return !f.month || row.date.startsWith(f.month);
}

export function visibleRows(rows: readonly PastRow[], view: ViewKey, filters: RowFilters, names?: Names): PastRow[] {
  const keep = VIEWS.find((v) => v.key === view)!.keep;
  return rows.filter((r) => keep(r) && matchesFilters(r, filters, names));
}

/**
 * The row's mark when a labelled line's fund is not its account's: "Paid from …"
 * or "Received in …". `account.fund` is as the year route answers it (Operating
 * when the account has none). Nothing with funds off.
 */
export function throughMark(row: PastRow, year: Pick<YearAnswer, "accounts" | "fundsOn" | "funds">, accountName: (a: YearAnswer["accounts"][number]) => string): string | null {
  const account = year.fundsOn ? year.accounts.find((a) => a.id === row.account) : undefined;
  const operating = operatingOf(year.funds.map((f) => ({ ...f, kind: f.kind ?? null })));
  const line = account && row.lines.find((l) => throughOtherFund({ kind: l.kind, fundId: l.fund, confirmed: l.confirmed }, account.fund, operating));
  return line ? throughAccountText(toCents(line.amount), accountName(account!)) : null;
}

/** Money on the row that no confirmed line accounts for, as `GET years` counts it. */
export function openCents(row: PastRow): number {
  if (stateOf(row) === "labelled") return 0;
  const done = row.lines.filter((l) => l.confirmed && l.kind !== "unexplained").reduce((s, l) => s + toCents(l.amount), 0);
  return Math.abs(toCents(row.amount) - done);
}

/** "$50,400.00 in and $2,489.00 out": money each way, never one sum that hides the other. */
export const inAndOut = (moneyIn: number, moneyOut: number): string =>
  [moneyIn ? `${money(moneyIn)} in` : "", moneyOut ? `${money(moneyOut)} out` : ""].filter(Boolean).join(" and ");

// ── Words ───────────────────────────────────────────────────────────────────

export const KIND_LABELS: Readonly<Record<LineKind, string>> = {
  owner_payment: "Owner payment",
  paid_ahead: "Paid ahead",
  expense: "Expense",
  transfer: "Transfer",
  bank_interest: "Bank interest",
  other_income: "Other income",
  bank_fee: "Bank fee",
  owner_refund: "Refund to owner",
  not_ours: "Not ours",
  unexplained: "Not explained yet",
  loan_draw: "Loan money received",
  loan_principal: "Loan principal",
};

const IN: LineKind[] = ["owner_payment", "paid_ahead", "bank_interest", "other_income", "transfer", "not_ours", "unexplained"];
const OUT: LineKind[] = ["expense", "bank_fee", "owner_refund", "transfer", "not_ours", "unexplained"];

/** The kinds a row of this sign can take; rows of both signs share only the either-way ones. */
export function kindsFor(signs: readonly number[], uploaded = false, loans = false): LineKind[] {
  // On an uploaded row an expense may be money in: a refund or a returned payment.
  const inward: LineKind[] = uploaded ? [...IN, "expense"] : IN;
  // Offered only where there is a loan to name.
  if (signs.every((s) => s > 0)) return loans ? [...inward, "loan_draw"] : inward;
  if (signs.every((s) => s < 0)) return loans ? [...OUT, "loan_principal"] : OUT;
  return inward.filter((k) => OUT.includes(k));
}

export const OWNER_CATEGORIES = PAST_INCOME.filter((c) => (OWNER_PAYMENT_KEYS as readonly string[]).includes(c.key));
export { EXPENSE_CATEGORIES };

const categoryLabel = (key: string) => [...EXPENSE_CATEGORIES, ...PAST_INCOME].find((c) => c.key === key)?.label ?? key;

/** "Mar 2025". */
export const monthLabel = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export interface Names {
  unit: (id: string) => string;
  fund: (id: string) => string;
  vendor: (id: string) => string;
  loan?: (id: string) => string;
}

export function namesOf(a: Pick<YearAnswer, "units" | "funds" | "vendors" | "loans">): Names {
  const find = (list: ReadonlyArray<{ id: string; name?: string; label?: string }>, id: string, fallback: string) => {
    const hit = list.find((x) => x.id === id);
    return hit?.label ?? hit?.name ?? fallback;
  };
  return { unit: (id) => find(a.units, id, "Unit"), fund: (id) => find(a.funds, id, "Fund"), vendor: (id) => find(a.vendors, id, "Vendor"), loan: (id) => find(a.loans ?? [], id, "Loan") };
}

/** How a saved assessment with no home reads. */
export const NO_HOME = "No home yet";

/** "Unit 4B · Dues · Mar 2025 · Operating". */
export function lineSummary(l: RowLine, names: Names): string {
  const months = l.forMonths?.length
    ? l.forMonths.length === 1
      ? monthLabel(l.forMonths[0]!.month)
      : `${monthLabel(l.forMonths[0]!.month)}–${monthLabel(l.forMonths.at(-1)!.month)}`
    : "";
  return [
    l.unit ? names.unit(l.unit) : lacksHome(l) ? NO_HOME : "",
    l.vendor ? names.vendor(l.vendor) : "",
    l.kind === "expense" && l.category ? categoryLabel(l.category) : l.kind === "owner_payment" && l.category ? categoryLabel(l.category) : KIND_LABELS[l.kind],
    l.loan && names.loan ? names.loan(l.loan) : "",
    months,
    l.fund ? names.fund(l.fund) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const STATE_DOTS: Readonly<Record<RowState, { tone: "good" | "warn" | "info" | "neutral"; label: string }>> = {
  labelled: { tone: "good", label: "Labelled" },
  partly: { tone: "warn", label: "Partly labelled" },
  suggested: { tone: "info", label: "Suggested, not counted" },
  unlabelled: { tone: "neutral", label: "Not labelled" },
};

// ── Drafts ──────────────────────────────────────────────────────────────────

export interface DraftLine {
  key: number;
  kind: LineKind;
  unit: string;
  member: string | null;
  fund: string;
  category: string;
  vendor: string;
  otherRow: string | null;
  note: string;
  loan: string;
  /** A magnitude as typed; a leading minus flips it (and is refused as the wrong sign). */
  amount: string;
  months: Array<{ month: string; amount: string }>;
  suggestedFrom: string | null;
  suggestedReason?: string | null;
}

let nextKey = 1;

export function blankLine(kind: LineKind, patch: Partial<DraftLine> = {}): DraftLine {
  return { key: nextKey++, kind, unit: "", member: null, fund: "", category: "", vendor: "", otherRow: null, note: "", loan: "", amount: "", months: [], suggestedFrom: null, ...patch };
}

/** A magnitude for a box: "1,280.00" reads back as typed. */
export const amountText = (cents: number) => (cents / 100).toFixed(2);

/** The row's lines as drafts, or a first line: the home already on the row, else the usual kind for its sign (§4.1). */
export function draftsFor(row: PastRow, year: Pick<YearAnswer, "accounts" | "fundsOn">): DraftLine[] {
  const sign = Math.sign(row.amount) || 1;
  const from = row.lines.length ? row.lines : row.suggestion ? suggestionLines(row.suggestion) : [];
  if (from.length) {
    return from.map((l) =>
      blankLine(l.kind, {
        unit: l.unit ?? "",
        member: l.member,
        fund: l.fund ?? "",
        category: l.category ?? "",
        vendor: l.vendor ?? "",
        otherRow: l.otherRow,
        note: l.note ?? "",
        loan: l.loan ?? "",
        amount: amountText(toCents(l.amount) * sign),
        months: (l.forMonths ?? []).map((m) => ({ month: m.month, amount: amountText(toCents(m.amount) * sign) })),
        suggestedFrom: l.confirmed ? null : l.suggestedFrom,
        suggestedReason: l.confirmed ? null : (l.suggestedReason ?? null),
      }),
    );
  }
  const kind: LineKind = sign > 0 ? "owner_payment" : "expense";
  const accountFund = year.accounts.find((a) => a.id === row.account)?.fund ?? null;
  return [
    blankLine(kind, {
      unit: sign > 0 ? (row.unit ?? "") : "",
      vendor: sign < 0 ? (row.vendor ?? "") : "",
      fund: kind === "expense" && year.fundsOn ? (accountFund ?? "") : "",
      amount: amountText(Math.abs(toCents(row.amount))),
    }),
  ];
}

/** A typed amount in cents as the row is signed; NaN when it is not a number. */
export function signedCents(text: string, rowSign: number): number {
  const clean = text.replace(/[$,\s]/g, "").replace("−", "-");
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(clean)) return NaN;
  return toCents(Number(clean)) * rowSign;
}

/** A draft as the pure rules read it, with what its kind fixes filled in (as the route does). */
export function toLineDraft(d: DraftLine, rowSign: number, accountFundId: string | null, amountCents?: number, fundsOn?: boolean, loanFunds?: ReadonlyMap<string, string | null>): LineDraft {
  const months = d.months.length ? d.months.map((m) => ({ month: m.month, cents: signedCents(m.amount, rowSign) })) : null;
  return normaliseLine(
    {
      amountCents: amountCents ?? signedCents(d.amount, rowSign),
      kind: d.kind,
      unitId: d.unit || null,
      memberId: d.member,
      fundId: d.fund || null,
      category: d.category || null,
      forMonths: months,
      monthsBy: months ? "person" : null,
      vendorId: d.vendor || null,
      otherRowId: d.otherRow,
      note: d.note,
      loanId: d.loan || null,
      suggestedFrom: d.suggestedFrom as LineDraft["suggestedFrom"],
      suggestedReason: d.suggestedFrom ? (d.suggestedReason ?? null) : null,
    },
    { accountFundId, fundsOn, loanFunds },
  );
}

/** A line as the routes take it: dollars, `forMonths` as `[{ month, amount }]`. */
export function wireLine(l: LineDraft) {
  const { amountCents, unitId, memberId, fundId, vendorId, otherRowId, forMonths, loanId, ...rest } = l;
  return {
    ...rest,
    amount: amountCents / 100,
    unit: unitId ?? null,
    member: memberId ?? null,
    fund: fundId ?? null,
    vendor: vendorId ?? null,
    otherRow: otherRowId ?? null,
    loan: loanId ?? null,
    forMonths: forMonths?.map((m) => ({ month: m.month, amount: m.cents / 100 })) ?? null,
  };
}

export interface EditorContext {
  startDate: string | null;
  fundsOn: boolean;
  yearClosed: boolean;
  units: ReadonlySet<string>;
  funds: ReadonlySet<string>;
  loans: ReadonlySet<string>;
}

export const contextOf = (a: YearAnswer): EditorContext => ({
  startDate: a.startDate,
  fundsOn: a.fundsOn,
  yearClosed: a.state === "closed",
  units: new Set(a.units.map((u) => u.id)),
  funds: new Set(a.funds.map((f) => f.id)),
  loans: new Set((a.loans ?? []).map((l) => l.id)),
});

/** Why the routes would refuse these lines on this row, in their words; null when they would not. */
export function refusalText(row: PastRow, lines: LineDraft[], ctx: EditorContext): string | null {
  const bad = lines.findIndex((l) => !Number.isInteger(l.amountCents) || l.forMonths?.some((m) => !Number.isInteger(m.cents)));
  if (bad >= 0) return lines.length > 1 ? `Line ${bad + 1}: Enter an amount.` : "Enter an amount.";
  const r = lineRefusal({ amountCents: toCents(row.amount), date: row.date, source: row.uploaded ? "upload" : "plaid" }, lines, ctx);
  if (!r) return null;
  const at = r.lineIndex != null && lines.length > 1 ? `Line ${r.lineIndex + 1}: ` : "";
  return `${at}${REFUSAL_TEXT[r.reason]}`;
}

/** The cents the lines still have to account for, in the row's direction; 0 when they add up. */
export function leftCents(row: PastRow, drafts: readonly DraftLine[]): number {
  const sign = Math.sign(row.amount) || 1;
  const used = drafts.reduce((s, d) => s + (signedCents(d.amount, sign) || 0), 0);
  return (toCents(row.amount) - used) * sign;
}

/** `amount` split evenly over the chosen months, the odd cents on the last. */
export function spreadOver(months: string[], amountCents: number): Array<{ month: string; amount: string }> {
  if (!months.length) return [];
  const each = Math.trunc(amountCents / months.length);
  return months.map((month, i) => ({ month, amount: amountText(i === months.length - 1 ? amountCents - each * (months.length - 1) : each) }));
}

/** Months a line can name: owner payments before the start, paid ahead from it. */
export function monthChoices(kind: LineKind, startDate: string | null, year: number): string[] {
  if (!startDate || !HOME_KINDS.has(kind)) return [];
  const [sy, sm] = [Number(startDate.slice(0, 4)), Number(startDate.slice(5, 7))];
  const at = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
  const start = sy * 12 + (sm - 1);
  if (kind === "paid_ahead") return Array.from({ length: 24 }, (_, i) => at(start + i));
  if (kind !== "owner_payment") return [];
  const first = (year - 2) * 12;
  return Array.from({ length: Math.max(start - first, 0) }, (_, i) => at(first + i));
}

// ── The year's report (summary, grid, comparison) ───────────────────────────

export type ReportAnswer = YearSummary & {
  orgName: string | null;
  startDate: string | null;
  canEditRecords: boolean;
  closed: boolean;
  compare: (Comparison & { storedOn: number; enteredAt: string; enteredByName: string | null }) | null;
  rows: Record<string, { date: string; name: string; cents: number; accountId: string | null; year: number }>;
  hasRates: boolean;
  fundFigures: FundFigures;
  openingFundsTyped: Record<string, number> | null;
};

/** A total the person tapped, to list its rows. */
export interface OpenFigure {
  title: string;
  figure: Figure;
}

// ── Past rates (§6.1) ───────────────────────────────────────────────────────

export interface RateWire {
  id: string;
  fromMonth: string;
  stream: RateStream;
  scope: RateScope;
  units: string[];
  method: RateMethod;
  amount: number;
  unitAmounts: Record<string, number> | null;
  frequency: RateFrequency;
  dueDate: string | null;
  title: string;
  fundLines: RateFundLine[];
  basis: "record" | "from_payments";
}

export interface RatesAnswer {
  canEdit: boolean;
  startDate: string | null;
  /** YYYY-MM: rates reaching it are read only. */
  closedThrough: string | null;
  /** Months shared with owners: a rate reaching them is read only. */
  sharedMonths?: string[];
  rates: RateWire[];
  units: Array<{ id: string; label: string }>;
  funds: Array<{ id: string; name: string; kind: string | null }>;
}

export interface RateSuggestion {
  fromMonth: string;
  amount: number;
  units: string[];
  of: number;
  text: string;
}

export const STREAM_LABELS: Readonly<Record<RateStream, string>> = { dues: "Dues", assessment: "Assessment" };
export const FREQUENCY_LABELS: Readonly<Record<RateFrequency, string>> = {
  monthly: "a month",
  quarterly: "a quarter",
  yearly: "a year",
  quarterly_monthly: "a quarter, billed monthly",
  yearly_monthly: "a year, billed monthly",
  once: "once",
};
export const METHOD_LABELS: Readonly<Record<RateMethod, string>> = { equal: "The same for every home", unit_rate: "Each home's own dues rate", percent_interest: "Shared by percentage interest" };

/** A rate as the pure rules read it. */
export function rateOfWire(r: RateWire): PastRate {
  return {
    id: r.id,
    fromMonth: r.fromMonth,
    scope: r.scope,
    unitIds: r.units,
    method: r.method,
    amountCents: toCents(r.amount),
    unitAmounts: r.unitAmounts ? Object.fromEntries(Object.entries(r.unitAmounts).map(([u, d]) => [u, toCents(d)])) : null,
    frequency: r.frequency,
    dueDate: r.dueDate,
    title: r.title,
    fundLines: r.fundLines,
    stream: r.stream,
    basis: r.basis,
  };
}

/** Why the route would refuse the rate, in its words; null when it would not. */
export function rateProblem(r: RateWire, sheet: Pick<RatesAnswer, "units" | "funds">): string | null {
  const reason = rateRefusal(rateOfWire(r), { units: new Set(sheet.units.map((u) => u.id)), funds: new Set(sheet.funds.map((f) => f.id)) });
  return reason ? RATE_REFUSAL_TEXT[reason] : null;
}

/** "Every home", "Units 3A, 3B", "Unit 7". */
export function whoOf(r: Pick<RateWire, "scope" | "units">, units: ReadonlyArray<{ id: string; label: string }>): string {
  if (r.scope === "all") return "Every home";
  const names = r.units.map((id) => units.find((u) => u.id === id)?.label ?? "Unit");
  return names.length > 3 ? `${names.length} homes` : names.join(", ");
}

/** "Operating $320.00 · Reserve 20%". */
export function fundLinesText(r: Pick<RateWire, "fundLines">, funds: ReadonlyArray<{ id: string; name: string }>): string {
  if (!r.fundLines.length) return "No fund set";
  const name = (id: string) => funds.find((f) => f.id === id)?.name ?? "Fund";
  return r.fundLines.map((l) => `${name(l.fundId)} ${l.bps != null ? `${(l.bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%` : `$${((l.cents ?? 0) / 100).toFixed(2)}`}`).join(" · ");
}

// ── Split by Fund (§6.2) ────────────────────────────────────────────────────

export interface SplitAnswer {
  rows: Array<{ rowId: string; unit: string; lines: Array<ReturnType<typeof wireLine>>; why: string[] }>;
  skipped: Array<{ rowId: string; reason: string; message: string }>;
  totals: { funds: Array<{ fund: string | null; amount: number }>; paidAhead: number; unexplained: number };
}

// ── Into the books (PB.7, §9) ───────────────────────────────────────────────

/** `GET years/:year/books`, money in cents. */
export interface IntoBooksAnswer {
  year: number;
  startDate: string | null;
  booksOpen: boolean;
  lastYear: number | null;
  isLastYear: boolean;
  canAsk: boolean;
  canClose: boolean;
  canReopen: boolean;
  closed: boolean;
  closedWords: string | null;
  reopenedReason: string | null;
  closeProblems: CloseProblem[];
  adjustments: { funds: AdjustmentProposal[]; availableCents: number } | null;
  /** PB.7b: each home's balance by the funds it is behind in; `fallbackWords` says why it all went to Operating. */
  broughtForward: Array<BroughtForwardProposal & { funds: Array<{ fundId: string; name: string; cents: number }>; fallback: BroughtForwardFallback | null; fallbackWords: string | null }>;
  paidAhead: Array<PaidAheadProposal & { creditedWords: string | null }>;
  lists: Array<{ approvalId: string; batch: "paid_ahead" | "brought_forward"; count: number; cents: number; status: string; mine: boolean }>;
  asked: Array<{ id: string; kind: string; status: string; fundId: string | null; unitId: string | null; amountCents: number; postedAt: string | null }>;
  defaultDocumentId: string | null;
}

export const BROUGHT_FORWARD_WORDS: Readonly<Record<BroughtForwardState, string>> = {
  ask: "To bring forward",
  waiting: "Waiting for the board",
  brought: "Brought forward",
  more_than_owed: "Brought forward more than the statements show: for a person to look at",
  overpaid: "Paid more than owed: for a person to look at",
  no_owner: "No owner on the start date",
  settled: "Owes nothing",
};

export const PAID_AHEAD_WORDS: Readonly<Record<PaidAheadState, string>> = {
  ask: "To credit",
  credited: "Credited",
  less_than_credited: "Credited more than the statements show: for a person to look at. A credit is never taken back here.",
  no_owner: "No owner on the start date",
};

/** Proposals the board can be asked for, and their total. */
export function askable<T extends { state: string; proposedCents: number }>(list: readonly T[]): { list: T[]; cents: number } {
  const ask = list.filter((p) => p.state === "ask");
  return { list: ask, cents: ask.reduce((s, p) => s + p.proposedCents, 0) };
}

// ── Review with the Assistant (PB.8a, §2.2a) ────────────────────────────────

export interface ReviewSuggestionWire {
  rowId: string;
  reason: string;
  /** Split by Fund's arithmetic, when the home's payment was split from the rates. */
  why: string[];
  lines: Array<ReturnType<typeof wireLine>>;
  /** Why the routes would refuse these lines as they stand; edit before accepting. */
  problem: string | null;
}

export interface ReviewAnswer {
  suggestions: ReviewSuggestionWire[];
  lookAt: Array<{ rowIds: string[]; text: string }>;
  reviewed: number;
  unexplained: number;
  more: number;
  credits: number;
}

/** A suggestion's lines as the row shows them (not confirmed), for the editor to start from. */
export function suggestedRowLines(s: ReviewSuggestionWire): RowLine[] {
  return s.lines.map((l, i) => ({
    id: `suggested-${s.rowId}-${i}`,
    amount: l.amount,
    kind: l.kind,
    unit: l.unit,
    member: null,
    fund: l.fund,
    category: l.category ?? null,
    forMonths: l.forMonths,
    monthsBy: l.monthsBy ?? null,
    vendor: null,
    otherRow: null,
    note: l.note ?? null,
    suggestedFrom: "assistant",
    suggestedReason: s.reason,
    confirmed: false,
  }));
}

/** What reading a sentence on a question answers (Q3): the question's place in the list sent, or why it could not be read. */
export type SayResult = { said: { index: number; answer: SaidAnswer } | null } | { error: string };
