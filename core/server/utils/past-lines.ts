/**
 * Labelling past bank rows (docs/spec-past-books.md §4, §8.4, §11, §13).
 *
 *   - `labelRows`: one batched read (the gate's, the rows, their lines, the
 *     community's homes, funds, vendors, accounts and years), every row
 *     checked before anything is written (`lineRefusal`), then one delete of
 *     the rows' old lines, one create of the new ones (and its author write),
 *     and the party writer for the rows whose lines name one home. A bulk label
 *     of any size is the same handful of requests.
 *   - `clearRows`: takes a row's lines off; its party stays.
 *   - `createPastYears`: a fiscal year in Past Years, refused while the board
 *     has typed monthly totals for it (FD.6; §8.4's mirror check).
 *
 * Only rows before the books' start, or uploaded rows, take lines. A closed
 * year takes no write. Money in dollars at the edges, cents inside.
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { gateOn, ORG_GATE_KEY } from "#core/server/utils/addons";
import { bankRefId, booksStartFrom, booksStartSpecs, guardBank } from "#core/server/utils/bank";
import { postLedgerSafely } from "#core/server/utils/ledger-post";
import { createManyAs } from "#core/server/utils/create-as";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { pastBooksGate, refusePast, suggestedByFields, type PastBooksViewer } from "#core/server/utils/past-books";
import { writeRowParties, type PartyWrite } from "#core/server/utils/bank-party";
import { proposeTransferPairs, type FeedRow } from "#core/shared/bank/pairing";
import { learnFromRows } from "#core/server/utils/bank-learner";
import { answerFromLines } from "#core/shared/bank/payee-memory";
import { HELPER_CONFIRM_TEXT } from "#core/shared/bank/past-helpers";
import { monthYear } from "#core/shared/finance/month-totals";
import {
  homesOf, isPastRow, LINE_KINDS, lineRefusal, normaliseLine, REFUSAL_TEXT, rowState, singleHomeOf, SUGGESTED_FROM, suggestLines,
  type LineDraft, type LineKind, type LineRefusalReason, type SuggestedLine, type SuggestFacts,
} from "#core/shared/bank/row-lines";

const deleteItems = (...a: unknown[]) => (sdk as any).deleteItems(...a);

/** The most rows one bulk label takes (§13). */
export const MAX_BULK_ROWS = 500;

// ── FD.6's typed monthly totals (§8.4) ───────────────────────────────────────

/**
 * Where the board's typed monthly totals are (docs/spec-finance-dashboard.md
 * §6). Only months in use count: a year switched to recorded money has none.
 * The test `past-books-lines.test.ts` › "the FD.6 mirror check" fails when
 * another collection of typed months appears without being named here.
 */
export const TYPED_MONTHS = { collection: "month_totals" } as const;

export function typedMonthsSpec(orgId: string): Record<string, any> {
  return {
    typedMonths: { collection: TYPED_MONTHS.collection, fields: ["id", "month"], filter: { organization: { _eq: orgId }, set_aside_at: { _null: true } }, limit: -1 },
  };
}

/** The fiscal years whose typed monthly totals are in use. */
export const typedYearsOf = (read: Record<string, any[]>, startMonth: number): Set<number> => new Set((read.typedMonths ?? []).map((r) => monthYear(String(r.month), startMonth)));

// ── Reads ───────────────────────────────────────────────────────────────────

export const LINE_FIELDS = [
  "id", "row", "past_year", "position", "amount", "kind", "unit", "member", "fund", "category", "for_months", "months_by", "vendor", "other_row", "note",
  "suggested_from", "suggested_reason", "confirmed_by", "confirmed_at",
] as const;

const ROW_FIELDS = ["id", "date", "amount", "name", "merchant", "source", "account", "unit", "vendor", "pending", "removed_at", "payee_key", "learned"] as const;
export const YEAR_FIELDS = ["id", "year", "scope_key", "source", "state", "closed_at"] as const;

/** What a past-books write reads beside the gate's: the start, the fiscal year, the years, FD.6's typed months. */
export function yearSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    fiscalOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
    years: { collection: "past_years", fields: [...YEAR_FIELDS], filter: org, limit: -1 },
    ...typedMonthsSpec(orgId),
  };
}

function labelSpecs(orgId: string, rowIds: readonly string[]): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...yearSpecs(orgId),
    rows: { collection: "bank_transactions", fields: [...ROW_FIELDS], filter: { ...org, id: { _in: [...rowIds] } }, limit: -1 },
    lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS, ...suggestedByFields()], filter: { ...org, row: { _in: [...rowIds] } }, limit: -1 },
    units: { collection: "hoa_units", fields: ["id"], filter: org, limit: -1 },
    funds: { collection: "finance_funds", fields: ["id"], filter: org, limit: -1 },
    vendors: { collection: "hoa_vendors", fields: ["id"], filter: org, limit: -1 },
    accounts: { collection: "bank_accounts", fields: ["id", "fund"], filter: org, limit: -1 },
  };
}

// ── Bodies ──────────────────────────────────────────────────────────────────

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A line as sent: amounts in dollars, `forMonths` as `[{ month, amount }]`. */
export function lineFrom(raw: any): LineDraft {
  if (!raw || typeof raw !== "object") refusePast(400, "bad_line", "Each line needs an amount and a kind.");
  const kind = raw.kind as LineKind;
  if (!(LINE_KINDS as readonly string[]).includes(kind)) refusePast(400, "bad_line", "Each line needs one of the kinds.");
  const amount = Number(raw.amount);
  if (!Number.isFinite(amount)) refusePast(400, "bad_line", "Each line needs an amount in dollars.");
  const months = raw.forMonths == null ? null : Array.isArray(raw.forMonths) ? raw.forMonths : refusePast(400, "bad_line", "forMonths is a list.");
  const from = str(raw.suggestedFrom);
  return {
    amountCents: cents(amount),
    kind,
    unitId: str(raw.unit),
    memberId: str(raw.member),
    fundId: str(raw.fund),
    category: str(raw.category),
    forMonths: months ? (months as any[]).map((m) => ({ month: String(m?.month ?? ""), cents: cents(m?.amount) })) : null,
    monthsBy: ["rule", "person", "assistant"].includes(raw.monthsBy) ? raw.monthsBy : months ? "person" : null,
    vendorId: str(raw.vendor),
    otherRowId: str(raw.otherRow),
    note: typeof raw.note === "string" ? raw.note : null,
    suggestedFrom: from && (SUGGESTED_FROM as readonly string[]).includes(from) ? (from as LineDraft["suggestedFrom"]) : null,
    suggestedReason: str(raw.suggestedReason),
  };
}

export function linesFrom(raw: unknown): LineDraft[] {
  if (!Array.isArray(raw) || !raw.length) refusePast(400, "bad_lines", "Send the row's lines.");
  return (raw as unknown[]).map(lineFrom);
}

// ── Answers ─────────────────────────────────────────────────────────────────

const dollars = (c: number) => c / 100;

export function lineOut(l: Record<string, any>) {
  return {
    id: String(l.id),
    row: bankRefId(l.row),
    pastYear: bankRefId(l.past_year),
    position: Number(l.position ?? 0),
    amount: Number(l.amount ?? 0),
    kind: l.kind ?? null,
    unit: bankRefId(l.unit),
    member: bankRefId(l.member),
    fund: bankRefId(l.fund),
    category: l.category ?? null,
    forMonths: Array.isArray(l.for_months) ? l.for_months.map((m: any) => ({ month: m.month, amount: dollars(Number(m.cents ?? 0)) })) : null,
    monthsBy: l.months_by ?? null,
    vendor: bankRefId(l.vendor),
    otherRow: bankRefId(l.other_row),
    note: l.note ?? null,
    suggestedFrom: l.suggested_from ?? null,
    suggestedReason: (l.suggested_reason ?? null) as string | null,
    confirmed: !!bankRefId(l.confirmed_by),
  };
}

// ── Suggestions computed on read (docs/spec-bank-learner.md §5) ─────────────

/**
 * The best suggestion for each row that has no lines, by row id, as the screen
 * reads a line. Computed from the row's home, a transfer pair among those rows
 * and the dues of the row's month; never stored, so a read writes nothing.
 */
export function suggestionsFor(
  rows: ReadonlyArray<Record<string, any>>,
  hasLines: (rowId: string) => boolean,
  dues: (month: string) => Array<{ unitId: string; cents: number }>,
  /** The payee's memory and the assistant's stored answer for a row (bank-learner.ts `memoryFactsFor`). */
  memoryOf?: (row: Record<string, any>) => Pick<SuggestFacts, "memory" | "assistant" | "pack">,
) {
  const open = rows.filter((r) => !hasLines(String(r.id)));
  const pairOf = new Map<string, string>();
  for (const p of proposeTransferPairs(open as unknown as FeedRow[])) {
    pairOf.set(p.outId, p.inId);
    pairOf.set(p.inId, p.outId);
  }
  const byMonth = new Map<string, Array<{ unitId: string; cents: number }>>();
  const duesOf = (month: string) => byMonth.get(month) ?? byMonth.set(month, dues(month)).get(month)!;
  return new Map(
    open.flatMap((r) => {
      const id = String(r.id);
      const [best] = suggestLines(
        { amountCents: cents(r.amount) },
        { rowUnitId: bankRefId(r.unit), pairRowId: pairOf.get(id), dues: duesOf(String(r.date).slice(0, 7)), ...memoryOf?.(r) },
      );
      return best ? [[id, draftOut(best)] as const] : [];
    }),
  );
}

/** A suggestion in a line's wire shape; nothing is stored, so it has no id. */
export const draftOut = (l: SuggestedLine) => ({
  id: "",
  amount: l.amountCents / 100,
  kind: l.kind,
  unit: l.unitId ?? null,
  member: null,
  fund: l.fundId ?? null,
  category: l.category ?? null,
  forMonths: null,
  monthsBy: null,
  vendor: l.vendorId ?? null,
  otherRow: l.otherRowId ?? null,
  note: null,
  suggestedFrom: l.suggestedFrom ?? null,
  suggestedReason: l.suggestedReason ?? null,
  confirmed: false,
  /** Only memory is ever strong (spec §3.3). */
  strength: l.strength,
});

const stateOf = (lines: readonly Record<string, any>[], rowCents: number) =>
  rowState(lines.map((l) => ({ amountCents: cents(l.amount), kind: l.kind, confirmed: !!bankRefId(l.confirmed_by) })), rowCents);

// ── Years ───────────────────────────────────────────────────────────────────

export const yearScopeKey = (orgId: string, year: number) => `${orgId}:${year}`;

/** The fiscal year a row is in (the year it ends in). */
export const rowYearOf = (date: string, read: Record<string, any[]>): number => fiscalYearOf(String(date).slice(0, 10), startMonthOf(read.fiscalOrg?.[0]));

/**
 * Why a year cannot be made a statements year, or null: no start, a year with
 * no month before the start, a year with typed monthly totals (FD.6), a year
 * that already has another source.
 */
export function yearRefusal(year: number, read: Record<string, any[]>): { status: 409 | 400; reason: string; message: string } | null {
  if (!Number.isInteger(year) || year < 1990 || year > 2100) return { status: 400, reason: "bad_year", message: "Choose a year." };
  const start = booksStartFrom(read);
  if (!start) return { status: 409, reason: "no_start", message: "Choose the day your books start first." };
  if (fiscalYearRange(year, startMonthOf(read.fiscalOrg?.[0])).start >= start) {
    return { status: 409, reason: "after_start", message: `${year} is not before your books start.` };
  }
  const had = (read.years ?? []).find((y) => Number(y.year) === year);
  // A worksheet begun before the months were typed goes on; sharing it is what is refused (setShared).
  if (!had && typedYearsOf(read, startMonthOf(read.fiscalOrg?.[0])).has(year)) return { status: 409, reason: "typed_totals", message: `${year} has monthly totals entered by the board.` };
  if (had && had.source !== "statements") return { status: 409, reason: "other_source", message: `${year} is in Past Years from a reference ledger.` };
  return null;
}

/** Makes the statements years not yet made; answers every year's row by number. */
export async function createPastYears(orgId: string, userId: string, years: readonly number[], read: Record<string, any[]>): Promise<Map<number, Record<string, any>>> {
  const byYear = new Map<number, Record<string, any>>((read.years ?? []).map((y) => [Number(y.year), y]));
  const fresh = [...new Set(years)].filter((y) => !byYear.has(y));
  for (const y of new Set(years)) {
    const r = yearRefusal(y, read);
    if (r) refusePast(r.status, r.reason, r.message, { year: y });
  }
  if (fresh.length) {
    const made = await guardBank(() =>
      createManyAs<Record<string, any>>(
        "past_years",
        fresh.map((year) => ({ organization: orgId, year, scope_key: yearScopeKey(orgId, year), source: "statements", state: "working" })),
        userId,
        { query: { fields: [...YEAR_FIELDS] } },
      ),
    );
    for (const y of made) byYear.set(Number(y.year), y);
  }
  return byYear;
}

// ── Labelling ───────────────────────────────────────────────────────────────

/**
 * A row's lines; or `whole`: one line of that kind for the whole row (bulk,
 * Not ours); or `confirm`: a helper's suggestion as it stands, naming the
 * suggested lines the person saw (PB.11a).
 */
export type LabelItem =
  | { rowId: string; lines: LineDraft[]; whole?: never; confirm?: never }
  | { rowId: string; whole: Omit<LineDraft, "amountCents">; lines?: never; confirm?: never }
  | { rowId: string; confirm: string[]; lines?: never; whole?: never };

/** A row's helper suggestion not yet confirmed, in order. */
const openSuggestion = (stored: readonly Record<string, any>[]) =>
  stored.filter((l) => l.suggested_from === "helper" && !bankRefId(l.confirmed_by)).sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));

const storedDraft = (l: Record<string, any>): LineDraft => ({
  amountCents: cents(l.amount),
  kind: l.kind,
  unitId: bankRefId(l.unit),
  memberId: bankRefId(l.member),
  fundId: bankRefId(l.fund),
  category: l.category ?? null,
  forMonths: l.for_months ?? null,
  monthsBy: l.months_by ?? null,
  vendorId: bankRefId(l.vendor),
  otherRowId: bankRefId(l.other_row),
  note: l.note ?? null,
  suggestedFrom: "helper",
  suggestedReason: l.suggested_reason ?? null,
});

/** What the lines say the money is. Months and notes aside: changing only those is still the helper's answer. */
const labelKey = (lines: readonly LineDraft[]) =>
  lines.map((l) => [l.kind, l.amountCents, l.unitId, l.fundId, l.category, l.vendorId, l.otherRowId].map((v) => v ?? "").join("|")).sort().join(";");

type RowReason = LineRefusalReason | "not_found" | "row_removed" | "other_source" | "already_labelled" | "helper_confirm" | "no_suggestion" | "suggestion_changed";
const ROW_TEXT: Record<RowReason, string> = {
  ...REFUSAL_TEXT,
  already_labelled: "That row is already labelled. Leave a note instead.",
  not_found: "That row is not in this community's bank rows.",
  row_removed: "The bank removed that row.",
  other_source: "That year is in Past Years from a reference ledger.",
  helper_confirm: HELPER_CONFIRM_TEXT,
  no_suggestion: "That row has no helper's suggestion waiting.",
  suggestion_changed: "The suggestion changed. Read it again before confirming.",
};

const STATUS: Partial<Record<RowReason, 403 | 404 | 409>> = {
  year_closed: 409, after_start: 409, not_found: 404, row_removed: 409, other_source: 409, already_labelled: 409, helper_confirm: 403,
  no_suggestion: 409, suggestion_changed: 409,
};

interface RowProblem {
  rowId: string;
  reason: RowReason;
  lineIndex?: number;
  gap?: number;
}

function refuseRows(problems: readonly RowProblem[]): never {
  const first = problems[0]!;
  return refusePast(STATUS[first.reason] ?? 422, first.reason, problems.length > 1 ? `${problems.length} rows could not be labelled. ${ROW_TEXT[first.reason]}` : ROW_TEXT[first.reason], {
    rows: problems,
  });
}

/**
 * Label rows: each row's lines replace the ones it had, confirmed by the
 * caller. All rows are checked first; one refusal writes nothing.
 * `replaceParty`: a row whose lines name one home that differs from the home
 * already on the row is refused (409 `party_differs`) unless the person said
 * to change it.
 *
 * `suggest` (PB.11): a past books helper at the suggest level. The lines are
 * written as suggestions (`suggested_from: helper`, the helper in
 * `suggested_by`, nobody in `confirmed_by`), counted nowhere until someone who
 * labels confirms them; they replace only a row's unconfirmed lines (a row
 * with a confirmed line is refused) and put no home on the row.
 * Confirming a helper's suggestion keeps the helper named.
 *
 * Confirming a helper's suggestion is `canConfirmHelper`'s (PB.11a), not every
 * labeller's: a `confirm` item takes only that right, and writes the stored
 * lines; a labeller without it may still label such a row their own way, but
 * not with the helper's answer, and never in the helper's name.
 */
export async function labelRows(event: H3Event, orgId: string, items: readonly LabelItem[], opts: { replaceParty?: boolean; suggest?: boolean } = {}) {
  if (!items.length) refusePast(400, "no_rows", "Choose the rows to label.");
  if (items.length > MAX_BULK_ROWS) refusePast(400, "too_many_rows", `Label at most ${MAX_BULK_ROWS} rows at once.`);
  const ids = items.map((i) => i.rowId);
  if (new Set(ids).size !== ids.length) refusePast(400, "row_twice", "A row is in the list twice.");

  const suggest = opts.suggest === true;
  const confirming = items.every((i) => !!i.confirm);
  const need = suggest ? "canSuggest" : confirming ? "canConfirmHelper" : "canLabel";
  const doing = suggest ? "Suggesting labels" : confirming ? "Confirming a helper's suggestion" : "Labelling past bank rows";
  const { viewer, read } = await pastBooksGate(event, orgId, need, doing, {
    write: true,
    specs: labelSpecs(orgId, ids),
  });
  const ctx = contextOf(read);
  const oldOf = new Map<string, Record<string, any>[]>();
  for (const l of read.lines ?? []) oldOf.set(String(bankRefId(l.row)), [...(oldOf.get(String(bankRefId(l.row))) ?? []), l]);
  const rowsById = new Map((read.rows ?? []).map((r) => [String(r.id), r]));
  const accountFund = new Map((read.accounts ?? []).map((a) => [String(a.id), bankRefId(a.fund)]));
  const yearsByNumber = new Map((read.years ?? []).map((y) => [Number(y.year), y]));

  const problems: RowProblem[] = [];
  const ready: Array<{ row: Record<string, any>; lines: LineDraft[]; year: number }> = [];
  for (const item of items) {
    const row = rowsById.get(item.rowId);
    if (!row) {
      problems.push({ rowId: item.rowId, reason: "not_found" });
      continue;
    }
    if (row.removed_at) {
      problems.push({ rowId: item.rowId, reason: "row_removed" });
      continue;
    }
    const year = rowYearOf(row.date, read);
    const had = yearsByNumber.get(year);
    if (had && had.source !== "statements") {
      problems.push({ rowId: item.rowId, reason: "other_source" });
      continue;
    }
    // A helper suggests only where nothing is confirmed yet (PB.11).
    if (suggest && (oldOf.get(item.rowId) ?? []).some((l) => bankRefId(l.confirmed_by))) {
      problems.push({ rowId: item.rowId, reason: "already_labelled" });
      continue;
    }
    const held = openSuggestion(oldOf.get(item.rowId) ?? []);
    if (item.confirm) {
      const reason = !held.length ? "no_suggestion" : held.map((l) => String(l.id)).sort().join() !== [...item.confirm].sort().join() ? "suggestion_changed" : null;
      if (reason) {
        problems.push({ rowId: item.rowId, reason });
        continue;
      }
    }
    const given = item.confirm ? held.map(storedDraft) : item.whole ? [{ ...item.whole, amountCents: cents(row.amount) }] : item.lines!;
    const fill = { accountFundId: accountFund.get(bankRefId(row.account) ?? "") ?? null };
    let lines = given.map((l) => normaliseLine(l, fill));
    if (!suggest && !viewer.access.canConfirmHelper) {
      if (held.length && labelKey(lines) === labelKey(held.map((l) => normaliseLine(storedDraft(l), fill)))) {
        problems.push({ rowId: item.rowId, reason: "helper_confirm" });
        continue;
      }
      lines = lines.map((l) => (l.suggestedFrom === "helper" ? { ...l, suggestedFrom: null, suggestedReason: null } : l));
    }
    const refusal = lineRefusal({ amountCents: cents(row.amount), date: String(row.date).slice(0, 10), source: row.source ?? "plaid" }, lines, {
      ...ctx,
      yearClosed: had?.state === "closed",
    });
    if (refusal) {
      problems.push({ rowId: item.rowId, reason: refusal.reason, lineIndex: refusal.lineIndex, gap: refusal.gapCents == null ? undefined : dollars(refusal.gapCents) });
      continue;
    }
    ready.push({ row, lines, year });
  }
  if (problems.length) refuseRows(problems);

  // §4.1: one home → that home on the row, its wording remembered; several → none.
  const partyWrites: PartyWrite[] = [];
  const differs: string[] = [];
  for (const { row, lines } of suggest ? [] : ready) {
    const home = singleHomeOf(lines);
    const current = bankRefId(row.unit);
    if (home) {
      if (current && current !== home && !opts.replaceParty) differs.push(String(row.id));
      partyWrites.push({ row: { id: String(row.id), name: row.name, merchant: row.merchant }, party: { kind: "unit", id: home }, remember: true });
    } else if (homesOf(lines).length > 1 && (current || bankRefId(row.vendor))) {
      partyWrites.push({ row: { id: String(row.id), name: row.name, merchant: row.merchant }, party: null, remember: false });
    }
  }
  if (differs.length) {
    refusePast(409, "party_differs", "These rows are already chosen for another home. Confirm the change.", { rows: differs.map((rowId) => ({ rowId })) });
  }

  const years = await createPastYears(orgId, viewer.userId, ready.map((r) => r.year), read);
  const old = (read.lines ?? []).map((l) => String(l.id));
  const at = new Date().toISOString();
  const byField = suggestedByFields().length > 0;
  /** The helper a row's suggestion came from, kept when it is confirmed. */
  const helperOf = (rowId: string) => bankRefId((oldOf.get(rowId) ?? []).find((l) => l.suggested_from === "helper" && bankRefId(l.suggested_by))?.suggested_by);
  const rows = ready.flatMap(({ row, lines, year }) =>
    lines.map((l, position) => ({
      organization: orgId,
      row: String(row.id),
      past_year: years.get(year)?.id ?? null,
      position,
      amount: dollars(l.amountCents),
      kind: l.kind,
      unit: l.unitId ?? null,
      member: l.memberId ?? null,
      fund: l.fundId ?? null,
      category: l.category ?? null,
      for_months: l.forMonths ?? null,
      months_by: l.forMonths ? (l.monthsBy ?? "person") : null,
      vendor: l.vendorId ?? null,
      other_row: l.otherRowId ?? null,
      note: l.note ?? null,
      suggested_from: suggest ? "helper" : (l.suggestedFrom ?? null),
      suggested_reason: l.suggestedReason ?? null,
      ...(byField ? { suggested_by: suggest ? viewer.userId : l.suggestedFrom === "helper" ? helperOf(String(row.id)) : null } : {}),
      confirmed_by: suggest ? null : viewer.userId,
      confirmed_at: suggest ? null : at,
    })),
  );
  if (old.length) await guardBank(() => getTypedDirectus().request(deleteItems("bank_row_lines", old)));
  const made = await guardBank(() => createManyAs<Record<string, any>>("bank_row_lines", rows, viewer.userId, { query: { fields: [...LINE_FIELDS, ...suggestedByFields()] } }));
  const { remembered } = suggest ? { remembered: [] as string[] } : await writeRowParties(orgId, viewer.userId, partyWrites);
  // A person's labels teach the payee's memory; a helper's suggestions do not (spec §6.2).
  if (!suggest) await learnFromRows(orgId, ready.map(({ row, lines }) => ({ ...(row as any), answer: answerFromLines(lines) })));

  await postLedgerSafely(orgId);

  const byRow = new Map<string, Record<string, any>[]>();
  for (const l of made) byRow.set(String(bankRefId(l.row)), [...(byRow.get(String(bankRefId(l.row))) ?? []), l]);
  return {
    rows: ready.map(({ row }) => {
      const lines = byRow.get(String(row.id)) ?? [];
      return { id: String(row.id), state: stateOf(lines, cents(row.amount)), lines: lines.map(lineOut) };
    }),
    remembered,
    viewer,
    members: (read.members ?? []) as any[],
    written: ready.map(({ row }) => ({ id: String(row.id), date: String(row.date).slice(0, 10), name: String(row.name || row.merchant || "Bank row"), amount: Number(row.amount) })),
  };
}

function contextOf(read: Record<string, any[]>) {
  const org = read[ORG_GATE_KEY]?.[0];
  return {
    startDate: booksStartFrom(read),
    fundsOn: gateOn(org, "funds"),
    units: new Set((read.units ?? []).map((u) => String(u.id))),
    funds: new Set((read.funds ?? []).map((f) => String(f.id))),
    vendors: new Set((read.vendors ?? []).map((v) => String(v.id))),
    members: new Set((read.members ?? []).map((m) => String(m.id))),
  };
}

/**
 * Takes the rows' lines off. The party stays (§4.1). A closed year, or a row
 * on or after the start, is refused.
 */
export async function clearRows(event: H3Event, orgId: string, rowIds: readonly string[]): Promise<{ cleared: number; viewer: PastBooksViewer }> {
  const { viewer, read } = await pastBooksGate(event, orgId, "canLabel", "Labelling past bank rows", { write: true, specs: labelSpecs(orgId, rowIds) });
  const start = booksStartFrom(read);
  const yearsByNumber = new Map((read.years ?? []).map((y) => [Number(y.year), y]));
  const problems: RowProblem[] = [];
  for (const id of rowIds) {
    const row = (read.rows ?? []).find((r) => String(r.id) === id);
    if (!row) problems.push({ rowId: id, reason: "not_found" });
    else if (!isPastRow({ date: String(row.date), source: row.source }, start)) problems.push({ rowId: id, reason: "after_start" });
    else if (yearsByNumber.get(rowYearOf(row.date, read))?.state === "closed") problems.push({ rowId: id, reason: "year_closed" });
  }
  if (problems.length) refuseRows(problems);
  const old = (read.lines ?? []).map((l) => String(l.id));
  if (old.length) await guardBank(() => getTypedDirectus().request(deleteItems("bank_row_lines", old)));
  await learnFromRows(orgId, (read.rows ?? []).map((row) => ({ ...(row as any), answer: null })));
  await postLedgerSafely(orgId);
  return { cleared: old.length, viewer };
}
