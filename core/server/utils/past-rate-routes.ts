/**
 * Past rates and Split by Fund (docs/spec-past-books.md §6, §11, §13).
 *
 *   - `readPastRates` / `savePastRates`: the rates sheet. One batched read;
 *     a save checks every rate (`rateRefusal`) before anything is written,
 *     then deletes, creates and updates only what changed. A change whose
 *     effect reaches a closed year is refused, and so is one that changes what
 *     a home owed in a month shared with owners.
 *   - `suggestPastRates`: monthly rates the confirmed owner payments suggest
 *     (§6.3). Writes nothing.
 *   - `splitByFund`: `proposeFundSplits` over the chosen rows (§6.2). Writes
 *     nothing: confirming is `lines/bulk` with the lines answered here.
 *
 * Money in dollars at the edges (fund lines keep their stored cents and basis
 * points), cents inside.
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { fiscalYearRange } from "#core/shared/finance/reports";
import { isPastRow, singleHomeOf, type LineDraft, type LineKind } from "#core/shared/bank/row-lines";
import {
  addMonths, monthsBetween, owedTable, pastRateOf, rateRefusal, RATE_REFUSAL_TEXT, suggestRates, type Overrides, type PastRate, type RateFundLine,
} from "#core/shared/bank/past-rates";
import { paidLinesOf, proposeFundSplits, type BulkPayment, type PaidLine } from "#core/shared/bank/fund-split";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createManyAs } from "#core/server/utils/create-as";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { LINE_FIELDS, MAX_BULK_ROWS } from "#core/server/utils/past-lines";
import { lockedMonthsIn, refuseShared, YEAR_FIELDS, yearSpecs } from "#core/server/utils/past-year-rules";
import { partyUnitLabel } from "#core/server/utils/payment-names";

const deleteItems = (...a: unknown[]) => (sdk as any).deleteItems(...a);
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);

export const RATE_FIELDS = ["id", "from_month", "stream", "scope", "units", "method", "amount", "unit_amounts", "frequency", "due_date", "title", "fund_lines", "basis", "document"] as const;
export const UNIT_FACT_FIELDS = ["id", "unit_number", "dues_rate", "voting_weight"] as const;
/** The worksheet year's typed inputs beside its state. */
export const YEAR_INPUT_FIELDS = [...YEAR_FIELDS, "opening_owed", "opening_funds", "overrides"] as const;

export function rateSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...yearSpecs(orgId),
    years: { collection: "past_years", fields: [...YEAR_INPUT_FIELDS], filter: org, limit: -1 },
    rates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
    units: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, sort: ["unit_number"], limit: -1 },
    funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status"], filter: org, limit: -1 },
  };
}

// ── Wire ────────────────────────────────────────────────────────────────────

const dollars = (c: number) => c / 100;

export function rateOut(r: PastRate) {
  return {
    id: r.id,
    fromMonth: r.fromMonth,
    stream: r.stream,
    scope: r.scope,
    units: r.unitIds,
    method: r.method,
    amount: dollars(r.amountCents),
    unitAmounts: r.unitAmounts ? Object.fromEntries(Object.entries(r.unitAmounts).map(([u, c]) => [u, dollars(c)])) : null,
    frequency: r.frequency,
    dueDate: r.dueDate,
    title: r.title,
    fundLines: r.fundLines,
    basis: r.basis,
  };
}

export type RateWire = ReturnType<typeof rateOut>;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A rate as sent. An unknown or missing id is a new rate. */
function rateFrom(raw: any, at: number): PastRate {
  if (!raw || typeof raw !== "object") refusePast(400, "bad_rate", `Rate ${at + 1} could not be read.`, { index: at });
  const amount = Number(raw.amount ?? 0);
  if (!Number.isFinite(amount)) refusePast(400, "bad_rate", `Rate ${at + 1}: the amount must be in dollars.`, { index: at });
  const own = raw.unitAmounts && typeof raw.unitAmounts === "object" ? raw.unitAmounts : null;
  const lines = Array.isArray(raw.fundLines) ? raw.fundLines : [];
  return {
    id: str(raw.id),
    fromMonth: str(raw.fromMonth),
    scope: raw.scope,
    unitIds: Array.isArray(raw.units) ? [...new Set<string>(raw.units.map(String))] : [],
    method: raw.method ?? "equal",
    amountCents: cents(amount),
    unitAmounts: own ? Object.fromEntries(Object.entries(own).map(([u, d]) => [u, Number.isFinite(Number(d)) ? cents(Number(d)) : NaN])) : null,
    frequency: raw.frequency ?? "monthly",
    dueDate: str(raw.dueDate) || null,
    title: str(raw.title),
    fundLines: lines.map((l: any): RateFundLine => ({
      fundId: str(l?.fundId),
      ...(l?.cents != null ? { cents: Number(l.cents) } : {}),
      ...(l?.bps != null ? { bps: Number(l.bps) } : {}),
    })),
    stream: raw.stream ?? "dues",
    basis: raw.basis === "from_payments" ? "from_payments" : "record",
  };
}

const rateRow = (r: PastRate) => ({
  from_month: r.fromMonth,
  stream: r.stream,
  scope: r.scope,
  units: r.scope === "all" ? null : r.unitIds,
  method: r.method,
  amount: dollars(r.amountCents),
  unit_amounts: r.unitAmounts && Object.keys(r.unitAmounts).length ? Object.fromEntries(Object.entries(r.unitAmounts).map(([u, c]) => [u, dollars(c)])) : null,
  frequency: r.frequency,
  due_date: r.dueDate,
  title: r.title,
  fund_lines: r.fundLines,
  basis: r.basis,
});

// ── Years ───────────────────────────────────────────────────────────────────

/** The last month of the latest closed year; rates reaching it are read only. */
export function closedThroughOf(read: Record<string, any[]>): string | null {
  const closed = (read.years ?? []).filter((y) => y.state === "closed").map((y) => Number(y.year));
  if (!closed.length) return null;
  return fiscalYearRange(Math.max(...closed), startMonthOf(read.fiscalOrg?.[0])).end.slice(0, 7);
}

/** Every year's overrides, cents by home and month. */
export function overridesOf(years: ReadonlyArray<Record<string, any>>): Overrides {
  const out: Overrides = {};
  for (const y of years) {
    const o = y.overrides;
    if (!o || typeof o !== "object") continue;
    for (const [unit, months] of Object.entries(o as Record<string, Record<string, unknown>>)) {
      if (!months || typeof months !== "object") continue;
      out[unit] = { ...(out[unit] ?? {}) };
      for (const [m, c] of Object.entries(months)) out[unit]![m] = c == null ? null : Number(c);
    }
  }
  return out;
}

// ── The sheet ───────────────────────────────────────────────────────────────

function sheetOf(read: Record<string, any[]>, rates: readonly PastRate[], canEdit: boolean) {
  return {
    canEdit,
    startDate: booksStartFrom(read),
    closedThrough: closedThroughOf(read),
    /** Months owners see: a change to what a home owed in one is refused. */
    sharedMonths: [...lockedMonthsIn(read)].sort(),
    rates: rates.map(rateOut),
    units: (read.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u) })),
    funds: (read.funds ?? []).filter((f) => f.status !== "closed").map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund"), kind: (f.kind ?? null) as string | null })),
  };
}

export type RatesSheet = ReturnType<typeof sheetOf>;

export async function readPastRates(event: H3Event, orgId: string): Promise<RatesSheet> {
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", { write: false, specs: rateSpecs(orgId) });
  return sheetOf(read, (read.rates ?? []).map(pastRateOf), viewer.access.canUpload);
}

/** The shared months in which any home's charges, as its owner reads them (title and amount), differ between two sets of rates. */
function owedChanges(read: Record<string, any[]>, before: readonly PastRate[], after: readonly PastRate[]): string[] {
  const months = [...lockedMonthsIn(read)].sort();
  if (!months.length) return [];
  const facts = unitFactsOf(read.units ?? []);
  const owed = (rates: readonly PastRate[]) => {
    const table = owedTable([...rates], facts, months, overridesOf(read.years ?? []));
    return (month: string) => JSON.stringify([...table].map(([unit, list]) => [unit, (list.find((m) => m.month === month)?.lines ?? []).filter((l) => l.cents).map((l) => `${l.title}|${l.cents}`).sort()]).filter(([, l]) => l!.length));
  };
  const [was, is] = [owed(before), owed(after)];
  return months.filter((m) => was(m) !== is(m));
}

const sameRate = (a: PastRate, b: PastRate) => JSON.stringify(rateRow(a)) === JSON.stringify(rateRow(b));

/**
 * The sheet as sent replaces the stored rates: removed ones go, new ones are
 * made, changed ones are written. Nothing is written when one is refused.
 */
export async function savePastRates(event: H3Event, orgId: string, raw: unknown): Promise<RatesSheet> {
  if (!Array.isArray(raw)) refusePast(400, "bad_rates", "Send the list of rates.");
  if ((raw as unknown[]).length > 200) refusePast(400, "too_many_rates", "Keep it to 200 rates.");
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Past rates", { write: true, specs: rateSpecs(orgId) });
  const stored = new Map((read.rates ?? []).map((r) => [String(r.id), pastRateOf(r)]));
  const sent = (raw as unknown[]).map((r, i) => rateFrom(r, i));
  const ctx = { units: new Set((read.units ?? []).map((u) => String(u.id))), funds: new Set((read.funds ?? []).map((f) => String(f.id))) };
  sent.forEach((r, i) => {
    const reason = rateRefusal(r, ctx);
    if (reason) refusePast(422, reason, `${r.title || `Rate ${i + 1}`}: ${RATE_REFUSAL_TEXT[reason]}`, { index: i });
  });

  const keep = new Set(sent.filter((r) => stored.has(r.id)).map((r) => r.id));
  const removed = [...stored.values()].filter((r) => !keep.has(r.id));
  const fresh = sent.filter((r) => !stored.has(r.id));
  const changed = sent.filter((r) => stored.has(r.id) && !sameRate(r, stored.get(r.id)!));

  refuseShared(owedChanges(read, [...stored.values()], sent), lockedMonthsIn(read));

  // A change reaches every month from its earliest start: refused if a closed year is among them.
  const closedThrough = closedThroughOf(read);
  if (closedThrough) {
    const reaches = [...removed, ...fresh, ...changed.flatMap((r) => [r, stored.get(r.id)!])].map((r) => r.fromMonth).sort()[0];
    if (reaches && reaches <= closedThrough) {
      refusePast(409, "year_closed", "That change reaches a closed year. An admin can reopen it.", { closedThrough });
    }
  }

  if (removed.length) await guardBank(() => getTypedDirectus().request(deleteItems("past_rates", removed.map((r) => r.id))));
  for (const r of changed) await guardBank(() => getTypedDirectus().request(updateItem("past_rates", r.id, rateRow(r))));
  const made = await guardBank(() =>
    createManyAs<Record<string, any>>("past_rates", fresh.map((r) => ({ organization: orgId, ...rateRow(r) })), viewer.userId, { query: { fields: [...RATE_FIELDS] } }),
  );
  const madeIds = made.map((m) => String(m.id));
  let n = 0;
  const after = sent.map((r) => (stored.has(r.id) ? r : { ...r, id: madeIds[n++] ?? r.id }));
  return sheetOf(read, after, true);
}

// ── Suggest from payments (§6.3) ────────────────────────────────────────────

export async function suggestPastRates(event: H3Event, orgId: string) {
  const org = { organization: { _eq: orgId } };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Past rates", {
    write: false,
    specs: {
      units: { collection: "hoa_units", fields: ["id"], filter: org, limit: -1 },
      lines: { collection: "bank_row_lines", fields: ["id", "row", "amount", "kind", "unit", "for_months", "confirmed_by"], filter: { ...org, kind: { _eq: "owner_payment" } }, limit: -1 },
      dates: { collection: "bank_transactions", fields: ["id", "date"], filter: { ...org, removed_at: { _null: true } }, limit: -1 },
    },
  });
  const dateOf = new Map((read.dates ?? []).map((r) => [String(r.id), String(r.date).slice(0, 10)]));
  const paid = new Map<string, Map<string, number>>();
  for (const l of read.lines ?? []) {
    const unit = bankRefId(l.unit);
    if (!unit || !bankRefId(l.confirmed_by)) continue;
    if (!paid.has(unit)) paid.set(unit, new Map());
    const byMonth = paid.get(unit)!;
    const months: Array<{ month: string; cents: number }> = Array.isArray(l.for_months) && l.for_months.length
      ? l.for_months.map((m: any) => ({ month: String(m.month), cents: Number(m.cents ?? 0) }))
      : [{ month: (dateOf.get(String(bankRefId(l.row))) ?? "").slice(0, 7), cents: cents(l.amount) }];
    for (const m of months) if (m.month) byMonth.set(m.month, (byMonth.get(m.month) ?? 0) + m.cents);
  }
  return {
    suggestions: suggestRates(paid, (read.units ?? []).length).map((s) => ({ fromMonth: s.fromMonth, amount: dollars(s.amountCents), units: s.unitIds, of: s.of, text: s.text })),
  };
}

// ── Split by Fund (§6.2) ────────────────────────────────────────────────────

/** A proposed line as `lines/bulk` takes it. */
function wireOf(l: LineDraft) {
  return {
    amount: dollars(l.amountCents),
    kind: l.kind,
    unit: l.unitId ?? null,
    fund: l.fundId ?? null,
    category: l.category ?? null,
    forMonths: l.forMonths?.map((m) => ({ month: m.month, amount: dollars(m.cents) })) ?? null,
    monthsBy: l.monthsBy ?? null,
    note: l.note ?? null,
    suggestedFrom: l.suggestedFrom ?? null,
    suggestedReason: l.suggestedReason ?? null,
  };
}

const SKIP_TEXT = {
  not_found: "Not one of this community's past rows.",
  not_past: "On or after your books start.",
  money_out: "Money out is not split by fund.",
  no_home: "Choose the home first.",
} as const;

/**
 * The fund lines `proposeFundSplit` gives each chosen row, in date order so a
 * home's months fill in turn. Rows with no home, or money out, are skipped and
 * named. Months a person typed on a row's lines are kept.
 */
export async function splitByFund(event: H3Event, orgId: string, rawIds: unknown) {
  const rowIds = Array.isArray(rawIds) ? [...new Set(rawIds.map((v) => String(v ?? "")).filter(Boolean))] : [];
  if (!rowIds.length) refusePast(400, "no_rows", "Choose the rows to split.");
  if (rowIds.length > MAX_BULK_ROWS) refusePast(400, "too_many_rows", `Split at most ${MAX_BULK_ROWS} rows at once.`);
  const { read } = await pastBooksGate(event, orgId, "canLabel", "Splitting past payments", { write: false, specs: splitSpecs(orgId, rowIds) });
  return splitFromRead(read, rowIds);
}

/** What Split by Fund reads beside the gate's. `rowIds` null reads the rows elsewhere (the review). */
export function splitSpecs(orgId: string, rowIds: readonly string[] | null): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...rateSpecs(orgId),
    applyOrg: { collection: "hoa_organizations", fields: ["id", "allocation_order"], filter: { id: { _eq: orgId } }, limit: 1 },
    ...(rowIds
      ? {
          rows: { collection: "bank_transactions", fields: ["id", "date", "amount", "source", "unit", "removed_at"], filter: { ...org, id: { _in: [...rowIds] } }, limit: -1 },
          lines: {
            collection: "bank_row_lines",
            fields: [...LINE_FIELDS],
            filter: { ...org, kind: { _in: ["owner_payment", "paid_ahead"] } },
            limit: -1,
          },
        }
      : {}),
  };
}

/**
 * Split by Fund over what `splitSpecs` read. `homes` gives a row a home (and
 * the months it is for) that is not on it yet: the assistant's suggestion,
 * split by the same rule before anyone confirms it.
 */
export function splitFromRead(
  read: Record<string, any[]>,
  rowIds: readonly string[],
  opts: { homes?: ReadonlyMap<string, { unitId: string; months: string[] | null }> } = {},
) {
  const start = booksStartFrom(read);
  if (!start) refusePast(409, "no_start", "Choose the day your books start first.");
  const rates = (read.rates ?? []).map(pastRateOf);
  if (!rates.length) refusePast(409, "no_rates", "Add your past rates first: the split reads what each home owed.");

  const lines = (read.lines ?? []).filter((l) => l.kind === "owner_payment" || l.kind === "paid_ahead").map((l) => ({
    row: String(bankRefId(l.row)),
    kind: String(l.kind) as LineKind,
    unitId: bankRefId(l.unit),
    fundId: bankRefId(l.fund),
    category: (l.category ?? null) as string | null,
    forMonths: Array.isArray(l.for_months) ? (l.for_months as Array<{ month: string; cents: number }>).map((m) => ({ month: String(m.month), cents: Number(m.cents) })) : null,
    monthsBy: (l.months_by ?? null) as string | null,
    confirmed: !!bankRefId(l.confirmed_by),
  }));
  const chosen = new Set(rowIds);
  const paid = new Map<string, PaidLine[]>();
  for (const l of lines) {
    if (!l.confirmed || !l.unitId || chosen.has(l.row)) continue;
    paid.set(l.unitId, [...(paid.get(l.unitId) ?? []), ...paidLinesOf([l])]);
  }

  const skipped: Array<{ rowId: string; reason: keyof typeof SKIP_TEXT; message: string }> = [];
  const skip = (rowId: string, reason: keyof typeof SKIP_TEXT) => skipped.push({ rowId, reason, message: SKIP_TEXT[reason] });
  const rowsById = new Map((read.rows ?? []).map((r) => [String(r.id), r]));
  const payments: BulkPayment[] = [];
  for (const id of rowIds) {
    const row = rowsById.get(id);
    if (!row || row.removed_at) {
      skip(id, "not_found");
      continue;
    }
    const date = String(row.date).slice(0, 10);
    if (!isPastRow({ date, source: row.source }, start)) {
      skip(id, "not_past");
      continue;
    }
    const amountCents = cents(row.amount);
    if (amountCents <= 0) {
      skip(id, "money_out");
      continue;
    }
    const own = lines.filter((l) => l.row === id);
    const given = opts.homes?.get(id);
    const home = given?.unitId ?? singleHomeOf(own.map((l) => ({ amountCents: 0, kind: l.kind, unitId: l.unitId }))) ?? bankRefId(row.unit);
    if (!home) {
      skip(id, "no_home");
      continue;
    }
    const typed = given ? (given.months ?? []) : own.filter((l) => l.monthsBy === "person" || l.monthsBy === "assistant").flatMap((l) => (l.forMonths ?? []).map((m) => m.month));
    payments.push({ rowId: id, unitId: home, amountCents, date, months: typed.length ? typed : null });
  }

  const startMonth = start!.slice(0, 7);
  const first = [...rates.map((r) => r.fromMonth), ...payments.map((p) => p.date.slice(0, 7))].sort()[0] ?? startMonth;
  const months = monthsBetween(first < startMonth ? first : startMonth, addMonths(startMonth, 11));
  const owed = owedTable(rates, unitFactsOf(read.units ?? []), months, overridesOf(read.years ?? []));
  const proposed = proposeFundSplits(payments, { owed, paid, applyOrder: asApplyOrder(read.applyOrg?.[0]?.allocation_order), startDate: start! });

  const totals = new Map<string, number>();
  const rows = payments.map((p) => {
    const r = proposed.get(p.rowId)!;
    for (const l of r.lines) {
      const key = l.kind === "owner_payment" ? `fund:${l.fundId ?? ""}` : l.kind;
      totals.set(key, (totals.get(key) ?? 0) + l.amountCents);
    }
    return { rowId: p.rowId, unit: p.unitId, lines: r.lines.map(wireOf), why: r.why };
  });
  return {
    rows,
    skipped,
    totals: {
      funds: [...totals].filter(([k]) => k.startsWith("fund:")).map(([k, c]) => ({ fund: k.slice(5) || null, amount: dollars(c) })),
      paidAhead: dollars(totals.get("paid_ahead") ?? 0),
      unexplained: dollars(totals.get("unexplained") ?? 0),
    },
  };
}
