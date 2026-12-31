/**
 * Earlier history for owners (docs/spec-past-books.md §10, plan §2.7, package
 * PB.7a). Pure: one home, one shared past year, the owner's own ownership of
 * the home, and what the worksheet confirmed (or the reference ledger loaded).
 *
 * What it answers: months with what was owed, what was paid, the day and the
 * method word (check, Zelle, bank transfer); a reference ledger's dated rows;
 * the year's foot; the link to a balance brought forward. What it never
 * answers: the bank's wording, the payer's name, the account, a note, a fund
 * split, another home, a row a person has not confirmed, or anything dated
 * outside the owner's own ownership (a buyer does not read the seller's
 * payments).
 *
 * It is reference only. No balance, statement, notice or books-check reader
 * imports it (tests/shared/earlier-history-imports.test.ts): a past year can
 * never change a live figure.
 *
 * A shared month may hold rows not labelled yet, so a statements year also
 * carries the community's money in and out for the shared months (totals
 * only) and whether any money in is not matched to a home.
 */
import { methodFromRow } from "../bank/record-from-row";
import { pastYearFigures } from "../bank/past-year-figures";
import { unlabelledCents, type PastBankRow } from "../bank/past-summary";
import { monthSpan } from "../bank/past-sharing";
import { lacksHome } from "../bank/row-lines";
import { shiftMonth } from "../finance/month-sources";

// ── Inputs ──────────────────────────────────────────────────────────────────

/** One stretch of owning the home: YYYY-MM-DD, both ends kept; null = open. */
export interface Ownership {
  start: string | null;
  end: string | null;
}

/** A worksheet line with the date and wording of its bank row. The wording is read for the method word only. */
export interface HistoryLine {
  kind: string;
  unitId: string | null;
  cents: number;
  forMonths: ReadonlyArray<{ month: string; cents: number }> | null;
  confirmed: boolean;
  confirmedAt?: string | null;
  /** The bank row: two lines of one row (dues and an assessment) are one payment to the owner. */
  rowId?: string | null;
  rowDate: string;
  rowName?: string | null;
  rowMerchant?: string | null;
}

/** What the home owed in a month, from the past rates (`owedTable`). */
export interface HistoryOwedMonth {
  month: string;
  lines: ReadonlyArray<{ title: string; cents: number }>;
}

/** A reference-ledger row (`past_reference_rows`) of this home. */
export interface HistoryReferenceRow {
  date: string;
  description: string | null;
  chargedCents: number;
  paidCents: number;
  changedAt?: string | null;
}

export interface EarlierHistoryInput {
  year: number;
  source: "statements" | "reference_ledger";
  unitId: string;
  unitLabel: string;
  /** The fiscal year's months before the books' start (`monthsOfYear`), cut to the ones owners see. */
  months: readonly string[];
  /**
   * The last month owners see of the year (docs/spec-finance-year-parts.md
   * §3.7): a payment dated after it is left out, even for a month they see.
   * Null: the year was shared before sharing went by month, so nothing is cut.
   */
  through?: string | null;
  /** Months after `through` owners see from a later year: a payment dated in one is shown. */
  laterMonths?: ReadonlySet<string>;
  /** Later months of this year, before the books' start, are not shared. */
  part?: boolean;
  /** Months before the books' start follow `through` that owners do not see, so a payment may be held back. */
  moreToCome?: boolean;
  /** The owner's ownership of this home. Empty: the home is not theirs. */
  ownership: readonly Ownership[];
  /** Statements: the home's worksheet lines (any year; months decide). */
  lines?: readonly HistoryLine[];
  /** Statements: what the home owed per month; null with no past rates. */
  owed?: readonly HistoryOwedMonth[] | null;
  /** Reference ledger: the home's rows of this year. */
  reference?: readonly HistoryReferenceRow[];
  /** Posted brought-forward balances on this home from this year. */
  broughtForward?: ReadonlyArray<{ cents: number; postedAt: string | null }>;
  /** When the board shared the year. */
  sharedAt?: string | null;
  /** Statements: the community's totals for `months`; absent where owners do not see Finances. */
  community?: EarlierCommunity | null;
  /** Statements: some money in is not matched to a home (`unmatchedMoneyIn`). */
  unmatched?: boolean;
  /** When lines of the community's rows in `months` were confirmed: a label after sharing changes what owners see. */
  labelledAt?: ReadonlyArray<string | null>;
}

// ── Output ──────────────────────────────────────────────────────────────────

export type MethodWord = "Check" | "Zelle" | "Bank transfer";

export interface EarlierPayment {
  date: string;
  cents: number;
  method: MethodWord;
}

export interface EarlierMonth {
  month: string;
  /** "January". */
  label: string;
  owedCents: number;
  /** The month's charges by title, when there is more than one ("Dues", "Roof"). */
  owedParts: Array<{ title: string; cents: number }>;
  paidCents: number;
  payments: EarlierPayment[];
  /** The owner held the home for part of the month only. */
  partOwned: boolean;
}

export interface EarlierEntry {
  date: string;
  description: string;
  chargedCents: number;
  paidCents: number;
}

/** The community's money in the shared months of one year, in cents. Totals only. */
export interface EarlierCommunity {
  /** "January to March 2027". */
  span: string;
  inCents: number;
  outCents: number;
  /** The parts of each not labelled yet. */
  unlabelledInCents: number;
  unlabelledOutCents: number;
}

export interface EarlierYear {
  year: number;
  unitId: string;
  unitLabel: string;
  source: "statements" | "reference_ledger";
  /** "2027", or "2027, through February" while later months are not shared. */
  title: string;
  heading: string;
  /** "Shown from Jun 15, 2026, when the home became yours." */
  ownedWords: string | null;
  months: EarlierMonth[];
  /** Money that is not a month's: paid ahead for after the start, a refund. */
  extras: Array<{ date: string; label: string; cents: number }>;
  entries: EarlierEntry[];
  owedCents: number;
  paidCents: number;
  /** owed − paid: above 0 short, below 0 paid more. */
  differenceCents: number;
  footWords: string;
  /** "Payments that reached the bank after February 28, 2027 are not shown yet." */
  laterWords: string | null;
  /** Statements only: the link to the live account, or, once the whole year is shared, that nothing was carried. */
  broughtForwardWords: string | null;
  /** The year changed after the board shared it: "Updated Mar 4". */
  updatedWords: string | null;
  /** Null for a reference ledger, and where owners do not see Finances. */
  community: EarlierCommunity | null;
  /** Money in is waiting to be matched, so a month with no payment is not called unpaid. */
  unmatched: boolean;
}

/** An owner's Something Looks Wrong note on a shared year, with the board's answer. */
export interface EarlierNote {
  id: string;
  year: number;
  unitId: string | null;
  note: string;
  hasPhoto: boolean;
  state: "open" | "answered";
  answer: string | null;
  answeredAt: string | null;
  sentAt: string | null;
}

/** What the owner's route answers. */
export interface EarlierHistoryAnswer {
  years: EarlierYear[];
  notes: EarlierNote[];
}

// ── Words ───────────────────────────────────────────────────────────────────

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

export const usdText = (c: number): string =>
  `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Jan 15, 2027". */
export const dayText = (d: string): string => `${SHORT[Number(d.slice(5, 7)) - 1] ?? ""} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

export const STATEMENTS_HEADING = "From the association's bank statements. For reference; not part of your balance.";
export const REFERENCE_HEADING = "From the association's earlier records. For reference; not part of your balance.";
export const NOTHING_CARRIED = "No balance was carried into your account from this year.";

/** The method word from the bank's wording. The wording itself never leaves. */
export function methodWord(row: { rowName?: string | null; rowMerchant?: string | null }): MethodWord {
  if (/zelle/i.test(`${row.rowName ?? ""} ${row.rowMerchant ?? ""}`)) return "Zelle";
  return methodFromRow({ name: row.rowName, merchant: row.rowMerchant }) === "check" ? "Check" : "Bank transfer";
}

// ── The community's totals ─────────────────────────────────────────────────

/** A past bank row with its lines, as the totals read it: no wording, payer or account. */
export type TotalsRow = Pick<PastBankRow, "id" | "date" | "cents" | "lines">;

/**
 * Money in and out over `months` of one fiscal year, counted as Finances counts
 * it (`pastYearFigures` by bank day): transfers between the community's own
 * accounts and Not ours are left out; money no confirmed line covers is in the
 * total and named apart.
 */
export function communityTotals(year: number, startMonth: number, months: readonly string[], rows: readonly TotalsRow[]): EarlierCommunity | null {
  if (!months.length) return null;
  const shown = new Set(months);
  const entries = pastYearFigures({ year, startMonth, rows: rows as PastBankRow[], datedBy: "bank" }).filter((e) => shown.has(e.date.slice(0, 7)));
  const sum = (direction: "in" | "out", unlabelled = false) =>
    entries.reduce((s, e) => (e.direction === direction && (!unlabelled || e.category === "not_labelled") ? s + Math.round(e.amount * 100) : s), 0);
  const sorted = [...months].sort();
  return {
    span: monthSpan(sorted[0]!, sorted.at(-1)!),
    inCents: sum("in"),
    outCents: sum("out"),
    unlabelledInCents: sum("in", true),
    unlabelledOutCents: sum("out", true),
  };
}

/**
 * Whether any money in that owners may be waiting for is not matched to a
 * home: not labelled, or an assessment with no home. A payment for a month
 * arrives from about the month before it onwards, so it looks at every shared
 * month from the one before `months` begin.
 */
export function unmatchedMoneyIn(months: readonly string[], shared: ReadonlySet<string>, rows: readonly TotalsRow[]): boolean {
  if (!months.length) return false;
  const from = shiftMonth([...months].sort()[0]!, -1);
  const seen = new Set([...shared, ...months]);
  return rows.some((r) => {
    const month = r.date.slice(0, 7);
    if (r.cents <= 0 || month < from || !seen.has(month)) return false;
    return unlabelledCents(r) > 0 || r.lines.some((l) => l.confirmed && l.cents > 0 && lacksHome(l));
  });
}

// ── The ownership cut ───────────────────────────────────────────────────────

const day = (d: string | null | undefined): string | null => (d ? String(d).slice(0, 10) : null);

/** The owner held the home on this day. */
export function ownedOn(date: string, ownership: readonly Ownership[]): boolean {
  const d = date.slice(0, 10);
  return ownership.some((o) => (!o.start || day(o.start)! <= d) && (!o.end || d <= day(o.end)!));
}

const lastDayOf = (ym: string): string => {
  const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** How much of the month the owner held: none, part or all. */
export function monthOwned(ym: string, ownership: readonly Ownership[]): "none" | "part" | "all" {
  const first = `${ym}-01`;
  const last = lastDayOf(ym);
  let part = false;
  for (const o of ownership) {
    const s = day(o.start);
    const e = day(o.end);
    if ((s && s > last) || (e && e < first)) continue;
    if ((!s || s <= first) && (!e || e >= last)) return "all";
    part = true;
  }
  return part ? "part" : "none";
}

// ── The reader ──────────────────────────────────────────────────────────────

const OWNER_PAYMENT = "owner_payment";

function footOf(owed: number, paid: number, source: EarlierHistoryInput["source"]): string {
  const diff = owed - paid;
  if (source === "reference_ledger") {
    if (diff > 0) return `Charged ${usdText(owed)}, paid ${usdText(paid)}. Short by ${usdText(diff)}.`;
    if (diff < 0) return `Charged ${usdText(owed)}, paid ${usdText(paid)}. Paid ${usdText(-diff)} more than charged.`;
    return `Charged ${usdText(owed)}, paid ${usdText(paid)}.`;
  }
  if (diff > 0) return `Short by ${usdText(diff)}`;
  if (diff < 0) return `Paid ${usdText(-diff)} more than owed`;
  return paid ? "Paid in full" : "Nothing owed";
}

function ownedWordsOf(input: EarlierHistoryInput, first: string, last: string): string | null {
  const from = input.ownership.map((o) => day(o.start)).filter((s): s is string => !!s && s > first && s <= last).sort()[0];
  const to = input.ownership.map((o) => day(o.end)).filter((e): e is string => !!e && e >= first && e < last).sort().at(-1);
  if (from && to) return `Shown from ${dayText(from)} to ${dayText(to)}, while the home was yours.`;
  if (from) return `Shown from ${dayText(from)}, when the home became yours.`;
  if (to) return `Shown up to ${dayText(to)}, while the home was yours.`;
  return null;
}

/**
 * One owner's year for one home, or null when they held the home on no day of
 * the year. Suggestions (lines no person confirmed) read as nothing.
 */
export function earlierHistory(input: EarlierHistoryInput): EarlierYear | null {
  const months = [...input.months].sort();
  if (!months.length || !input.ownership.length) return null;
  const first = `${months[0]}-01`;
  const last = lastDayOf(months.at(-1)!);
  const owned = new Map(months.map((m) => [m, monthOwned(m, input.ownership)] as const));
  if (![...owned.values()].some((o) => o !== "none")) return null;

  const through = input.source === "statements" ? (input.through ?? null) : null;
  const part = !!through && input.part === true;
  const throughWord = through ? MONTHS[Number(through.slice(5, 7)) - 1]! : "";
  const cutAfter = through ? lastDayOf(through) : null;
  const base = {
    year: input.year,
    title: part ? `${input.year}, through ${throughWord}` : String(input.year),
    unitId: input.unitId,
    unitLabel: input.unitLabel,
    source: input.source,
    ownedWords: ownedWordsOf(input, first, last),
  };
  const updated = (dates: Array<string | null | undefined>): string | null => {
    const shared = input.sharedAt ?? null;
    if (!shared) return null;
    const latest = dates.filter((d): d is string => !!d && d > shared).sort().at(-1);
    return latest ? `Updated ${dayText(latest).replace(/, \d{4}$/, "")}` : null;
  };

  if (input.source === "reference_ledger") {
    const rows = (input.reference ?? []).filter((r) => r.date >= first && r.date <= last && ownedOn(r.date, input.ownership)).sort((a, b) => a.date.localeCompare(b.date));
    const owedCents = rows.reduce((s, r) => s + r.chargedCents, 0);
    const paidCents = rows.reduce((s, r) => s + r.paidCents, 0);
    return {
      ...base,
      heading: REFERENCE_HEADING,
      months: [],
      extras: [],
      entries: rows.map((r) => ({ date: r.date, description: (r.description ?? "").trim() || "Entry", chargedCents: r.chargedCents, paidCents: r.paidCents })),
      owedCents,
      paidCents,
      differenceCents: owedCents - paidCents,
      footWords: footOf(owedCents, paidCents, "reference_ledger"),
      laterWords: null,
      broughtForwardWords: null,
      updatedWords: updated(rows.map((r) => r.changedAt)),
      community: null,
      unmatched: false,
    };
  }

  const shown = months.filter((m) => owned.get(m) !== "none");
  const inYear = new Set(shown);
  const owedBy = new Map((input.owed ?? []).map((m) => [m.month, m.lines] as const));
  const byMonth = new Map<string, EarlierMonth>(
    shown.map((m) => {
      const lines = (owedBy.get(m) ?? []).filter((l) => l.cents > 0);
      return [m, {
        month: m,
        label: MONTHS[Number(m.slice(5, 7)) - 1]!,
        owedCents: lines.reduce((s, l) => s + l.cents, 0),
        owedParts: lines.length > 1 ? lines.map((l) => ({ title: l.title, cents: l.cents })) : [],
        paidCents: 0,
        payments: [],
        partOwned: owned.get(m) === "part",
      }];
    }),
  );
  const extras: EarlierYear["extras"] = [];
  const used: Array<string | null | undefined> = [];
  const rowOf = new Map<string, EarlierPayment>();

  for (const l of input.lines ?? []) {
    if (!l.confirmed || l.unitId !== input.unitId) continue;
    const date = l.rowDate.slice(0, 10);
    // Nothing from before or after the owner held the home: not the seller's, not the buyer's.
    if (!ownedOn(date, input.ownership)) continue;
    // Nor from a month the board has not shared.
    if (cutAfter && date > cutAfter && !input.laterMonths?.has(date.slice(0, 7))) continue;
    const method = methodWord(l);
    if (l.kind === OWNER_PAYMENT) {
      const parts = l.forMonths?.length ? l.forMonths : [{ month: date.slice(0, 7), cents: l.cents }];
      for (const p of parts) {
        const m = byMonth.get(p.month);
        if (!m || !inYear.has(p.month)) continue;
        m.paidCents += p.cents;
        const same = l.rowId ? rowOf.get(`${p.month}|${l.rowId}`) : undefined;
        if (same) same.cents += p.cents;
        else {
          const pay = { date, cents: p.cents, method };
          m.payments.push(pay);
          if (l.rowId) rowOf.set(`${p.month}|${l.rowId}`, pay);
        }
        used.push(l.confirmedAt);
      }
    } else if (date >= first && date <= last && (l.kind === "paid_ahead" || l.kind === "owner_refund")) {
      extras.push({ date, label: l.kind === "paid_ahead" ? "Paid ahead, for after this year" : "Refunded to you", cents: l.cents });
      used.push(l.confirmedAt);
    }
  }
  for (const m of byMonth.values()) m.payments.sort((a, b) => a.date.localeCompare(b.date));
  extras.sort((a, b) => a.date.localeCompare(b.date));

  const list = [...byMonth.values()];
  const owedCents = list.reduce((s, m) => s + m.owedCents, 0);
  const paidCents = list.reduce((s, m) => s + m.paidCents, 0);
  const carried = (input.broughtForward ?? []).filter((b) => b.cents > 0);
  const carriedCents = carried.reduce((s, b) => s + b.cents, 0);
  const unmatched = input.unmatched === true;
  // With money still to match, a short year is not called short.
  const foot = unmatched && owedCents > paidCents ? `${usdText(owedCents - paidCents)} with no payment matched yet` : footOf(owedCents, paidCents, "statements");
  const carriedOn = carried.map((b) => day(b.postedAt)).filter((d): d is string => !!d).sort()[0];
  return {
    ...base,
    heading: STATEMENTS_HEADING,
    months: list,
    extras,
    entries: [],
    owedCents,
    paidCents,
    differenceCents: owedCents - paidCents,
    footWords: part ? `Through ${throughWord}: ${foot[0]!.toLowerCase()}${foot.slice(1)}` : foot,
    laterWords: cutAfter && (part || input.moreToCome) ? `Payments that reached the bank after ${throughWord} ${Number(cutAfter.slice(8))}, ${cutAfter.slice(0, 4)} are not shown yet.` : null,
    broughtForwardWords: carriedCents
      ? `${usdText(carriedCents)} was added to your account${carriedOn ? ` on ${dayText(carriedOn)}` : ""} as Balance brought forward.`
      : part ? null : NOTHING_CARRIED,
    updatedWords: updated([...used, ...(input.labelledAt ?? [])]),
    community: input.community ?? null,
    unmatched,
  };
}

export interface OwnerLink {
  unitId: string | null;
  memberType?: string | null;
  memberDefault?: string | null;
  start?: string | null;
  end?: string | null;
  archived?: boolean;
}

const isOwnerLink = (l: OwnerLink): boolean => !!l.unitId && !l.archived && (l.memberType ?? l.memberDefault ?? null) === "owner";

/**
 * A tenant, a representative or nobody: only an owner's own links count. A
 * link with no start date is not shown at all (PB.9, Peter 2026-12-13): when
 * the owner took over is unknown, so the history is not theirs to read yet.
 */
export function ownershipOf(links: ReadonlyArray<OwnerLink>): Map<string, Ownership[]> {
  const out = new Map<string, Ownership[]>();
  for (const l of links) {
    if (!isOwnerLink(l) || !day(l.start)) continue;
    out.set(l.unitId!, [...(out.get(l.unitId!) ?? []), { start: day(l.start), end: day(l.end) }]);
  }
  return out;
}

/**
 * The homes with an owner link that has no start date and reaches the year
 * (no end, or an end on or after its first day). Share with Owners is refused
 * while there are any: those owners would see nothing.
 */
export function homesWithoutStart(links: ReadonlyArray<OwnerLink>, firstDay: string): string[] {
  const out = new Set<string>();
  for (const l of links) {
    if (!isOwnerLink(l) || day(l.start)) continue;
    const end = day(l.end);
    if (end && end < firstDay) continue;
    out.add(l.unitId!);
  }
  return [...out];
}
