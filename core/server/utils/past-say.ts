/**
 * "Say it in a sentence" (docs/plan-past-years-questions.md Q3): the read, the
 * payload and the one model call behind `POST past-books/say`.
 *
 *   - `saySpecs`: the rows the screen's questions cover, homes with their
 *     owners and remembered payer names, and vendors, in the gate's one read.
 *   - `prepareSay`: the questions rebuilt from the community's own rows (the
 *     screen sends only each question's kind and row ids), then `sayPayload`.
 *   - `readSentence`: refuses an empty wallet, charges what the call used,
 *     records a line of AI history (never the sentence or the rows).
 *
 * Nothing is written here.
 */
import { NOT_REFERENCE } from "#core/shared/vendors/history";
import type { H3Event } from "h3";
import { MODEL_TIERS } from "#core/shared/ai/credits";
import { cents } from "#core/shared/money/charge-corrections";
import { bankRefId, booksStartFrom } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { rowYearOf } from "#core/server/utils/past-lines";
import { UNIT_FACT_FIELDS } from "#core/server/utils/past-rate-routes";
import { partyUnitLabel, partyVendorLabel } from "#core/server/utils/payment-names";
import { isPastLink } from "#core/shared/bank/past-homes";
import { payeeOfRow } from "#core/shared/bank/payee-key";
import { isPastRow, REFUSAL_TEXT } from "#core/shared/bank/row-lines";
import type { ReviewHome } from "#core/shared/bank/past-review";
import {
  QUESTION_KINDS, SAY_MAX_QUESTIONS, SAY_SYSTEM, SAY_TOOL, SAY_TOOL_NAME, sayPayload, sayText,
  type SayKeys, type SayQuestion,
} from "#core/shared/bank/past-say";
import { chargeForCompletion, getWalletSummary } from "./ai-wallet";
import { recordAiActivity } from "./ai-activity";
import { getLlmProvider } from "./llm/provider";

export const SAY_MODEL = MODEL_TIERS.standard;
const SAY_MAX_TOKENS = 4000;
const ROWS_PER_QUESTION = 500;

interface AskedQuestion {
  kind: SayQuestion["kind"];
  rowIds: string[];
}

/** The screen's questions as sent: a kind and row ids each, nothing else read. */
export function askedQuestions(raw: unknown): AskedQuestion[] {
  return (Array.isArray(raw) ? raw : []).slice(0, SAY_MAX_QUESTIONS).map((q: any) => ({
    kind: (QUESTION_KINDS as readonly unknown[]).includes(q?.kind) ? q.kind : "payee",
    rowIds: (Array.isArray(q?.rowIds) ? q.rowIds : []).slice(0, ROWS_PER_QUESTION).map((v: unknown) => String(v ?? "")).filter(Boolean),
  }));
}

export function saySpecs(orgId: string, asked: readonly AskedQuestion[]): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  const ids = [...new Set(asked.flatMap((q) => q.rowIds))];
  return {
    rows: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount", "name", "merchant", "source"],
      filter: { ...org, id: { _in: ids.length ? ids : ["00000000-0000-0000-0000-000000000000"] }, removed_at: { _null: true }, pending: { _eq: false } },
      limit: -1,
    },
    units: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, sort: ["unit_number"], limit: -1 },
    owners: {
      collection: "hoa_member_units",
      fields: ["unit_id", "member_type", "start_date", "end_date", "status", "member_id.first_name", "member_id.last_name", "member_id.member_type"],
      filter: { unit_id: { organization: { _eq: orgId } } },
      limit: -1,
    },
    payerNames: { collection: "payment_names", fields: ["name", "unit", "end_date"], filter: org, limit: -1 },
    vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: { ...org, ...NOT_REFERENCE }, limit: -1 },
  };
}

export interface PreparedSay {
  payload: Record<string, unknown>;
  keys: SayKeys;
  /** `keys.questions` indexes are places in the list sent; this maps them back. */
  sentIndex: number[];
}

export function prepareSay(read: Record<string, any[]>, year: number, sentence: unknown, asked: readonly AskedQuestion[]): PreparedSay {
  if (!sayText(sentence)) refusePast(400, "no_sentence", "Type a sentence first.");
  const start = booksStartFrom(read);
  if (!start) refusePast(409, "no_start", "Choose the day your books start first.");
  const made = (read.years ?? []).find((y) => Number(y.year) === year);
  if (made?.state === "closed") refusePast(409, "year_closed", REFUSAL_TEXT.year_closed);

  const rows = new Map(
    (read.rows ?? [])
      .filter((r) => isPastRow({ date: String(r.date), source: r.source }, start) && rowYearOf(r.date, read) === year)
      .map((r) => [String(r.id), r]),
  );
  const questions: SayQuestion[] = [];
  const sentIndex: number[] = [];
  asked.forEach((q, i) => {
    const own = q.rowIds.flatMap((id) => rows.get(id) ?? []);
    if (!own.length) return;
    const amounts = own.map((r) => cents(r.amount));
    const words = own.map((r) => String(r.name || r.merchant || ""));
    const dates = own.map((r) => String(r.date).slice(0, 10)).sort();
    sentIndex.push(i);
    questions.push({
      kind: q.kind,
      who: q.kind === "amount" || q.kind === "assessment" ? "" : payeeOfRow({ name: words[0]! }).label || words[0]!,
      direction: amounts[0]! > 0 ? "in" : "out",
      rows: own.length,
      totalCents: amounts.reduce((s, c) => s + Math.abs(c), 0),
      amountCents: amounts.every((c) => c === amounts[0]) ? amounts[0]! : null,
      from: dates[0]!,
      to: dates.at(-1)!,
      words,
    });
  });
  if (!questions.length) refusePast(400, "no_questions", "There is no open question to answer. Reload the page.");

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
  const { payload, keys } = sayPayload({
    sentence: String(sentence),
    questions,
    homes: (read.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u), owners: ownersOf.get(String(u.id)) ?? [], knownNames: namesOf.get(String(u.id)) ?? [] })),
    vendors: (read.vendors ?? []).map((v) => ({ id: String(v.id), name: partyVendorLabel(v) })),
  });
  return { payload, keys, sentIndex };
}

export async function readSentence(event: H3Event, input: { orgId: string; userId: string; payload: Record<string, unknown> }): Promise<{ input: unknown; credits: number }> {
  const { orgId, userId, payload } = input;
  if ((await getWalletSummary(orgId)).balanceCredits <= 0) {
    throw createError({
      statusCode: 402,
      statusMessage: "The community's AI credits are used up. Add credits, or choose the answer below.",
      data: { reason: "insufficient_credits", error: "insufficient_credits" },
    });
  }
  const completion = await getLlmProvider().completeWithTools({
    model: SAY_MODEL,
    maxTokens: SAY_MAX_TOKENS,
    system: [{ text: SAY_SYSTEM, cache: true }],
    messages: [{ role: "user", content: JSON.stringify(payload) }],
    tools: [SAY_TOOL as any],
    toolChoice: "any",
  });
  const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: SAY_MODEL, feature: "ask" });
  const stopped = completion.stopReason === "max_tokens" || completion.stopReason === "refusal";
  const call = stopped ? undefined : completion.toolCalls.find((c) => c.name === SAY_TOOL_NAME);

  // The operator's history: that a sentence was read, never its words or the rows.
  await recordAiActivity(event, {
    orgId,
    userId,
    surface: "assistant",
    question: "Read a sentence about past bank rows",
    answer: call && (call.input as any)?.answer !== "cannot" ? "An answer to preview" : "Could not tell",
    model: SAY_MODEL,
    usage: completion.usage,
    credits: charge.credits,
    transactionId: charge.transactionId ?? null,
  });
  return { input: call?.input ?? null, credits: charge.credits };
}
