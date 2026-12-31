/**
 * The server half of "algorithm first" (docs/plan-ai-access.md §3.6, P7): the
 * answer cache and the context block a model is given on the compose route.
 * The routing itself is pure (core/shared/ai/route.ts).
 *
 * `ai_answer_cache` is read and written with the app's token only; no community
 * role holds a permission on it.
 */
import { createHash } from "node:crypto";
import { createItem, readItems, updateItem } from "@directus/sdk";
import { visibleTiersFor } from "#core/shared/ledger/visibility";
import { normalizeQuestion, tiersKey, type CachedSource, type RecordsCitation } from "#core/shared/ai/route";
import type { Answer } from "#core/shared/search/intents";
import type { ScoredPassage } from "#core/shared/search/passages";
import { readsGoverning, type SearchViewer } from "#core/shared/search/viewer";

export type AiSurfaceKey = "ask" | "assistant";

/** The visibility a cached answer is shared within. */
export function viewerTiers(viewer: SearchViewer): string {
  const ledgerTiers = visibleTiersFor(viewer.ledger);
  return tiersKey({
    ledgerTiers,
    // Their own copies: an answer worded from a helper's note must not reach a manager who cannot open Past Years.
    pastWithheld: ledgerTiers.includes("board") && viewer.ledger.readsPastBooks !== true,
    governing: readsGoverning(viewer),
    staff: viewer.admin || viewer.ledger.isBoard || viewer.ledger.isManager,
  });
}

export function answerCacheHash(orgId: string, surface: AiSurfaceKey, tiers: string, question: string): string {
  return createHash("sha256").update(`${orgId}|${surface}|${tiers}|${normalizeQuestion(question)}`).digest("hex");
}

/** Every cited passage as the cache records it. */
export const sourcesOf = (passages: readonly ScoredPassage[]): CachedSource[] =>
  passages.map((p) => ({ collection: p.collection, id: p.id, updated: p.updated }));

export interface CachedAnswer {
  id: string;
  sources: unknown;
  answer: string | null;
  citations: RecordsCitation[] | null;
}

/** One read, by the unique hash. Null on a miss or any failure: a cache never fails a turn. */
export async function readAnswerCache(orgId: string, hash: string): Promise<CachedAnswer | null> {
  try {
    const rows = (await getTypedDirectus().request(
      readItems("ai_answer_cache", {
        filter: { question_hash: { _eq: hash }, organization: { _eq: orgId } },
        fields: ["id", "sources", "answer", "citations"],
        limit: 1,
      } as any),
    )) as unknown as CachedAnswer[];
    return rows?.[0] ?? null;
  } catch (e: any) {
    console.warn("[ai-cache] read failed:", e?.message || e);
    return null;
  }
}

/**
 * Store (or replace) an answer. Only a passages-only answer is stored: a fact
 * card is personal and live, and a full turn's context is wider than its
 * citations. Best-effort.
 */
export async function storeAnswerCache(input: {
  orgId: string;
  surface: AiSurfaceKey;
  tiers: string;
  hash: string;
  existingId?: string | null;
  sources: CachedSource[];
  answer: string;
  citations: RecordsCitation[];
}): Promise<void> {
  if (!input.sources.length || !input.answer.trim()) return;
  const body = { sources: input.sources, answer: input.answer, citations: input.citations };
  const directus = getTypedDirectus();
  try {
    if (input.existingId) {
      await directus.request(updateItem("ai_answer_cache", input.existingId, body as any));
      return;
    }
    await directus.request(
      createItem("ai_answer_cache", {
        organization: input.orgId,
        surface: input.surface,
        tiers: input.tiers,
        question_hash: input.hash,
        ...body,
      } as any),
    );
  } catch (e: any) {
    // A racing turn stored it first (question_hash is unique): theirs stands.
    console.warn("[ai-cache] store failed:", e?.errors?.[0]?.message || e?.message || e);
  }
}

/** The found facts as a model's only context on the compose route, numbered for citation. */
export function recordsBlock(answers: readonly Answer[], passages: readonly ScoredPassage[]): string | null {
  const lines: string[] = [];
  for (const a of answers) lines.push(`- ${a.title}: ${a.text} [${a.title}]`);
  for (const p of passages) lines.push(`- ${p.title}: ${p.text} [${p.citation}]`);
  if (!lines.length) return null;
  return [
    "Found in the community's records for this question (each with its citation in brackets):",
    ...lines,
    "If these do not answer the question, say so plainly rather than guessing.",
  ].join("\n");
}

/** Passages as the citations a client renders. */
export const passageCitations = (passages: readonly ScoredPassage[]): RecordsCitation[] =>
  passages.map((p) => ({ kind: p.kind, id: p.id, label: p.citation, title: p.title, to: p.to, date: p.date }));

export const answerCitations = (answers: readonly Answer[]): RecordsCitation[] =>
  answers.map((a) => ({ kind: "fact", id: a.intent, label: a.title, title: a.title, to: a.to, date: a.date ?? null }));
