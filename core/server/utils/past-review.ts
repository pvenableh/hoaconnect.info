/**
 * Review with the Assistant (docs/plan-past-books-worksheet.md §2.2a,
 * docs/spec-past-books.md §13 `POST review`, PB.8a).
 *
 *   - `reviewSpecs`: what the review reads, in the gate's one batched read:
 *     the year's rows (and the year before, for earlier labels), every line,
 *     homes with their owners and remembered payer names, funds, accounts and
 *     what Split by Fund reads (rates, years, the apply order).
 *   - `prepareReview`: the rows to review (the ones asked about, else the
 *     year's rows not yet labelled) and the payload (`reviewPayload`), which
 *     holds no account, card, routing, reference or check number and no id.
 *   - `reviewPastRows`: the one model call. Refuses an empty wallet, charges
 *     what the call used, records a line of AI history (never the rows).
 *   - `answerReview`: each suggestion as the lines `lines/bulk` takes, marked
 *     `suggested_from: assistant` with its reason. An owner payment whose home
 *     the assistant found is split by fund from the past rates (`splitFromRead`)
 *     when there are rates. Lines the routes would refuse say why, so the
 *     person edits them before accepting. Nothing is written here.
 */
import type { H3Event } from "h3";
import { MODEL_TIERS } from "#core/shared/ai/credits";
import { cents } from "#core/shared/money/charge-corrections";
import { gateOn, ORG_GATE_KEY } from "#core/server/utils/addons";
import { bankRefId, booksStartFrom } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { LINE_FIELDS, rowYearOf } from "#core/server/utils/past-lines";
import { lockedMonthsIn, refuseShared } from "#core/server/utils/past-year-rules";
import { splitFromRead, splitSpecs } from "#core/server/utils/past-rate-routes";
import { partyUnitLabel } from "#core/server/utils/payment-names";
import { pastRateOf } from "#core/shared/bank/past-rates";
import { isPastLink } from "#core/shared/bank/past-homes";
import { accountFundOf, HOME_KINDS, isPastRow, lineRefusal, normaliseLine, REFUSAL_TEXT, rowState, type LineDraft, type LineKind } from "#core/shared/bank/row-lines";
import {
  REVIEW_MAX_ROWS, REVIEW_SYSTEM, REVIEW_TOOL, REVIEW_TOOL_NAME, reviewFrom, reviewPayload,
  type ReviewExample, type ReviewHome, type ReviewKeys, type ReviewRow, type ReviewSuggestion,
} from "#core/shared/bank/past-review";
import { chargeForCompletion, getWalletSummary } from "./ai-wallet";
import { recordAiActivity } from "./ai-activity";
import { getLlmProvider } from "./llm/provider";

export const REVIEW_MODEL = MODEL_TIERS.standard;
const REVIEW_MAX_TOKENS = 16000;

const dollars = (c: number) => c / 100;

// ── Reads ───────────────────────────────────────────────────────────────────

export function reviewSpecs(orgId: string, year: number): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...splitSpecs(orgId, null),
    // A fiscal year ending in `year` lies within these two calendar years; the year before gives earlier labels.
    rows: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount", "name", "merchant", "source", "account", "unit", "vendor", "removed_at"],
      filter: { ...org, removed_at: { _null: true }, pending: { _eq: false }, date: { _gte: `${year - 2}-01-01`, _lte: `${year}-12-31` } },
      sort: ["date", "id"],
      limit: -1,
    },
    lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS], filter: org, sort: ["position"], limit: -1 },
    owners: {
      collection: "hoa_member_units",
      fields: ["unit_id", "member_type", "start_date", "end_date", "status", "member_id.first_name", "member_id.last_name", "member_id.member_type"],
      filter: { unit_id: { organization: { _eq: orgId } } },
      limit: -1,
    },
    payerNames: { collection: "payment_names", fields: ["name", "unit", "end_date"], filter: org, limit: -1 },
    accounts: { collection: "bank_accounts", fields: ["id", "name", "fund"], filter: org, limit: -1 },
  };
}

// ── The rows and the payload ────────────────────────────────────────────────

export interface PreparedReview {
  rows: Array<ReviewRow & { source: string | null }>;
  /** Rows of the year left for another review (over the most one review takes). */
  more: number;
  payload: Record<string, unknown>;
  keys: ReviewKeys;
}

const linesByRow = (read: Record<string, any[]>) => {
  const by = new Map<string, Record<string, any>[]>();
  for (const l of read.lines ?? []) {
    const row = String(bankRefId(l.row));
    by.set(row, [...(by.get(row) ?? []), l]);
  }
  return by;
};

const stateOf = (lines: readonly Record<string, any>[], rowCents: number) =>
  rowState(lines.map((l) => ({ amountCents: cents(l.amount), kind: l.kind, confirmed: !!bankRefId(l.confirmed_by) })), rowCents);

const rateWho = (scope: string, unitIds: readonly string[], labels: Map<string, string>) =>
  scope === "all" ? "every home" : unitIds.map((u) => labels.get(u) ?? "a home").join(", ");

/**
 * The rows to review and what is sent. Asked-about rows must be past rows of
 * the year; a labelled row is left out (it is already a person's word).
 */
export function prepareReview(read: Record<string, any[]>, year: number, rawIds: unknown): PreparedReview {
  const start = booksStartFrom(read);
  if (!start) refusePast(409, "no_start", "Choose the day your books start first.");
  const made = (read.years ?? []).find((y) => Number(y.year) === year);
  if (made?.state === "closed") refusePast(409, "year_closed", REFUSAL_TEXT.year_closed);
  if (made && made.source !== "statements") refusePast(409, "other_source", `${year} is in Past Years from a reference ledger.`);

  const byRow = linesByRow(read);
  const accountName = new Map((read.accounts ?? []).map((a) => [String(a.id), (a.name ?? null) as string | null]));
  const past = (read.rows ?? []).filter((r) => isPastRow({ date: String(r.date), source: r.source }, start));
  const inYear = past.filter((r) => rowYearOf(r.date, read) === year);
  const asked = Array.isArray(rawIds) ? new Set(rawIds.map((v) => String(v ?? "")).filter(Boolean)) : null;
  const open = (r: Record<string, any>) => {
    const s = stateOf(byRow.get(String(r.id)) ?? [], cents(r.amount));
    return s === "unlabelled" || s === "suggested";
  };
  const locked = lockedMonthsIn(read);
  const wanted = inYear.filter((r) => (asked ? asked.has(String(r.id)) : true) && open(r));
  // Months owners see take no label, so they are not reviewed.
  const chosen = wanted.filter((r) => !locked.has(String(r.date).slice(0, 7)));
  if (!chosen.length) refuseShared(wanted.map((r) => String(r.date).slice(0, 7)), locked);
  if (!chosen.length) refusePast(400, "no_rows", asked ? "The chosen rows are already labelled." : "Every row of this year is labelled.");

  const units = read.units ?? [];
  const labels = new Map(units.map((u) => [String(u.id), partyUnitLabel(u)]));
  const ownersOf = new Map<string, ReviewHome["owners"][number][]>();
  for (const o of read.owners ?? []) {
    const kind = o.member_type ?? o.member_id?.member_type;
    if (!isPastLink(o) || (kind && kind !== "owner")) continue;
    const name = [o.member_id?.first_name, o.member_id?.last_name].filter(Boolean).join(" ").trim();
    const unit = bankRefId(o.unit_id);
    if (!name || !unit) continue;
    ownersOf.set(unit, [...(ownersOf.get(unit) ?? []), { name, from: o.start_date ?? null, to: o.end_date ?? null }]);
  }
  const namesOf = new Map<string, string[]>();
  for (const n of read.payerNames ?? []) {
    const unit = bankRefId(n.unit);
    if (unit && n.name) namesOf.set(unit, [...(namesOf.get(unit) ?? []), String(n.name)]);
  }
  const homes: ReviewHome[] = units.map((u) => ({ id: String(u.id), label: labels.get(String(u.id))!, owners: ownersOf.get(String(u.id)) ?? [], knownNames: namesOf.get(String(u.id)) ?? [] }));

  const examples: ReviewExample[] = [];
  for (const r of [...past].reverse()) {
    const lines = (byRow.get(String(r.id)) ?? []).filter((l) => bankRefId(l.confirmed_by));
    if (!lines.length || stateOf(lines, cents(r.amount)) !== "labelled") continue;
    const first = lines[0]!;
    examples.push({ name: (r.name || r.merchant || "") as string, homeId: bankRefId(first.unit), kind: first.kind as LineKind, category: first.category ?? null });
  }

  const rates = (read.rates ?? []).map(pastRateOf);
  const rows = chosen.slice(0, REVIEW_MAX_ROWS).map((r) => ({
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    amountCents: cents(r.amount),
    name: (r.name || r.merchant || "") as string,
    account: accountName.get(String(bankRefId(r.account))) ?? null,
    source: (r.source ?? null) as string | null,
  }));
  const fundsOn = gateOn(read[ORG_GATE_KEY]?.[0], "funds");
  const { payload, keys } = reviewPayload({
    rows,
    homes,
    funds: (read.funds ?? []).filter((f) => f.status !== "archived").map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund") })),
    rates: rates.map((r) => ({ fromMonth: r.fromMonth, stream: r.stream, title: r.title, amountCents: r.amountCents, frequency: r.frequency, who: rateWho(r.scope, r.unitIds, labels) })),
    examples,
    fundsOn,
  });
  return { rows, more: chosen.length - rows.length, payload, keys };
}

// ── The model call ──────────────────────────────────────────────────────────

export async function reviewPastRows(event: H3Event, input: { orgId: string; userId: string; payload: Record<string, unknown>; rowCount: number }): Promise<{ input: unknown; credits: number }> {
  const { orgId, userId, payload, rowCount } = input;
  if ((await getWalletSummary(orgId)).balanceCredits <= 0) {
    throw createError({
      statusCode: 402,
      statusMessage: "The community's AI credits are used up. Add credits to review with the assistant.",
      data: { reason: "insufficient_credits", error: "insufficient_credits" },
    });
  }
  const completion = await getLlmProvider().completeWithTools({
    model: REVIEW_MODEL,
    maxTokens: REVIEW_MAX_TOKENS,
    system: [{ text: REVIEW_SYSTEM, cache: true }],
    messages: [{ role: "user", content: JSON.stringify(payload) }],
    tools: [REVIEW_TOOL as any],
    toolChoice: "any",
  });
  const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: REVIEW_MODEL, feature: "ask" });
  if (completion.stopReason === "max_tokens") refusePast(422, "review_too_long", "Too many rows to review at once. Choose fewer rows, or one month.");
  const call = completion.toolCalls.find((c) => c.name === REVIEW_TOOL_NAME);
  if (completion.stopReason === "refusal" || !call) refusePast(422, "review_unanswered", "The assistant could not review these rows. Try again, or fewer rows.");
  const told = Array.isArray((call!.input as any)?.suggestions) ? (call!.input as any).suggestions.length : 0;

  // The operator's history: how many rows and suggestions, never the rows or the owners.
  await recordAiActivity(event, {
    orgId,
    userId,
    surface: "assistant",
    question: `Reviewed ${rowCount} past bank ${rowCount === 1 ? "row" : "rows"}`,
    answer: `${told} ${told === 1 ? "suggestion" : "suggestions"}`,
    model: REVIEW_MODEL,
    usage: completion.usage,
    credits: charge.credits,
    transactionId: charge.transactionId ?? null,
  });
  return { input: call!.input, credits: charge.credits };
}

// ── The answer ──────────────────────────────────────────────────────────────

/** A line as `lines/bulk` takes it. */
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

export function answerReview(read: Record<string, any[]>, prepared: PreparedReview, toolInput: unknown) {
  const { suggestions, lookAt } = reviewFrom(toolInput, prepared.keys);
  const start = booksStartFrom(read)!;
  const fundsOn = gateOn(read[ORG_GATE_KEY]?.[0], "funds");
  const rowsById = new Map(prepared.rows.map((r) => [r.id, r]));
  const accountOf = new Map((read.rows ?? []).map((r) => [String(r.id), String(bankRefId(r.account) ?? "")]));
  const funds = (read.funds ?? []).map((f) => ({ id: String(f.id), kind: (f.kind ?? null) as string | null }));
  const accountFund = new Map((read.accounts ?? []).map((a) => [String(a.id), fundsOn ? accountFundOf({ fund: bankRefId(a.fund) }, funds) : bankRefId(a.fund)]));
  const ctx = {
    startDate: start,
    fundsOn,
    yearClosed: false,
    units: new Set((read.units ?? []).map((u) => String(u.id))),
    funds: new Set((read.funds ?? []).map((f) => String(f.id))),
  };

  // Owner payments with a home are split by fund from the rates, as Split by Fund would.
  const splitHomes = new Map<string, { unitId: string; months: string[] | null }>();
  if ((read.rates ?? []).length) {
    for (const s of suggestions) {
      if (s.kind === "owner_payment" && s.unitId && (rowsById.get(s.rowId)?.amountCents ?? 0) > 0) splitHomes.set(s.rowId, { unitId: s.unitId, months: s.months });
    }
  }
  const split = splitHomes.size ? splitFromRead(read, [...splitHomes.keys()], { homes: splitHomes }) : null;
  const splitOf = new Map((split?.rows ?? []).map((r) => [r.rowId, r]));

  const mark = (l: LineDraft, s: ReviewSuggestion): LineDraft => ({
    ...l,
    suggestedFrom: "assistant",
    suggestedReason: s.reason,
    monthsBy: l.forMonths ? (s.months ? "assistant" : (l.monthsBy ?? "rule")) : null,
  });

  const out = suggestions.flatMap((s) => {
    const row = rowsById.get(s.rowId);
    if (!row) return [];
    const ownFund = accountFund.get(accountOf.get(s.rowId) ?? "") ?? null;
    let lines: LineDraft[];
    let why: string[] = [];
    const proposed = splitOf.get(s.rowId);
    if (proposed) {
      lines = proposed.lines.map((w) => ({
        amountCents: cents(w.amount),
        kind: w.kind as LineKind,
        unitId: w.unit,
        fundId: w.fund,
        category: w.category,
        forMonths: w.forMonths?.map((m) => ({ month: m.month, cents: cents(m.amount) })) ?? null,
        monthsBy: w.monthsBy as LineDraft["monthsBy"],
        note: w.note,
      }));
      why = proposed.why;
    } else {
      const oneMonth = s.kind === "owner_payment" && s.months?.length === 1 ? [{ month: s.months[0]!, cents: row.amountCents }] : null;
      lines = [
        {
          amountCents: row.amountCents,
          kind: s.kind,
          unitId: HOME_KINDS.has(s.kind) ? s.unitId : null,
          fundId: s.fundId ?? (fundsOn && (s.kind === "expense" || s.kind === "other_income") ? ownFund : null),
          category: s.category,
          forMonths: oneMonth,
          note: s.kind === "other_income" || s.kind === "not_ours" ? (s.note ?? s.reason) : s.note,
        },
      ];
    }
    lines = lines.map((l) => mark(normaliseLine(l, { accountFundId: ownFund, fundsOn }), s));
    const refusal = lineRefusal({ amountCents: row.amountCents, date: row.date, source: row.source }, lines, ctx);
    return [{ rowId: s.rowId, reason: s.reason, why, lines: lines.map(wireOf), problem: refusal ? REFUSAL_TEXT[refusal.reason] : null }];
  });

  return {
    suggestions: out,
    lookAt,
    reviewed: prepared.rows.length,
    unexplained: prepared.rows.length - out.length,
    more: prepared.more,
  };
}
