/**
 * The Past Years summary, grid and comparison, read once
 * (docs/spec-past-books.md §7, §8, §13). `readPastReport` is one gated batch and
 * one batch of worksheet rows; the screen, the PDF and the CSV all answer from
 * it. `saveOldRecords` writes `past_years.old_records` and nothing else (§8.3),
 * making the year's record first when it has none.
 */
import { DOCUMENT_BRAND_FIELDS } from "#core/server/utils/document-brand";
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { statementLinesOf } from "#core/shared/money/opening";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { pastBooksGate, refusePast, type PastBooksViewer } from "#core/server/utils/past-books";
import type { PastBooksAccess } from "#core/shared/bank/past-access";
import { createPastYears, LINE_FIELDS, rowYearOf } from "#core/server/utils/past-lines";
import { ORG_GATE_KEY, gateOn } from "#core/server/utils/addons";
import { accountFundOf } from "#core/shared/bank/row-lines";
import { lockedMonthsIn, refuseShared, yearRefusal, yearSpecs } from "#core/server/utils/past-year-rules";
import { partyUnitLabel, partyVendorLabel } from "#core/server/utils/payment-names";
import { monthsOfYear, openingOwedOf, yearSummary, type PastBankRow, type YearSummary } from "#core/shared/bank/past-summary";
import { monthsBetween, owedTable, pastRateOf } from "#core/shared/bank/past-rates";
import { fundFigures, throughOtherFund, type FundFigures } from "#core/shared/bank/past-year-figures";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { overridesOf, RATE_FIELDS, UNIT_FACT_FIELDS, YEAR_INPUT_FIELDS } from "#core/server/utils/past-rate-routes";
import { compareOldRecords, matchHomes, oldRecordsOf, parseOldRecords, type Comparison, type OldRecords } from "#core/shared/bank/old-records";

const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);

export const reportYear = (event: H3Event): number => {
  const year = Number(getRouterParam(event, "year"));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  return year;
};

const OLD_FIELDS = [...YEAR_INPUT_FIELDS, "old_records"];

export interface PastComparison extends Comparison {
  /** The year whose record holds the old records. */
  storedOn: number;
  enteredAt: string;
  enteredByName: string | null;
}

export interface PastReport extends YearSummary {
  orgName: string | null;
  startDate: string | null;
  canEditRecords: boolean;
  closed: boolean;
  compare: PastComparison | null;
  /** The rows any figure names, to open them. */
  rows: Record<string, { date: string; name: string; cents: number; accountId: string | null; year: number }>;
  /** Whether past rates exist (the grid's owed and difference come from them). */
  hasRates: boolean;
  /** What each fund should hold (§7.4). */
  fundFigures: FundFigures;
  /** The year's rows with a line whose money moved through another fund's account. */
  otherFundRows: number;
  /** The year's typed first-day fund balances, cents; null when not typed. */
  openingFundsTyped: Record<string, number> | null;
}

export interface PastReportData {
  report: PastReport;
  /** The gate's batch, with any `specs` the caller added. */
  read: Record<string, any[]>;
  viewer: PastBooksViewer;
  /** Every past row with its lines, for the CSV. */
  bankRows: PastBankRow[];
  lines: Map<string, Record<string, any>[]>;
  /** What each home owed by month and fund, every worksheet year up to this one; undefined with no rates. */
  owed: ReturnType<typeof owedTable> | undefined;
  /** Each account's fund (Operating when it has none); empty with funds off. */
  accountFunds: Map<string, string | null>;
  names: { unit: Map<string, string>; fund: Map<string, string>; vendor: Map<string, string>; account: Map<string, string> };
}

const accountName = (a: Record<string, any>) => `${a.name ?? "Account"}${a.mask ? ` ••${a.mask}` : ""}`;

/**
 * `opts` lets a PB.7 route read the report under its own right and write
 * guards, with its own reads in the gate's batch (`specs`).
 */
export async function readPastReport(
  event: H3Event,
  orgId: string,
  year: number,
  opts: PastReadOpts = {},
): Promise<PastReportData> {
  return pastReportOf(await readPastBase(event, orgId, opts), year);
}

/**
 * Every worksheet year's report from the same two reads (the bookkeeper
 * pack's `past-<year>.csv` files): the gate's batch and the rows.
 */
export async function readPastReports(event: H3Event, orgId: string, opts: PastReadOpts = {}): Promise<PastReportData[]> {
  const base = await readPastBase(event, orgId, opts);
  const years = [...new Set((base.read.years ?? []).map((y) => Number(y.year)))].sort((a, b) => a - b);
  return years.map((y) => pastReportOf(base, y));
}

/** `helper`: a past books helper may read it too (PB.11: the summary and compare). */
type PastReadOpts = { need?: keyof PastBooksAccess; doing?: string; write?: boolean; specs?: Record<string, any>; helper?: boolean };
interface PastBase {
  read: Record<string, any[]>;
  viewer: PastBooksViewer;
  start: string | null;
  data: Record<string, any[]>;
}

async function readPastBase(event: H3Event, orgId: string, opts: PastReadOpts): Promise<PastBase> {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, opts.need ?? "canRead", opts.doing ?? "Past Years", {
    write: opts.write ?? false,
    helper: opts.helper === true,
    specs: {
      ...(opts.specs ?? {}),
      ...yearSpecs(orgId),
      years: { collection: "past_years", fields: [...OLD_FIELDS, "closed_by", "reopened_reason"], filter: org, limit: -1 },
      orgName: { collection: "hoa_organizations", fields: [...DOCUMENT_BRAND_FIELDS], filter: { id: { _eq: orgId } }, limit: 1 },
    },
  });
  const start = booksStartFrom(read);
  const past = start ? { _or: [{ source: { _eq: "upload" } }, { date: { _lt: start } }] } : { source: { _eq: "upload" } };
  const data = (await guardBank(() =>
    readItemsBatch({
      rows: {
        collection: "bank_transactions",
        fields: ["id", "date", "amount", "name", "merchant", "account"],
        filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, past] },
        sort: ["date", "id"],
        limit: -1,
      },
      lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS], filter: org, sort: ["position"], limit: -1 },
      imports: {
        collection: "bank_statement_imports",
        fields: ["id", "account", "period_start", "period_end", "opening_balance", "closing_balance"],
        filter: { ...org, state: { _neq: "removed" } },
        limit: -1,
      },
      units: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, sort: ["unit_number"], limit: -1 },
      funds: { collection: "finance_funds", fields: ["id", "name", "kind"], filter: org, limit: -1 },
      vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: org, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund"], filter: org, sort: ["name"], limit: -1 },
      rates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
    }),
  )) as Record<string, any[]>;
  return { read, viewer, start, data };
}

function pastReportOf({ read, viewer, start, data }: PastBase, year: number): PastReportData {
  const lines = new Map<string, Record<string, any>[]>();
  for (const l of data.lines ?? []) {
    const row = String(bankRefId(l.row));
    lines.set(row, [...(lines.get(row) ?? []), l]);
  }
  const bankRows: PastBankRow[] = (data.rows ?? []).map((r) => ({
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    cents: cents(r.amount),
    name: String(r.name || r.merchant || ""),
    accountId: bankRefId(r.account),
    lines: (lines.get(String(r.id)) ?? []).map((l) => ({
      cents: cents(l.amount),
      kind: String(l.kind),
      unitId: bankRefId(l.unit),
      fundId: bankRefId(l.fund),
      category: l.category ?? null,
      forMonths: Array.isArray(l.for_months) ? l.for_months : null,
      confirmed: !!bankRefId(l.confirmed_by),
    })),
  }));
  const units = (data.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u) }));
  const funds = (data.funds ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund") }));
  const accounts = (data.accounts ?? []).map((a) => ({ id: String(a.id), label: accountName(a) }));
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);

  // What each home owed (§6.1), over every worksheet year up to the year asked.
  const rates = (data.rates ?? []).map(pastRateOf);
  const worksheetYears = (read.years ?? []).map((y) => ({
    year: Number(y.year),
    openingOwed: centsByKey(y.opening_owed),
    openingFunds: centsByKey(y.opening_funds),
  }));
  const firstYear = Math.min(year, ...worksheetYears.map((y) => y.year));
  const yearMonths = monthsOfYear(year, startMonth, start);
  const owed = rates.length && yearMonths.length
    ? owedTable(rates, unitFactsOf(data.units ?? []), monthsBetween(monthsOfYear(firstYear, startMonth, null)[0]!, yearMonths.at(-1)!), overridesOf(read.years ?? []))
    : undefined;
  const owedInput = { rows: bankRows, units, startMonth, startDate: start, owed };

  const summary = yearSummary({
    year,
    startMonth,
    startDate: start,
    rows: bankRows,
    statements: (data.imports ?? [])
      .filter((i) => i.period_start && i.period_end && i.opening_balance != null && i.closing_balance != null)
      .map((i) => ({
        accountId: String(bankRefId(i.account)),
        start: String(i.period_start).slice(0, 10),
        end: String(i.period_end).slice(0, 10),
        openingCents: cents(i.opening_balance),
        closingCents: cents(i.closing_balance),
      })),
    accounts,
    units,
    funds,
    openingStatement: statementLinesOf(read.startOpening?.[0]?.statement_lines),
    owed,
    openingOwed: openingOwedOf(owedInput, year, worksheetYears),
  });
  const figures = fundFigures({
    year,
    startMonth,
    rows: bankRows,
    funds: (data.funds ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund"), kind: (f.kind ?? null) as string | null })),
    accounts: (data.accounts ?? []).map((a) => ({ id: String(a.id), label: accountName(a), fundId: bankRefId(a.fund) })),
    years: worksheetYears,
    accountClosing: new Map(summary.accounts.map((a) => [a.accountId, a.closingCents])),
  });

  // The year's own record first, else the earliest later one that covers it.
  const stored = (read.years ?? [])
    .map((y) => ({ year: Number(y.year), records: oldRecordsOf(y.old_records) }))
    .filter((y): y is { year: number; records: OldRecords } => !!y.records?.covers.includes(year))
    .sort((a, b) => Number(b.year === year) - Number(a.year === year) || a.year - b.year)[0];
  let compare: PastComparison | null = null;
  if (stored) {
    const who = stored.records.enteredBy;
    const member = who ? (read.members ?? []).find((m) => bankRefId(m.user) === who) : null;
    compare = {
      ...compareOldRecords({ records: stored.records, rows: bankRows, startMonth, units }),
      storedOn: stored.year,
      enteredAt: stored.records.enteredAt,
      enteredByName: member ? [member.first_name, member.last_name].filter(Boolean).join(" ") || null : null,
    };
  }

  const named = new Set<string>();
  const note = (f: { rows: Array<{ id: string }> }) => f.rows.forEach((r) => named.add(r.id));
  for (const a of summary.accounts) [a.in, a.out, ...a.months.flatMap((m) => [m.in, m.out])].forEach(note);
  [summary.totalIn, summary.totalOut, ...summary.in, ...summary.out, ...(summary.loans ?? []), ...summary.notLabelled].forEach(note);
  for (const h of summary.grid) [...h.months, h.noMonth, h.total, h.paidAhead].forEach(note);
  for (const f of figures.funds) [f.collected, f.otherIncome, f.spent, f.moved, ...(f.loan ? [f.loan] : [])].forEach(note);
  note(figures.notSplit);
  if (compare) {
    [compare.labelled, compare.notLabelled, ...compare.homes.map((h) => h.bank)].forEach(note);
    for (const h of compare.homes) if (h.clue) named.add(h.clue.id);
  }

  const accountFunds = new Map(
    gateOn(read[ORG_GATE_KEY]?.[0], "funds")
      ? (data.accounts ?? []).map((a) => [String(a.id), accountFundOf({ fund: bankRefId(a.fund) }, (data.funds ?? []) as Array<{ id: string; kind: string | null }>)] as const)
      : [],
  );

  const otherFundRows = bankRows.filter(
    (r) => rowYearOf(r.date, read) === year && r.lines.some((l) => throughOtherFund(l, accountFunds.get(r.accountId ?? "") ?? null, figures.operatingFundId)),
  ).length;

  return {
    report: {
      ...summary,
      orgName: read.orgName?.[0]?.name ?? null,
      startDate: start,
      canEditRecords: viewer.access.canUpload,
      closed: (read.years ?? []).some((y) => Number(y.year) === (stored?.year ?? year) && y.state === "closed"),
      compare,
      rows: Object.fromEntries(
        bankRows.filter((r) => named.has(r.id)).map((r) => [r.id, { date: r.date, name: r.name, cents: r.cents, accountId: r.accountId, year: rowYearOf(r.date, read) }]),
      ),
      hasRates: rates.length > 0,
      fundFigures: figures,
      otherFundRows,
      openingFundsTyped: worksheetYears.find((y) => y.year === year)?.openingFunds ?? null,
    },
    read,
    viewer,
    bankRows,
    lines,
    owed,
    accountFunds,
    names: {
      unit: new Map(units.map((u) => [u.id, u.label])),
      fund: new Map(funds.map((f) => [f.id, f.name])),
      vendor: new Map((data.vendors ?? []).map((v) => [String(v.id), partyVendorLabel(v)])),
      account: new Map(accounts.map((a) => [a.id, a.label])),
    },
  };
}

/** A stored per-home or per-fund JSON of cents; null when not typed. */
function centsByKey(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, number> = {};
  for (const [k, c] of Object.entries(v as Record<string, unknown>)) if (Number.isInteger(Number(c))) out[k] = Number(c);
  return out;
}

// ── The year's typed inputs (§7.3, §7.4, §6.1) ──────────────────────────────

/** Dollars by key → cents; null clears. `nullable` keeps null values (an override's "owes nothing"). */
function centsFromDollars(v: unknown, label: string, keys: ReadonlySet<string>, nullable = false): Record<string, number | null> | null {
  if (v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) refusePast(400, "bad_input", `${label} is a list by id.`);
  const out: Record<string, number | null> = {};
  for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
    if (!keys.has(k)) refusePast(422, "bad_input", `${label}: ${k} is not one of this community's.`);
    if (d === null && nullable) {
      out[k] = null;
      continue;
    }
    const n = Number(d);
    if (d === null || d === "" || !Number.isFinite(n)) refusePast(422, "bad_input", `${label}: enter an amount in dollars.`);
    out[k] = cents(n);
  }
  return out;
}

/**
 * Keeps the year's first-day figures: `openingFunds` (per fund, dollars),
 * `openingOwed` (per home, dollars) and `overrides` (per home and month,
 * dollars or null for "owes nothing"). Each given key replaces what was there;
 * null clears it. Makes the year's record when it has none.
 */
export async function saveYearInputs(event: H3Event, orgId: string, year: number, body: Record<string, unknown>) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "The year's first-day figures", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      years: { collection: "past_years", fields: [...YEAR_INPUT_FIELDS], filter: org, limit: -1 },
      units: { collection: "hoa_units", fields: ["id"], filter: org, limit: -1 },
      funds: { collection: "finance_funds", fields: ["id"], filter: org, limit: -1 },
    },
  });
  const had = (read.years ?? []).find((y) => Number(y.year) === year);
  if (had?.state === "closed") refusePast(409, "year_closed", `${year} is closed. It is read only.`);
  const units = new Set((read.units ?? []).map((u) => String(u.id)));
  const funds = new Set((read.funds ?? []).map((f) => String(f.id)));
  const patch: Record<string, unknown> = {};
  if (body.openingFunds !== undefined) patch.opening_funds = centsFromDollars(body.openingFunds, "Opening fund balances", funds);
  if (body.openingOwed !== undefined) patch.opening_owed = centsFromDollars(body.openingOwed, "Owed on the first day", units);
  if (body.overrides !== undefined) {
    const o = body.overrides;
    if (o !== null && (typeof o !== "object" || Array.isArray(o))) refusePast(400, "bad_input", "Overrides are by home, then month.");
    const range = fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0]));
    const out: Record<string, Record<string, number | null>> = {};
    for (const [unit, months] of Object.entries((o ?? {}) as Record<string, unknown>)) {
      if (!units.has(unit)) refusePast(422, "bad_input", `Overrides: ${unit} is not one of this community's homes.`);
      const keys = new Set(Object.keys((months ?? {}) as object).filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && `${m}-01` >= range.start && `${m}-01` <= range.end));
      const row = centsFromDollars(months, "Overrides", keys, true);
      if (row && Object.keys(row).length) out[unit] = row;
    }
    const was = overridesOf(had ? [had] : []);
    const changed = [...units].flatMap((u) => [...new Set([...Object.keys(was[u] ?? {}), ...Object.keys(out[u] ?? {})])].filter((m) => was[u]?.[m] !== out[u]?.[m]));
    refuseShared(changed, lockedMonthsIn(read));
    patch.overrides = o === null ? null : out;
  }
  if (!Object.keys(patch).length) refusePast(400, "nothing_to_save", "Send what to save.");
  const refusal = yearRefusal(year, read);
  if (refusal) refusePast(refusal.status, refusal.reason, refusal.message, { year });
  const years = await createPastYears(orgId, viewer.userId, [year], read);
  await guardBank(() => getTypedDirectus().request(updateItem("past_years", years.get(year)!.id, patch)));
  return { year, saved: Object.keys(patch) };
}

// ── The old records (§8.1) ──────────────────────────────────────────────────

/**
 * Keeps the pasted old records on `year`, the last one it covers, or with
 * `body` null takes them off. Writes `past_years` only: no label, no figure.
 */
export async function saveOldRecords(event: H3Event, orgId: string, year: number, body: { text?: unknown; covers?: unknown } | null) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "The old treasurer's records", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      units: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, limit: -1 },
      dates: {
        collection: "bank_transactions",
        fields: ["id", "date", "source"],
        filter: { ...org, removed_at: { _null: true }, pending: { _eq: false } },
        limit: -1,
      },
    },
  });
  const had = (read.years ?? []).find((y) => Number(y.year) === year);
  if (had?.state === "closed") refusePast(409, "year_closed", `${year} is closed. It is read only.`);

  if (!body) {
    if (had) await guardBank(() => getTypedDirectus().request(updateItem("past_years", had.id, { old_records: null })));
    return { year, covers: [] as number[], homes: 0, unmatched: [] as string[] };
  }

  const refusal = yearRefusal(year, read);
  if (refusal) refusePast(refusal.status, refusal.reason, refusal.message, { year });
  const covers = [...new Set((Array.isArray(body.covers) ? body.covers : [year]).map(Number))].sort((a, b) => a - b);
  if (!covers.length || covers.some((c) => !Number.isInteger(c)) || covers.at(-1) !== year) {
    refusePast(400, "bad_covers", `The records are kept on the last year they cover, so ${year} must be the latest.`);
  }
  const start = booksStartFrom(read)!;
  const withRows = new Set((read.dates ?? []).filter((r) => r.source === "upload" || String(r.date).slice(0, 10) < start).map((r) => rowYearOf(r.date, read)));
  for (const c of covers) {
    const made = (read.years ?? []).find((y) => Number(y.year) === c);
    if (made ? made.source !== "statements" : !withRows.has(c)) {
      refusePast(409, "no_worksheet", `${c} has no worksheet from bank statements. Upload its statements first.`, { year: c });
    }
  }

  const parsed = parseOldRecords(String(body.text ?? ""));
  if (parsed.problems.length) {
    const p = parsed.problems[0]!;
    refusePast(422, "bad_records", `Line ${p.line}: ${p.problem}`, { problems: parsed.problems });
  }
  if (!parsed.rows.length) refusePast(422, "bad_records", "Paste one line per home: the home and what it paid.");
  const matched = matchHomes(parsed.rows, (read.units ?? []).map((u) => ({ id: String(u.id), unitNumber: String(u.unit_number ?? "") })));
  if (matched.rows.length === matched.unmatched.length) refusePast(422, "no_match", "None of those homes matches a unit here. Check the first column.");

  const years = await createPastYears(orgId, viewer.userId, [year], read);
  const records: OldRecords = { covers, enteredBy: viewer.userId, enteredAt: new Date().toISOString(), file: null, ...matched };
  await guardBank(() => getTypedDirectus().request(updateItem("past_years", years.get(year)!.id, { old_records: records })));
  return { year, covers, homes: matched.rows.length, unmatched: matched.unmatched };
}
