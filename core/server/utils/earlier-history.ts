/**
 * Earlier history for owners (package PB.7a, docs/spec-past-books.md §10, §11,
 * §13; plan §2.7). The reads behind three readers of one pure builder
 * (`earlierHistory`):
 *
 *   ownerHistory     GET /api/org/my-account/earlier-history: the caller's own
 *                    homes, own ownership dates, shared years only
 *   previewHistory   GET past-books/years/:year/owner-view: one home as its
 *                    owner will see it, shared or not (admins, the Treasurer)
 *   (share, notes and the reference ledger below write)
 *
 * Nothing here is read by a balance, a statement, a notice or the books check
 * (tests/shared/earlier-history-imports.test.ts). Sharing sends nothing: an
 * owner finds the year on My account. A note's answer shows there too.
 *
 * A statements year is shared by month, from its first month with records
 * (docs/spec-finance-year-parts.md §4); a reference ledger is shared whole.
 * A shared month may hold rows not labelled yet: the owner then reads the
 * community's totals, where it lets owners see Finances, and no "Not paid"
 * while money in is unmatched. Those reads take no bank wording or account.
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { readFile } from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { communityTotals, dayText, earlierHistory, homesWithoutStart, ownershipOf, unmatchedMoneyIn, type EarlierNote, type EarlierYear, type HistoryLine, type Ownership, type TotalsRow } from "#core/shared/money/earlier-history";
import { matchReferenceHomes, parseReferenceLedger, type ReferenceRow } from "#core/shared/bank/reference-ledger";
import { monthsOfYear, type PastStatement } from "#core/shared/bank/past-summary";
import { monthSpan, shareChoicesOf, sharedStateWords, shareMonthsOf, type ShareMonth } from "#core/shared/bank/past-sharing";
import { lockedMonthsOf, sharedMonthsOf, shiftMonth } from "#core/shared/finance/month-sources";
import { monthName } from "#core/shared/finance/month-totals";
import { pastRowsFilter } from "#core/shared/bank/past-rows";
import { isPastRow } from "#core/shared/bank/row-lines";
import { owedTable, pastRateOf } from "#core/shared/bank/past-rates";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { buildPastYearSharedEntry } from "#core/shared/ledger/entries";
import { bankRefId, booksStartFrom, booksStartSpecs, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { overridesOf, RATE_FIELDS, UNIT_FACT_FIELDS } from "#core/server/utils/past-rate-routes";
import { pastBooksGate, refusePast, type PastBooksViewer } from "#core/server/utils/past-books";
import { yearScopeKey } from "#core/server/utils/past-lines";
import { unitWords } from "#core/server/utils/my-account";
import { orgToday, ownedSinceRefusal, writeOwnedSince } from "#core/server/utils/owned-since";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { storeRecordUpload } from "#core/server/utils/private-uploads";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { orgName } from "#core/server/utils/org-name";

const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const deleteItems = (...a: unknown[]) => (sdk as any).deleteItems(...a);

/** The kinds of line an owner's history reads. Every other kind is the board's. */
export const OWNER_LINE_KINDS = ["owner_payment", "paid_ahead", "owner_refund"] as const;

export const SHARE_YEAR_FIELDS = ["id", "year", "source", "state", "closed_at", "shared_at", "shared_by", "unshared_at", "shared_through", "overrides"] as const;

/** Any month of the year is shared: shared and not taken back. */
export const isShared = (y: { shared_at?: unknown; unshared_at?: unknown } | null | undefined): boolean => !!y?.shared_at && !y?.unshared_at;

const sharedFilter = (orgId: string) => ({ organization: { _eq: orgId }, shared_at: { _nnull: true }, unshared_at: { _null: true } });

// ── The history of some homes in some years ─────────────────────────────────

interface Home {
  unitId: string;
  ownership: Ownership[];
}

/** The read a year's earliest past row date comes from: its first month with records. */
const firstRowKey = (year: unknown) => `histFirst${Number(year)}`;

/** The reads the builder needs for these homes and years, beside the caller's. */
function historySpecs(orgId: string, unitIds: readonly string[], years: readonly Record<string, any>[], startMonth: number): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  const statementYears = years.filter((y) => y.source !== "reference_ledger").map((y) => String(y.id));
  const referenceYears = years.filter((y) => y.source === "reference_ledger").map((y) => Number(y.year));
  const units = [...unitIds];
  const firstRows = years.filter((y) => y.source !== "reference_ledger" && y.shared_through).map((y) => {
    const range = fiscalYearRange(Number(y.year), startMonth);
    return [firstRowKey(y.year), {
      collection: "bank_transactions",
      fields: ["id", "date"],
      filter: { ...org, removed_at: { _null: true }, pending: { _eq: false }, date: { _gte: range.start, _lte: range.end } },
      sort: ["date"],
      limit: 1,
    }] as const;
  });
  return {
    ...booksStartSpecs(orgId),
    ...Object.fromEntries(firstRows),
    histUnits: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, limit: -1 },
    ...(statementYears.length
      ? {
        histRates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
        histLines: {
          collection: "bank_row_lines",
          fields: ["id", "kind", "unit", "amount", "for_months", "confirmed_by", "confirmed_at", "row.id", "row.date", "row.name", "row.merchant"],
          filter: {
            ...org,
            unit: { _in: units },
            kind: { _in: [...OWNER_LINE_KINDS] },
            confirmed_by: { _nnull: true },
            row: { removed_at: { _null: true }, pending: { _eq: false } },
          },
          limit: -1,
        },
        // Every past row and its lines, for the community's totals and the money not matched: amounts and labels only.
        histRows: {
          collection: "bank_transactions",
          fields: ["id", "date", "amount", "source"],
          filter: { ...org, removed_at: { _null: true }, pending: { _eq: false } },
          limit: -1,
        },
        histAllLines: {
          collection: "bank_row_lines",
          fields: ["id", "row", "amount", "kind", "unit", "category", "confirmed_by", "confirmed_at"],
          filter: org,
          limit: -1,
        },
        histCarried: {
          collection: "opening_adjustments",
          fields: ["id", "unit", "amount", "fees_amount", "status", "posted_at", "past_year"],
          filter: { ...org, kind: { _eq: "owner" }, status: { _eq: "posted" }, unit: { _in: units }, past_year: { _in: statementYears } },
          limit: -1,
        },
      }
      : {}),
    ...(referenceYears.length
      ? {
        histReference: {
          collection: "past_reference_rows",
          fields: ["id", "year", "unit", "date", "description", "charged", "paid", "date_created", "date_updated"],
          filter: { ...org, unit: { _in: units }, year: { _in: referenceYears } },
          sort: ["date", "id"],
          limit: -1,
        },
      }
      : {}),
  };
}

/** The months of a statements year its owners see, from the first with records; a year with no last month stored keeps every month before the start. */
function shownMonths(read: Record<string, any[]>, y: Record<string, any>, months: readonly string[]): string[] {
  if (!y.shared_through) return [...months];
  const first = (read[firstRowKey(y.year)] ?? []).map((r) => String(r.date).slice(0, 7)).sort()[0];
  return first ? months.filter((m) => m >= first && m <= String(y.shared_through)) : [];
}

/** The past rows with their lines as the totals read them, and when each confirmed line was confirmed. */
function totalsRows(read: Record<string, any[]>): Array<TotalsRow & { labelledAt: Array<string | null> }> {
  const start = booksStartFrom(read);
  const lines = new Map<string, Record<string, any>[]>();
  for (const l of read.histAllLines ?? []) lines.set(String(bankRefId(l.row)), [...(lines.get(String(bankRefId(l.row))) ?? []), l]);
  return (read.histRows ?? [])
    .filter((r) => isPastRow({ date: String(r.date), source: r.source }, start))
    .map((r) => {
      const mine = lines.get(String(r.id)) ?? [];
      return {
        id: String(r.id),
        date: String(r.date).slice(0, 10),
        cents: cents(r.amount),
        // The totals are by bank day and name no fund, so neither is read.
        lines: mine.map((l) => ({ cents: cents(l.amount), kind: String(l.kind), unitId: bankRefId(l.unit), fundId: null, category: l.category ?? null, forMonths: null, confirmed: !!bankRefId(l.confirmed_by) })),
        labelledAt: mine.filter((l) => bankRefId(l.confirmed_by)).map((l) => (l.confirmed_at ?? null) as string | null),
      };
    });
}

/**
 * Every (home, year) the owner held the home in, newest year first. `years`
 * are the ones to build, each with the `shared_through` to show; `shared`
 * every month owners see from Past Years, for a payment that arrived later.
 * `seesFinances`: the community shows Finances to owners, so its totals too.
 */
function historiesFrom(read: Record<string, any[]>, homes: readonly Home[], years: readonly Record<string, any>[], startMonth: number, shared: ReadonlySet<string>, seesFinances: boolean): EarlierYear[] {
  const start = booksStartFrom(read);
  const unitRows = read.histUnits ?? [];
  const label = new Map(unitRows.map((u) => [String(u.id), unitWords(u.unit_number)]));
  const rates = (read.histRates ?? []).map(pastRateOf);
  const facts = unitFactsOf(unitRows);
  const lines: Array<HistoryLine & { id: string }> = (read.histLines ?? []).map((l) => ({
    id: String(l.id),
    kind: String(l.kind),
    unitId: bankRefId(l.unit),
    cents: cents(l.amount),
    forMonths: Array.isArray(l.for_months) ? l.for_months.map((m: any) => ({ month: String(m.month), cents: Number(m.cents ?? 0) })) : null,
    confirmed: !!bankRefId(l.confirmed_by),
    confirmedAt: l.confirmed_at ?? null,
    rowId: bankRefId(l.row),
    rowDate: String(l.row?.date ?? "").slice(0, 10),
    rowName: l.row?.name ?? null,
    rowMerchant: l.row?.merchant ?? null,
  }));
  const overrides = overridesOf(years as Record<string, any>[]);
  const bank = totalsRows(read);
  const out: EarlierYear[] = [];
  for (const y of [...years].sort((a, b) => Number(b.year) - Number(a.year))) {
    const year = Number(y.year);
    const source = y.source === "reference_ledger" ? "reference_ledger" : "statements";
    const before = monthsOfYear(year, startMonth, start);
    const months = source === "statements" ? shownMonths(read, y, before) : before;
    const through = source === "statements" && y.shared_through ? (months.at(-1) ?? null) : null;
    const next = through ? shiftMonth(through, 1) : null;
    const owed = source === "statements" && rates.length && months.length ? owedTable(rates, facts, months, overrides) : null;
    const statements = source === "statements";
    const community = statements && seesFinances ? communityTotals(year, startMonth, months, bank) : null;
    const unmatched = statements && unmatchedMoneyIn(months, shared, bank);
    const inMonths = new Set(months);
    // A label on money in may match it; one on money out shows only in the totals.
    const labelledAt = statements ? bank.filter((r) => inMonths.has(r.date.slice(0, 7)) && (r.cents > 0 || !!community)).flatMap((r) => r.labelledAt) : [];
    for (const h of homes) {
      const built = earlierHistory({
        year,
        source,
        unitId: h.unitId,
        unitLabel: label.get(h.unitId) ?? "Unit",
        months,
        through,
        laterMonths: shared,
        part: !!through && through < before.at(-1)!,
        moreToCome: !!next && !!start && next < start.slice(0, 7) && !shared.has(next),
        ownership: h.ownership,
        lines: lines.filter((l) => l.unitId === h.unitId),
        owed: owed?.get(h.unitId)?.map((m) => ({ month: m.month, lines: m.lines.map((l) => ({ title: l.title, cents: l.cents })) })) ?? null,
        reference: (read.histReference ?? [])
          .filter((r) => Number(r.year) === year && bankRefId(r.unit) === h.unitId)
          .map((r) => ({ date: String(r.date).slice(0, 10), description: r.description ?? null, chargedCents: cents(r.charged ?? 0), paidCents: cents(r.paid ?? 0), changedAt: r.date_updated ?? r.date_created ?? null })),
        broughtForward: (read.histCarried ?? [])
          .filter((a) => bankRefId(a.unit) === h.unitId && bankRefId(a.past_year) === String(y.id))
          .map((a) => ({ cents: cents(a.amount) + cents(a.fees_amount ?? 0), postedAt: a.posted_at ?? null })),
        sharedAt: y.shared_at ?? null,
        community,
        unmatched,
        labelledAt,
      });
      if (built) out.push(built);
    }
  }
  return out;
}

// ── The owner's own ─────────────────────────────────────────────────────────

const NOTE_FIELDS = ["id", "year", "unit", "member", "note", "file", "state", "answer", "answered_at", "date_created"] as const;

const noteOut = (n: Record<string, any>): EarlierNote => ({
  id: String(n.id),
  year: Number(n.year),
  unitId: bankRefId(n.unit),
  note: String(n.note ?? ""),
  hasPhoto: !!bankRefId(n.file),
  state: n.state === "answered" ? "answered" : "open",
  answer: n.answer ?? null,
  answeredAt: n.answered_at ?? null,
  sentAt: n.date_created ?? null,
});

/** Every statement month owners see, over these years. */
const statementMonthsShared = (years: readonly Record<string, any>[], startMonth: number, start: string | null) =>
  sharedMonthsOf(years.filter((y) => y.source !== "reference_ledger") as Array<Record<string, any> & { year: unknown }>, startMonth, start);

/** The caller's own links and the community's shared years: the first read of the owner's route. */
function ownerSpecs(orgId: string, memberId: string): Record<string, any> {
  return {
    ownLinks: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id", "member_type", "start_date", "end_date", "status"],
      filter: { member_id: { id: { _eq: memberId } }, unit_id: { organization: { _eq: orgId } } },
      limit: 200,
    },
    ownPerson: { collection: "hoa_members", fields: ["id", "member_type"], filter: { id: { _eq: memberId }, organization: { _eq: orgId } }, limit: 1 },
    ownOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month", "owners_see_finances"], filter: { id: { _eq: orgId } }, limit: 1 },
    sharedYears: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: sharedFilter(orgId), sort: ["-year"], limit: -1 },
  };
}

function homesOfLinks(read: Record<string, any[]>): Home[] {
  const fallback = read.ownPerson?.[0]?.member_type ?? null;
  const own = ownershipOf(
    (read.ownLinks ?? []).map((l) => ({
      unitId: bankRefId(l.unit_id),
      memberType: l.member_type ?? null,
      memberDefault: fallback,
      start: l.start_date ?? null,
      end: l.end_date ?? null,
      archived: l.status === "archived",
    })),
  );
  return [...own.entries()].map(([unitId, ownership]) => ({ unitId, ownership }));
}

/**
 * An owner's earlier history: the shared months of every year of every home
 * they own or owned, cut to their own ownership. A tenant, a representative or someone
 * with no shared year gets `years: []` after one read.
 */
export async function ownerHistory(orgId: string, memberId: string, unitId: string | null): Promise<{ years: EarlierYear[]; notes: EarlierNote[] }> {
  const first = (await guardBank(() => readItemsBatch(ownerSpecs(orgId, memberId)))) as Record<string, any[]>;
  const homes = homesOfLinks(first).filter((h) => !unitId || h.unitId === unitId);
  const years = first.sharedYears ?? [];
  if (!homes.length || !years.length) return { years: [], notes: [] };
  const startMonth = startMonthOf(first.ownOrg?.[0]);
  const read = (await guardBank(() =>
    readItemsBatch({
      ...historySpecs(orgId, homes.map((h) => h.unitId), years, startMonth),
      ownNotes: {
        collection: "past_year_notes",
        fields: [...NOTE_FIELDS],
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, year: { _in: years.map((y) => Number(y.year)) } },
        sort: ["date_created"],
        limit: 200,
      },
    }),
  )) as Record<string, any[]>;
  const built = historiesFrom(read, homes, years, startMonth, statementMonthsShared(years, startMonth, booksStartFrom(read)), first.ownOrg?.[0]?.owners_see_finances !== false);
  const shown = new Set(built.map((y) => `${y.year}|${y.unitId}`));
  return { years: built, notes: (read.ownNotes ?? []).map(noteOut).filter((n) => shown.has(`${n.year}|${n.unitId}`)) };
}

// ── Preview as an owner (admins, the Treasurer) ─────────────────────────────

/**
 * One home in one year exactly as its owner will see it: cut at the dates of
 * the home's owner today, shared or not. A home with no owner on record shows
 * the whole year, and says so. `through`: as if a statements year were shared
 * through that month; without it, what owners see now, or the whole year while
 * it is not shared.
 */
export async function previewHistory(event: H3Event, orgId: string, year: number, unitId: string, through: string | null = null) {
  const org = { organization: { _eq: orgId } };
  const { read: gate } = await pastBooksGate(event, orgId, "canUpload", "Previewing a home as its owner", {
    write: false,
    specs: {
      pvYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, year: { _eq: year } }, limit: 1 },
      pvShared: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: sharedFilter(orgId), limit: -1 },
      pvOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month", "owners_see_finances"], filter: { id: { _eq: orgId } }, limit: 1 },
      pvUnit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { ...org, id: { _eq: unitId } }, limit: 1 },
      pvLinks: {
        collection: "hoa_member_units",
        fields: ["id", "member_id.id", "member_id.member_type", "member_id.first_name", "member_id.last_name", "member_type", "start_date", "end_date", "status"],
        filter: { unit_id: { _eq: unitId } },
        limit: 200,
      },
    },
  });
  const y = gate.pvYear?.[0];
  if (!y) refusePast(404, "no_year", `${year} is not in Past Years.`);
  if (!gate.pvUnit?.[0]) refusePast(404, "no_home", "That home is not in this community.");
  const today = new Date().toISOString().slice(0, 10);
  const owners = (gate.pvLinks ?? []).filter((l) => l.status !== "archived" && (l.member_type ?? l.member_id?.member_type) === "owner");
  const current = owners.filter((l) => (!l.start_date || String(l.start_date).slice(0, 10) <= today) && (!l.end_date || String(l.end_date).slice(0, 10) >= today));
  const member = current[0]?.member_id ?? null;
  const ownerName = member ? [member.first_name, member.last_name].filter(Boolean).join(" ") || "The owner" : null;
  const ownership: Ownership[] = member
    ? current
        .filter((l) => bankRefId(l.member_id) === bankRefId(member) && l.start_date)
        .map((l) => ({ start: String(l.start_date).slice(0, 10), end: l.end_date ? String(l.end_date).slice(0, 10) : null }))
    : [{ start: null, end: null }];
  // An owner link with no start date shows its owner nothing (PB.9): so does the preview.
  if (member && !ownership.length) {
    return {
      year,
      unitId,
      shared: isShared(y),
      owner: null,
      ownerWords: `${ownerName} has no start date on this home, so they see nothing until the day they took over is added.`,
      history: null,
    };
  }
  const startMonth = startMonthOf(gate.pvOrg?.[0]);
  if (through && (y!.source === "reference_ledger" || !inFiscalYear(through, year, startMonth))) refusePast(400, "bad_month", `Choose a month of ${year}.`);
  // The last month left by an unshared year means nothing; a range not shared yet was changed by nobody since.
  const seen = isShared(y) ? (y!.shared_through ?? null) : null;
  const as: Record<string, any> = { ...y!, shared_through: through ?? seen, shared_at: through && through !== seen ? null : y!.shared_at };
  const read = (await guardBank(() => readItemsBatch(historySpecs(orgId, [unitId], [as], startMonth)))) as Record<string, any[]>;
  const others = (gate.pvShared ?? []).filter((o) => Number(o.year) !== year);
  const history = historiesFrom(read, [{ unitId, ownership }], [as], startMonth, statementMonthsShared(others, startMonth, booksStartFrom(read)), gate.pvOrg?.[0]?.owners_see_finances !== false)[0] ?? null;
  return {
    year,
    unitId,
    shared: isShared(y),
    owner: ownerName,
    ownerWords: member ? null : "No owner on record today: the whole year is shown.",
    history,
  };
}

// ── Share with Owners / Unshare ─────────────────────────────────────────────

const inFiscalYear = (month: string, year: number, startMonth: number): boolean => fiscalYearOf(`${month}-01`, startMonth) === year;

/** The community's owner links with no start date, its fiscal start and its past years: the share check's reads. */
function noStartSpecs(orgId: string): Record<string, any> {
  return {
    nsLinks: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id.id", "unit_id.unit_number", "member_type", "member_id.id", "member_id.member_type", "member_id.first_name", "member_id.last_name", "start_date", "end_date", "status"],
      filter: { unit_id: { organization: { _eq: orgId } }, start_date: { _null: true } },
      limit: -1,
    },
    nsOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month", "timezone", "owners_see_finances"], filter: { id: { _eq: orgId } }, limit: 1 },
    nsYears: { collection: "past_years", fields: ["id", "year"], filter: { organization: { _eq: orgId } }, limit: -1 },
    nsEnded: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id.id", "member_type", "member_id.member_type", "member_id.first_name", "member_id.last_name", "end_date", "status"],
      filter: { unit_id: { organization: { _eq: orgId } }, end_date: { _nnull: true } },
      limit: -1,
    },
  };
}

const listWords = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

const personName = (p: any): string => (p && typeof p === "object" ? [p.first_name, p.last_name].filter(Boolean).join(" ") || "An owner" : "An owner");

const ownerLinkOf = (l: Record<string, any>) => ({
  unitId: bankRefId(l.unit_id),
  memberType: l.member_type ?? null,
  memberDefault: l.member_id?.member_type ?? null,
  start: l.start_date ?? null,
  end: l.end_date ?? null,
  archived: l.status === "archived",
});

export interface NoStartHome {
  unitId: string;
  label: string;
  owners: Array<{ linkId: string; name: string; endDate: string | null }>;
  /** Ownerships of this home recorded as ended since the oldest year began: read before confirming. */
  ended: Array<{ name: string; endDate: string }>;
}

export interface NoStart {
  /** The oldest year in Past Years, and its first day: what "Owned This Home Before" sets. */
  oldestYear: number;
  oldestDay: string;
  homes: NoStartHome[];
}

/** The homes stopping `year` from being shared, in unit order; null when none. */
function noStartOf(read: Record<string, any[]>, year: number): NoStart | null {
  const links = read.nsLinks ?? [];
  const startMonth = startMonthOf(read.nsOrg?.[0]);
  const first = fiscalYearRange(year, startMonth).start;
  const units = homesWithoutStart(links.map(ownerLinkOf), first);
  if (!units.length) return null;
  const oldestYear = Math.min(year, ...(read.nsYears ?? []).map((y) => Number(y.year)));
  const oldestDay = fiscalYearRange(oldestYear, startMonth).start;
  const isOwner = (l: Record<string, any>) => (l.member_type ?? l.member_id?.member_type) === "owner" && l.status !== "archived";
  const homes = units.map((unitId): NoStartHome => {
    const own = links.filter((l) => bankRefId(l.unit_id) === unitId && isOwner(l));
    return {
      unitId,
      label: unitWords(own[0]?.unit_id?.unit_number),
      owners: own
        .map((l) => ({ linkId: String(l.id), name: personName(l.member_id), endDate: l.end_date ? String(l.end_date).slice(0, 10) : null }))
        .filter((o) => !o.endDate || o.endDate >= first),
      ended: (read.nsEnded ?? [])
        .filter((l) => bankRefId(l.unit_id) === unitId && isOwner(l) && String(l.end_date).slice(0, 10) >= oldestDay)
        .map((l) => ({ name: personName(l.member_id), endDate: String(l.end_date).slice(0, 10) })),
    };
  });
  homes.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return { oldestYear, oldestDay, homes };
}

/**
 * Why the year cannot be shared yet: a home in it has an owner with no start
 * date, who would see nothing (PB.9, Peter 2026-12-13). Names the homes.
 */
function noStartProblem(noStart: NoStart | null): string | null {
  if (!noStart) return null;
  const names = noStart.homes.map((h) => h.label);
  return `Add the day each owner took over first: ${listWords(names)} ${names.length === 1 ? "has an owner" : "have owners"} with no start date, who would see nothing.`;
}

/**
 * "Owned This Home Before <oldest year>" for one home (PB.9b): its owner links
 * with no start date get that year's first day, and each is logged.
 */
export async function confirmOwnedBefore(event: H3Event, orgId: string, year: number, unitId: string) {
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Confirming who owned a home", { write: true, specs: noStartSpecs(orgId) });
  const noStart = noStartOf(read, year);
  const home = noStart?.homes.find((h) => h.unitId === unitId);
  if (!noStart || !home) refusePast(409, "nothing_to_confirm", "That home has no owner waiting for a start date.");
  const refusal = home!.owners.map((o) => ownedSinceRefusal(noStart!.oldestDay, o.endDate, orgToday(read.nsOrg?.[0]))).find(Boolean);
  if (refusal) refusePast(422, "bad_date", refusal);
  const actor = actorOf(viewer, read.members ?? []);
  for (const o of home!.owners) {
    await writeOwnedSince({
      orgId,
      link: { id: (read.nsLinks ?? []).find((l) => String(l.id) === o.linkId)!.id, unitId, unitLabel: home!.label, ownerName: o.name, previous: null },
      startDate: noStart!.oldestDay,
      actor,
      beforeYear: noStart!.oldestYear,
    });
  }
  return { unitId, startDate: noStart!.oldestDay, count: home!.owners.length };
}

function actorOf(viewer: PastBooksViewer, members: readonly any[]) {
  const m = members.find((x: any) => bankRefId(x.user) === viewer.userId);
  return { userId: viewer.userId, name: m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || "Someone" : "Someone", email: m?.email ?? null };
}

/** What the readiness of a year's months is worked out from, and the bank's changes since they were shared: read after the gate, which gives the start. */
async function readShareFacts(orgId: string, year: number, startMonth: number, start: string, today: string) {
  const org = { organization: { _eq: orgId } };
  const data = (await guardBank(() =>
    readItemsBatch({
      // Removed rows too: one the bank took out of a shared month is said.
      rows: { collection: "bank_transactions", fields: ["id", "date", "amount", "account", "source", "date_created", "removed_at"], filter: { _and: [org, { pending: { _eq: false } }, pastRowsFilter(start)] }, limit: -1 },
      lines: { collection: "bank_row_lines", fields: ["id", "row", "amount", "kind", "confirmed_by"], filter: org, limit: -1 },
      imports: { collection: "bank_statement_imports", fields: ["id", "account", "period_start", "period_end", "opening_balance", "closing_balance"], filter: { ...org, state: { _neq: "removed" } }, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask"], filter: org, sort: ["name"], limit: -1 },
    }),
  )) as Record<string, any[]>;
  const lines = new Map<string, Array<{ cents: number; kind: string; confirmed: boolean }>>();
  for (const l of data.lines ?? []) {
    const row = String(bankRefId(l.row));
    lines.set(row, [...(lines.get(row) ?? []), { cents: cents(l.amount), kind: String(l.kind), confirmed: !!bankRefId(l.confirmed_by) }]);
  }
  const rows = (data.rows ?? []).filter((r) => !r.removed_at).map((r) => ({ id: String(r.id), date: String(r.date).slice(0, 10), cents: cents(r.amount), accountId: bankRefId(r.account), lines: lines.get(String(r.id)) ?? [] }));
  const statements: PastStatement[] = (data.imports ?? [])
    .filter((i) => bankRefId(i.account) && i.period_start && i.period_end && i.opening_balance != null && i.closing_balance != null)
    .map((i) => ({ accountId: String(bankRefId(i.account)), start: String(i.period_start).slice(0, 10), end: String(i.period_end).slice(0, 10), openingCents: cents(i.opening_balance), closingCents: cents(i.closing_balance) }));
  const accounts = (data.accounts ?? []).map((a) => ({ id: String(a.id), label: `${a.name ?? "Account"}${a.mask ? ` ••${a.mask}` : ""}` }));
  return { stored: data.rows ?? [], rows, months: shareMonthsOf({ months: monthsOfYear(year, startMonth, start), today, rows, statements, accounts }) };
}

/**
 * Rows of shared months the bank feed changed since (§4.2): nothing can refuse
 * a sync. One brought in or taken out later, or whose labels no longer cover it.
 */
function changedSince(facts: Awaited<ReturnType<typeof readShareFacts>>, months: ReadonlySet<string>, sharedAt: string): Array<{ rowId: string; date: string; text: string }> {
  const at = Date.parse(sharedAt);
  const after = (v: unknown) => !!v && Date.parse(String(v)) > at;
  // Rows not labelled are shared as they are; one is "changed" when its confirmed lines no longer add up to it.
  const uncovered = new Set(
    facts.rows.filter((r) => r.lines.some((l) => l.confirmed) && r.lines.reduce((s, l) => s + (l.confirmed ? l.cents : 0), 0) !== r.cents).map((r) => r.id),
  );
  return facts.stored
    .filter((r) => r.source !== "upload" && months.has(String(r.date).slice(0, 7)))
    .filter((r) => (r.removed_at ? after(r.removed_at) : after(r.date_created) || uncovered.has(String(r.id))))
    .map((r) => ({ rowId: String(r.id), date: String(r.date).slice(0, 10) }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => ({ ...r, text: `A bank row dated ${dayText(r.date).replace(/, \d{4}$/, "")} changed after ${monthName(r.date.slice(0, 7)).split(" ")[0]} was shared.` }));
}

/** What to share: the last month owners will see, and the one the person was looking at. */
export interface ShareAsk {
  through?: string;
  was?: string | null;
}

/**
 * Shares a year with owners, extends or shortens what they see, or takes it
 * all back. A statements year goes by month (docs/spec-finance-year-parts.md
 * §4): every month through `through` is ready, closed or not. A
 * reference-ledger year is shared whole, once it has rows. Sends nothing: no
 * email, no notice. Owners find it on My account and Finances.
 */
export async function setShared(event: H3Event, orgId: string, year: number, share: boolean, ask: ShareAsk = {}) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", share ? "Sharing a year with owners" : "Taking a year back from owners", {
    write: true,
    specs: {
      ...booksStartSpecs(orgId),
      ...noStartSpecs(orgId),
      shYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, year: { _eq: year } }, limit: 1 },
      shRef: { collection: "past_reference_rows", fields: ["id"], filter: { ...org, year: { _eq: year } }, limit: 1 },
    },
  });
  const y = read.shYear?.[0];
  if (!y) refusePast(404, "no_year", `${year} is not in Past Years.`);
  const startMonth = startMonthOf(read.nsOrg?.[0]);
  const start = booksStartFrom(read);
  const reference = y!.source === "reference_ledger";
  const seen = reference ? [] : lockedMonthsOf(y as { year: unknown }, startMonth, start);
  const was = seen.at(-1) ?? null;
  const save = async (patch: Record<string, unknown>, entry: { shared: boolean; change?: Parameters<typeof buildPastYearSharedEntry>[0]["change"] }, at: string) => {
    await guardBank(() => getTypedDirectus().request(updateItem("past_years", y!.id, patch)));
    await writeAuditEntry(
      buildPastYearSharedEntry({ organizationId: orgId, organizationName: await orgName(orgId), year, ...entry, actor: actorOf(viewer, read.members ?? []), occurredAt: at }),
    ).catch((e) => console.error("[past-books] ledger write failed:", e));
  };
  const now = new Date().toISOString();

  if (!share) {
    if (!isShared(y)) return { shared: false, already: true };
    await save({ unshared_at: now }, { shared: false, ...(reference ? {} : { change: { months: null, added: false, through: null, was } }) }, now);
    return { shared: false, already: false };
  }

  const noStart = noStartProblem(noStartOf(read, year));
  const patch = { shared_at: now, shared_by: viewer.userId, unshared_at: null };
  if (reference) {
    if (ask.through) refusePast(400, "shared_whole", `${year} is from earlier records, which are shared whole.`);
    if (isShared(y)) return { shared: true, already: true, sharedAt: y!.shared_at };
    if (!read.shRef?.length) refusePast(409, "no_rows", `${year} has no earlier records loaded.`);
    if (noStart) refusePast(409, "no_start_date", noStart);
    await save(patch, { shared: true }, now);
    return { shared: true, already: false, sharedAt: now };
  }

  const through = ask.through;
  if (!through) return refusePast(400, "through_required", "Choose the last month owners will see.");
  if (ask.was === undefined) refusePast(400, "was_required", "Send the last month owners see now.");
  if (!inFiscalYear(through, year, startMonth)) refusePast(400, "bad_month", `Choose a month of ${year}.`);
  if (ask.was !== was) refusePast(409, "sharing_changed", "Someone just changed what owners see. Look again.", { sharedThrough: was });
  if (!start) return refusePast(409, "no_start", "Choose the day your books start first.");
  if (through >= start.slice(0, 7)) refusePast(409, "after_start", `${monthName(through)} is not before your books start.`);
  const { months } = await readShareFacts(orgId, year, startMonth, start, orgToday(read.nsOrg?.[0]));
  const first = months[0]?.month;
  if (!first) return refusePast(409, "no_rows", `${year} has no bank rows before your books start.`);
  if (through < first) {
    refusePast(409, "before_first", was ? `${monthName(first)} is the first month owners see. To take it back, unshare ${year}.` : `The first month of ${year} with bank rows is ${monthName(first)}.`);
  }
  if (through === was) return { shared: true, already: true, sharedAt: y!.shared_at, sharedThrough: was };
  const range = months.filter((m) => m.month <= through);
  const shorten = !!was && through < was;
  if (!shorten) {
    const open = range.find((m) => m.problem);
    if (open) refusePast(409, open.reason!, open.problem!, { month: open.month, rows: open.openRows });
    if (noStart) refusePast(409, "no_start_date", noStart);
  }
  const touched = shorten ? [shiftMonth(through, 1), was!] : [was && was >= first ? shiftMonth(was, 1) : first, through];
  await save(
    { ...patch, shared_through: through },
    { shared: !shorten, change: { months: monthSpan(touched[0]!, touched[1]!), added: !!was, through, was } },
    now,
  );
  return { shared: true, already: false, sharedAt: now, sharedThrough: through, warnings: shorten ? [] : range.flatMap((m) => m.warnings) };
}

/** What the board's Owners part shows for a year: what owners see, the months to share through, homes, owners' notes. */
export async function ownersPart(event: H3Event, orgId: string, year: number) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: {
      opYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS, "shared_by.first_name", "shared_by.last_name"], filter: { ...org, year: { _eq: year } }, limit: 1 },
      opUnits: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, sort: ["unit_number"], limit: -1 },
      opNotes: {
        collection: "past_year_notes",
        fields: [...NOTE_FIELDS, "member.first_name", "member.last_name", "answered_by.first_name", "answered_by.last_name"],
        filter: { ...org, year: { _eq: year } },
        sort: ["-date_created"],
        limit: -1,
      },
      ...booksStartSpecs(orgId),
      opLoads: { collection: "past_reference_rows", fields: ["id", "import_key", "unit", "date", "date_created"], filter: { ...org, year: { _eq: year } }, limit: -1 },
      ...noStartSpecs(orgId),
    },
  });
  const y = read.opYear?.[0] ?? null;
  const units = (read.opUnits ?? []).map((u) => ({ id: String(u.id), label: unitWords(u.unit_number) }));
  const label = new Map(units.map((u) => [u.id, u.label]));
  const name = (p: any) => (p && typeof p === "object" ? [p.first_name, p.last_name].filter(Boolean).join(" ") || null : null);
  const loads = new Map<string, { importKey: string; rows: number; homes: Set<string>; first: string; last: string; loadedAt: string | null }>();
  for (const r of read.opLoads ?? []) {
    const key = String(r.import_key ?? "");
    const d = String(r.date ?? "").slice(0, 10);
    const l = loads.get(key) ?? { importKey: key, rows: 0, homes: new Set<string>(), first: d, last: d, loadedAt: r.date_created ?? null };
    l.rows++;
    if (bankRefId(r.unit)) l.homes.add(String(bankRefId(r.unit)));
    if (d < l.first) l.first = d;
    if (d > l.last) l.last = d;
    loads.set(key, l);
  }
  const source = y?.source === "reference_ledger" ? "reference_ledger" : "statements";
  const startMonth = startMonthOf(read.nsOrg?.[0]);
  const start = booksStartFrom(read);
  const before = monthsOfYear(year, startMonth, start);
  const locked = y && source === "statements" ? lockedMonthsOf(y as { year: unknown }, startMonth, start) : [];
  const sharedThrough = locked.at(-1) ?? null;
  const facts = y && source === "statements" && start ? await readShareFacts(orgId, year, startMonth, start, orgToday(read.nsOrg?.[0])) : null;
  const months: ShareMonth[] = facts?.months ?? [];
  const wholeYear = source === "statements" ? !!sharedThrough && sharedThrough === before.at(-1) : isShared(y);
  // The months owners see, from the first with records; an older sharing stored no last month and shows every one.
  const seen = y?.shared_through ? locked.filter((m) => m >= (months[0]?.month ?? "")) : locked;
  // The homes waiting for a start date, shown while there is more to share.
  const noStart = y && !wholeYear ? noStartOf(read, year) : null;
  const shareProblem = !y
    ? `${year} is not in Past Years.`
    : wholeYear
      ? null
      : source === "reference_ledger"
        ? (read.opLoads ?? []).length ? noStartProblem(noStart) : `${year} has no earlier records loaded.`
        : !start
          ? "Choose the day your books start first."
          : !months.length
            ? `${year} has no bank rows before your books start.`
            : (sharedThrough ? null : months[0]!.problem) ?? noStartProblem(noStart);
  return {
    year,
    source,
    /** Any of it is shared. */
    shared: isShared(y),
    /** The last month owners see, YYYY-MM; the `was` a share sends. Null when not shared, and for a reference ledger. */
    sharedThrough,
    /** "Owners see January to February 2027." */
    stateWords: sharedStateWords(year, before, seen, source === "reference_ledger" && isShared(y)),
    /** "Share through": a statements year's months, the first one that is not ready last. */
    months: shareChoicesOf(months, sharedThrough),
    /** What the bank feed changed in a shared month since it was shared. */
    changed: facts && isShared(y) ? changedSince(facts, new Set(locked), String(y!.shared_at)) : [],
    /** Owners read Finances here, so shared months show there too. */
    ownersSeeFinances: read.nsOrg?.[0]?.owners_see_finances !== false,
    sharedAt: isShared(y) ? (y!.shared_at as string) : null,
    sharedBy: isShared(y) ? name(y!.shared_by) : null,
    takenBackAt: y?.shared_at && y?.unshared_at ? (y.unshared_at as string) : null,
    canShare: viewer.access.canUpload,
    shareProblem,
    noStart,
    units,
    notes: (read.opNotes ?? []).map((n) => ({
      ...noteOut(n),
      home: label.get(String(bankRefId(n.unit))) ?? "A home",
      from: name(n.member) ?? "An owner",
      answeredBy: name(n.answered_by),
    })),
    loads: [...loads.values()].map((l) => ({ importKey: l.importKey, rows: l.rows, homes: l.homes.size, first: l.first, last: l.last, loadedAt: l.loadedAt })),
  };
}

// ── Something Looks Wrong ───────────────────────────────────────────────────

export const NOTE_MAX = 2000;
const NOTE_PHOTO_MAX = 4 * 1024 * 1024;
/** Open notes one owner may leave on one home's year at a time. */
export const OPEN_NOTES_MAX = 5;

/**
 * An owner's note on a shared year of their own home, with a photo if they
 * add one (a check, a bank confirmation). It reaches the board as an item
 * on the year; it changes no figure. Nothing is emailed.
 */
export async function leaveNote(
  input: { orgId: string; memberId: string; userId: string; year: number; unitId: string; note: string; photo: { filename?: string; type?: string; data: Buffer } | null },
) {
  const { orgId, memberId, userId, year, unitId } = input;
  const note = input.note.trim();
  if (!note) refusePast(422, "no_note", "Say what looks wrong.");
  if (note.length > NOTE_MAX) refusePast(422, "note_too_long", `Keep it under ${NOTE_MAX.toLocaleString("en-US")} characters.`);
  const mine = await ownerHistory(orgId, memberId, unitId);
  if (!mine.years.some((y) => y.year === year && y.unitId === unitId)) refusePast(404, "not_shared", "That year is not shared for your home.");
  const open = mine.notes.filter((n) => n.year === year && n.unitId === unitId && n.state === "open").length;
  if (open >= OPEN_NOTES_MAX) refusePast(409, "too_many_open", "The board has your earlier notes on this year. Wait for an answer first.");
  const file = input.photo?.data?.length
    ? await storeRecordUpload(orgId, userId, { name: "file", filename: input.photo.filename, type: input.photo.type, data: input.photo.data }, {
      record: "opening",
      accept: ["jpeg", "png", "webp", "pdf"],
      maxBytes: NOTE_PHOTO_MAX,
      missing: "Attach the photo.",
      wrongKind: "Attach a photo (JPEG, PNG or WebP) or a PDF.",
      tooBig: "That file is over 4 MB. Take a smaller photo and try again.",
      fallbackName: "earlier-history-note",
    })
    : null;
  if (file) await addOrgStorageUsage(orgId, input.photo!.data.length);
  const made = (await guardBank(() =>
    createAs("past_year_notes", { organization: orgId, year, unit: unitId, member: memberId, note, file: file?.id ?? null, state: "open" }, userId, { query: { fields: [...NOTE_FIELDS] } }),
  )) as Record<string, any>;
  return { note: noteOut(made) };
}

/** The board answers an owner's note; the owner reads it on My account. No email. */
export async function answerNote(event: H3Event, orgId: string, noteId: string, answer: string) {
  const text = answer.trim();
  if (!text) refusePast(422, "no_answer", "Write the answer.");
  if (text.length > NOTE_MAX) refusePast(422, "answer_too_long", `Keep it under ${NOTE_MAX.toLocaleString("en-US")} characters.`);
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Answering an owner", {
    write: true,
    specs: { anNote: { collection: "past_year_notes", fields: [...NOTE_FIELDS], filter: { organization: { _eq: orgId }, id: { _eq: noteId } }, limit: 1 } },
  });
  const n = read.anNote?.[0];
  if (!n) refusePast(404, "no_note", "That note is not in this community.");
  const now = new Date().toISOString();
  const patch = { state: "answered", answer: text, answered_by: viewer.userId, answered_at: now };
  await guardBank(() => getTypedDirectus().request(updateItem("past_year_notes", n!.id, patch)));
  return { note: noteOut({ ...n, ...patch }) };
}

/** A note's photo, for whoever reads Past Years. */
export async function streamNoteFile(event: H3Event, orgId: string, noteId: string) {
  const { read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: { nfNote: { collection: "past_year_notes", fields: ["id", "file"], filter: { organization: { _eq: orgId }, id: { _eq: noteId } }, limit: 1 } },
  });
  const fileId = bankRefId(read.nfNote?.[0]?.file);
  if (!fileId) refusePast(404, "no_file", "That note has no photo.");
  let file: { id: string; filename_download?: string | null };
  try {
    file = (await getTypedDirectus().request(readFile(fileId!, { fields: ["id", "type", "filename_download"] }))) as typeof file;
  } catch {
    refusePast(404, "no_file", "The photo is missing.");
  }
  return streamDirectusFile(event, file!, { transforms: false });
}

// ── The reference ledger ────────────────────────────────────────────────────

/**
 * Loads a reference ledger (§8.4): every row's home found, every row before
 * the books' start, and no year it touches a bank-statements year. Makes the `reference_ledger` years it needs;
 * writes every row under one `import_key`. All or nothing: a problem writes
 * nothing.
 */
export async function loadReference(event: H3Event, orgId: string, text: string, dryRun: boolean) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Loading earlier records", {
    write: true,
    specs: {
      ...booksStartSpecs(orgId),
      fiscalOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
      years: { collection: "past_years", fields: ["id", "year", "scope_key", "source", "state"], filter: org, limit: -1 },
      refUnits: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, limit: -1 },
    },
  });
  const start = booksStartFrom(read);
  if (!start) refusePast(409, "no_start", "Choose the day your books start first.");
  const parsed = parseReferenceLedger(text);
  const matched = matchReferenceHomes(parsed.rows, (read.refUnits ?? []).map((u) => ({ id: String(u.id), unitNumber: String(u.unit_number ?? "") })));
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);
  const yearOf = (d: string) => fiscalYearOf(d, startMonth);
  const problems = [...parsed.problems.map((p) => ({ line: p.line, problem: p.problem }))];
  for (const r of matched.rows) if (r.date >= start!) problems.push({ line: r.line, problem: `Dated on or after your books start (${r.date}).` });
  const years = [...new Set(matched.rows.map((r) => yearOf(r.date)))].sort();
  const had = new Map((read.years ?? []).map((y) => [Number(y.year), y]));
  const yearProblems = years.flatMap((y) => {
    const was = had.get(y);
    if (was && was.source !== "reference_ledger") return [`${y} is in Past Years from bank statements.`];
    return [];
  });
  const summary = {
    rows: matched.rows.length,
    homes: new Set(matched.rows.map((r) => r.unitId).filter(Boolean)).size,
    years,
    charged: matched.rows.reduce((s, r) => s + r.chargedCents, 0) / 100,
    paid: matched.rows.reduce((s, r) => s + r.paidCents, 0) / 100,
    unmatched: matched.unmatched,
    problems: problems.slice(0, 50),
    yearProblems,
  };
  const ready = !!matched.rows.length && !problems.length && !matched.unmatched.length && !yearProblems.length;
  if (dryRun) return { ready, ...summary };
  if (!ready) {
    const why = !matched.rows.length ? "No rows could be read." : matched.unmatched.length ? `${matched.unmatched.length} homes were not found: ${matched.unmatched.slice(0, 5).join(", ")}.` : yearProblems[0] ?? "Some lines could not be read.";
    refusePast(422, "not_ready", why, summary);
  }
  const fresh = years.filter((y) => !had.has(y));
  if (fresh.length) {
    await guardBank(() =>
      createManyAs("past_years", fresh.map((year) => ({ organization: orgId, year, scope_key: yearScopeKey(orgId, year), source: "reference_ledger", state: "working" })), viewer.userId),
    );
  }
  const importKey = crypto.randomUUID();
  await guardBank(() =>
    createManyAs(
      "past_reference_rows",
      (matched.rows as Array<ReferenceRow & { unitId: string | null }>).map((r) => ({
        organization: orgId,
        year: yearOf(r.date),
        unit: r.unitId,
        date: r.date,
        description: r.description || null,
        charged: r.chargedCents / 100,
        paid: r.paidCents / 100,
        import_key: importKey,
      })),
      viewer.userId,
    ),
  );
  return { ready: true, importKey, ...summary };
}

/** Takes one load out whole. Refused while a year it is in is shared with owners. */
export async function removeReference(event: H3Event, orgId: string, importKey: string) {
  const org = { organization: { _eq: orgId } };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Removing earlier records", {
    write: true,
    specs: {
      rmRows: { collection: "past_reference_rows", fields: ["id", "year"], filter: { ...org, import_key: { _eq: importKey } }, limit: -1 },
      rmYears: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, source: { _eq: "reference_ledger" } }, limit: -1 },
      rmAll: { collection: "past_reference_rows", fields: ["id", "year", "import_key"], filter: org, limit: -1 },
    },
  });
  const rows = read.rmRows ?? [];
  if (!rows.length) refusePast(404, "no_load", "That load is not here.");
  const touched = new Set(rows.map((r) => Number(r.year)));
  const shared = (read.rmYears ?? []).filter((y) => touched.has(Number(y.year)) && isShared(y)).map((y) => Number(y.year));
  if (shared.length) refusePast(409, "shared", `Take ${shared.join(" and ")} back from owners first.`, { years: shared });
  await guardBank(() => getTypedDirectus().request(deleteItems("past_reference_rows", rows.map((r) => r.id))));
  // A reference year left with no rows goes too, so the year can be started from statements.
  const left = new Set((read.rmAll ?? []).filter((r) => r.import_key !== importKey).map((r) => Number(r.year)));
  const empty = (read.rmYears ?? []).filter((y) => touched.has(Number(y.year)) && !left.has(Number(y.year))).map((y) => y.id);
  if (empty.length) await guardBank(() => getTypedDirectus().request(deleteItems("past_years", empty)));
  return { removed: rows.length, yearsRemoved: empty.length };
}
