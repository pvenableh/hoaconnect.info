/**
 * POST /api/ai/ask — "Ask the HOA".
 *
 * The owner-facing half of Pillar C. An owner asks their community a question
 * and gets an answer built from the community's own records, with citations they
 * can go and check — or gets told, honestly, that the records do not answer it.
 *
 * ── Why this is not a flag on /api/ai/chat ──────────────────────────────────
 *
 * The staff assistant is gated by `requireOrgComposeAccess`: admins, board
 * members, property managers. That is the right gate for something that can
 * propose actions, and it is exactly why owners cannot use it — VISION's honest
 * summary of the gap is one clause, *"owners can't query it"*.
 *
 * Different audience, different gate, different prompt, and read-only forever.
 * Sharing a handler would put one `if` between an owner and the action tools.
 * Here there are no tools at all: read-only is enforced by there being nothing
 * to call, not by a system prompt asking nicely.
 *
 * ── Who sees what ───────────────────────────────────────────────────────────
 *
 * Every hat is resolved here and judged by `#core/shared/ledger/visibility` —
 * the same module `/api/org/ledger` uses. The retriever applies
 * `visibilityFilter(viewer)` to the vector scan AND to the authoritative
 * re-read. An owner asking about dues cannot reach the board-only
 * `payment_recorded` entries, because they are filtered out of the query before
 * anything is scored.
 *
 * ── Cite or refuse ──────────────────────────────────────────────────────────
 *
 * With nothing retrieved from either source, this route does not call the model
 * at all. The community is not charged, and the model is never in a position to
 * answer a CC&R question from its training data — which is where the legal
 * weight is. `decideAnswerability` owns that call.
 *
 * ── Algorithm first (P7, docs/plan-ai-access.md §3.6) ────────────────────────
 *
 * Guided search runs before anything else, in one request with the access
 * snapshot, and the router (core/shared/ai/route.ts) picks the route:
 *   answer   a stored fact or one standout passage, returned as it is: no call
 *   cached   the same question from the same visibility, every source unchanged
 *   compose  the found records worded by the fast tier, nothing else in context
 *   reason   today's turn; Voyage is called only when the lexical match is weak
 * `route: "reason"` in the body is "Ask the assistant anyway". A records answer
 * costs nothing, so it is served even when the wallet is empty.
 *
 * ── The asker's own balance (spec-payments-owner §5A.5) ─────────────────────
 *
 * "How much do I owe?" from a member with charges is answered from the same
 * reader as their payments page, with no model call and no charge, so it
 * answers at zero credits. Their own household only.
 */

import { MODEL_TIERS } from "#core/shared/ai/credits";
import {
  ASK_TOP_K,
  ROUTE_LEXICAL_FLOOR,
  asksMoreThanBalance,
  buildAskSystemPrompt,
  buildLedgerBlock,
  decideAnswerability,
  isOwnBalanceQuestion,
  ledgerCitation,
} from "#core/shared/ai/ask";
import { balanceAnswer, type OwnerBalance } from "#core/shared/money/owner-balance";
import { balanceOfAccount, readAccount } from "#core/server/utils/my-account";
import {
  CACHED_MODEL,
  RECORDS_MODEL,
  cacheEntryValid,
  overrideFrom,
  recordsAnswer,
  routeQuestion,
  type RecordsCitation,
} from "#core/shared/ai/route";
import type { LedgerViewer } from "#core/shared/ledger/visibility";
import { canViewLedger, visibleTiersFor } from "#core/shared/ledger/visibility";
import { descriptorFor } from "#core/shared/ledger/events";
import { AI_PASSAGE_LIMITS } from "#core/shared/search/passages";
import { recordAiActivity, type AiActivityInput } from "#core/server/utils/ai-activity";
import { runGuidedSearch } from "#core/server/utils/guided-search";
import { featureOrgFor } from "#core/server/utils/features";
import { anyFinanceIsOn } from "#core/shared/features/feature-state";
import {
  answerCacheHash,
  answerCitations,
  passageCitations,
  readAnswerCache,
  recordsBlock,
  sourcesOf,
  storeAnswerCache,
  viewerTiers,
} from "#core/server/utils/ai-routing";

/** Long enough for a cited paragraph, short enough that a bad prompt is cheap. */
const MAX_TOKENS = 700;
/** Owners get the good model: a wrong answer about the rules is the expensive outcome. */
const ASK_MODEL = MODEL_TIERS.standard;
/** Wording found records needs no reasoning (§3.6: fast tier, no thinking, tight). */
const COMPOSE_MODEL = MODEL_TIERS.fast;
const COMPOSE_MAX_TOKENS = 400;

const MEMBERS_ONLY = "This community's records are for its members.";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = (session.user as any)?.id ?? null;

  const body = await readBody(event);
  const question = String(body?.question || "").trim();
  if (!question) throw createError({ statusCode: 400, message: "question is required" });
  if (question.length > 500) {
    throw createError({ statusCode: 400, message: "That question is too long — try asking it in a sentence or two." });
  }

  // Slug or id, resolved from the URL the asker is on — the selected org resets
  // to the user's first membership on a hard navigation.
  const orgId = await resolveOrgId({ orgId: body?.orgId, slug: body?.slug });
  if (!orgId) throw createError({ statusCode: 400, message: "orgId or slug is required" });

  // Guided search first: one request, with the access snapshot and the org's
  // name riding along, so the hat checks below are answered from it.
  let found;
  try {
    found = await runGuidedSearch(event, orgId, String(userId ?? ""), question, {
      groups: false,
      limits: AI_PASSAGE_LIMITS,
      extra: { org_name: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 } },
    });
  } catch (e: any) {
    if (e?.statusCode === 403) throw createError({ statusCode: 403, statusMessage: MEMBERS_ONLY });
    throw e;
  }

  // Every hat this person wears in THIS community. Resolved here, judged there.
  const [admin, membership, boardTitle, grants] = await Promise.all([
    checkAdminAccess(event, orgId),
    checkMembership(event, orgId),
    getBoardPosition(event, orgId),
    getManagerGrants(event, orgId),
  ]);

  const viewer: LedgerViewer = {
    isAdmin: admin.isAdmin === true,
    isMember: membership.isMember === true,
    isBoard: boardTitle !== null,
    isManager: grants !== null,
    readsPastBooks: found.viewer.ledger.readsPastBooks,
  };

  // A stranger who guesses a slug gets a closed door, not an empty answer.
  if (!canViewLedger(viewer)) {
    throw createError({ statusCode: 403, statusMessage: MEMBERS_ONLY });
  }

  await requireAiAccess(event, "ask", orgId, { spends: true });

  const organizationName = found.extra.org_name?.[0]?.name ?? "your association";

  // The asker's own balance first: theirs alone, so never routed to the records or the shared answer cache.
  const own = isOwnBalanceQuestion(question) && membership.memberId ? await ownBalance(String(membership.memberId)) : null;
  if (own) {
    await recordAiActivity(event, {
      orgId,
      userId,
      surface: "ask",
      question,
      answer: own.answer,
      citations: own.citations,
      route: "answer",
      why: "fact",
      model: RECORDS_MODEL,
    });
    return own;
  }

  // ── Route ────────────────────────────────────────────────────────────────
  const routeInput = { question, answers: found.answers, passages: found.passages, override: overrideFrom(body?.route) };
  let decision = routeQuestion(routeInput);
  // Only a passages-only answer is ever stored, so only such a turn looks.
  const cacheable = !found.answers.length && found.passages.length > 0;
  const tiers = viewerTiers(found.viewer);
  const hash = answerCacheHash(orgId, "ask", tiers, question);
  const stored = decision.route === "compose" && cacheable ? await readAnswerCache(orgId, hash) : null;
  if (stored && cacheEntryValid(stored.sources, sourcesOf(found.passages))) {
    decision = routeQuestion({ ...routeInput, cacheHit: true });
  }

  // The operator's history: one row per turn, after it is charged.
  const record = (turn: Partial<AiActivityInput>) =>
    recordAiActivity(event, { orgId, userId, surface: "ask", question, route: decision.route, why: decision.why, ...turn });

  if (decision.route === "answer") {
    const out = recordsAnswer(decision.why, found.answers, found.passages);
    const transactionId = await recordFreeTurn({ orgId, userId, feature: "ask", route: "answer" });
    await record({ answer: out.text, citations: out.citations, transactionId, model: RECORDS_MODEL });
    return { answer: out.text, grounded: true, citations: out.citations, credits: 0, source: "records", route: "answer" };
  }
  if (decision.route === "cached" && stored) {
    const transactionId = await recordFreeTurn({ orgId, userId, feature: "ask", route: "cached" });
    await record({ answer: stored.answer, citations: stored.citations, transactionId, model: CACHED_MODEL });
    return {
      answer: stored.answer ?? "",
      grounded: true,
      citations: stored.citations ?? [],
      credits: 0,
      source: "cache",
      route: "cached",
    };
  }

  // Refuse at zero balance the way chat does — friendly, and readable by the UI.
  const wallet = await getWalletSummary(orgId);
  if (wallet.balanceCredits <= 0) {
    setResponseStatus(event, 402);
    return { error: "insufficient_credits", balanceCredits: 0 };
  }
  const llm = getLlmProvider();

  // ── Compose: the found records, worded ───────────────────────────────────
  if (decision.route === "compose") {
    const citations = [...answerCitations(found.answers), ...passageCitations(found.passages)];
    const system = buildAskSystemPrompt({
      organizationName,
      blocks: [recordsBlock(found.answers, found.passages)!],
    });
    const completion = await completeOrExplain(llm, {
      model: COMPOSE_MODEL,
      maxTokens: COMPOSE_MAX_TOKENS,
      system: [{ text: system }],
      messages: [{ role: "user", content: question }],
      tools: [],
    });
    const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: COMPOSE_MODEL, feature: "ask", route: "compose" });
    const answer = completion.text.trim();
    if (cacheable) {
      await storeAnswerCache({ orgId, surface: "ask", tiers, hash, existingId: stored?.id, sources: sourcesOf(found.passages), answer, citations });
    }
    await record({ answer, citations, model: COMPOSE_MODEL, usage: completion.usage, credits: charge.credits, transactionId: charge.transactionId });
    return { answer, grounded: true, citations, credits: charge.credits, balanceCredits: charge.balanceCredits, source: "model", route: "compose" };
  }

  // ── Reason: today's turn, lexical first ──────────────────────────────────
  // A strong term match is used as it is; only a weak one pays for Voyage.
  const lexicalTop = found.passages.reduce((m, p) => Math.max(m, p.score), 0);
  let blocks: string[];
  let citations: RecordsCitation[];
  let retrieval: Record<string, unknown>;
  if (lexicalTop >= ROUTE_LEXICAL_FLOOR) {
    blocks = [recordsBlock(found.answers, found.passages)!];
    citations = [...answerCitations(found.answers), ...passageCitations(found.passages)];
    retrieval = { mode: "lexical", lexicalTop };
  } else {
    // Both sources, in parallel. Either may come back empty; neither may throw.
    const [docs, ledger] = await Promise.all([
      isRagConfigured()
        ? retrieveRagContext(orgId, question, userId, visibleTiersFor(viewer)).catch((err: any) => {
            console.warn("[ask] doc retrieval failed:", err?.message || err);
            return { block: null as string | null, topScore: 0 };
          })
        : Promise.resolve({ block: null as string | null, topScore: 0 }),
      // As /api/org/ledger: with every money surface off, residents get no ledger.
      viewer.isAdmin || viewer.isBoard || anyFinanceIsOn(await featureOrgFor(event, orgId))
        ? retrieveLedgerContext({ orgId, question, viewer, userId })
        : Promise.resolve({ entries: [], relevant: 0, mode: "none" as const, topScore: 0 }),
    ]);
    const ledgerBlock = buildLedgerBlock(ledger.entries);
    retrieval = { ledgerMode: ledger.mode, ledgerTop: ledger.topScore, ledgerRelevant: ledger.relevant, docTop: docs.topScore, lexicalTop, topK: ASK_TOP_K };

    // `ledger.relevant`, NOT `ledger.entries.length`. The selection deliberately
    // carries the most recent entries whatever they score, so measuring
    // answerability by what it returned would make every community with any
    // history permanently "answerable" — and the promise that an unanswerable
    // question costs nothing would silently stop holding.
    const answerability = decideAnswerability({ hasDocuments: !!docs.block, ledgerCount: ledger.relevant });
    if (!answerability.answerable) {
      // No model call, no charge. A question the records cannot answer costs the
      // community nothing and gets an honest reply.
      await record({ answer: answerability.refusal, why: "refused" });
      return {
        answer: answerability.refusal,
        grounded: false,
        citations: [],
        credits: 0,
        balanceCredits: wallet.balanceCredits,
        source: "records",
        route: "reason",
        retrieval,
      };
    }
    blocks = [docs.block, ledgerBlock].filter(Boolean) as string[];
    // The citation list the UI links from — structured, so nothing has to regex
    // the model's prose to find out what it leaned on.
    citations = ledger.entries.map((e) => ({
      kind: "ledger" as const,
      id: e.id,
      label: ledgerCitation(e),
      title: descriptorFor(e.event_type).label,
      to: `/ledger#entry-${e.id}`,
      date: e.occurred_at,
    }));
  }

  // No tools. Read-only is a property of the call, not of the prompt.
  const completion = await completeOrExplain(llm, {
    model: ASK_MODEL,
    maxTokens: MAX_TOKENS,
    system: [{ text: buildAskSystemPrompt({ organizationName, blocks }) }],
    messages: [{ role: "user", content: question }],
    tools: [],
  });
  const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: ASK_MODEL, feature: "ask", route: "reason" });

  await record({
    answer: completion.text,
    citations,
    model: ASK_MODEL,
    usage: completion.usage,
    credits: charge.credits,
    transactionId: charge.transactionId,
  });

  return {
    answer: completion.text.trim(),
    grounded: true,
    citations,
    credits: charge.credits,
    balanceCredits: charge.balanceCredits,
    source: "model",
    route: "reason",
    retrieval,
  };

  /** Null when there is nothing of theirs to say: payments off, or never charged while they are staff or a tenant. */
  async function ownBalance(memberId: string) {
    try {
      await requireModule(event, orgId!, "payments");
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 403) return null;
      throw e;
    }
    const citations = [{ kind: "account" as const, label: "My account", href: `/${String(body?.slug ?? "")}/payments/account` }];
    let balance: OwnerBalance;
    let testMode: boolean;
    try {
      const data = await readAccount(orgId!, memberId, null);
      balance = balanceOfAccount(data, todayDay());
      testMode = data.org.testMode;
      // Never charged: an owner is told so; anyone else asks the records as before.
      if (!balance.everCharged && !data.isOwner && balance.asOf.source !== "quickbooks_loading") return null;
    } catch (e: any) {
      console.error("[ask] balance read failed:", e?.message || e);
      return { answer: "Your balance could not be loaded right now. Open My account.", grounded: false, citations, credits: 0 };
    }
    const more = asksMoreThanBalance(question) ? " Ask your other question on its own." : "";
    const answer = `${balanceAnswer(balance, organizationName)}${more}${testMode ? " (test mode)" : ""}`;
    return { answer, grounded: true, citations, balance, credits: 0 };
  }
});

/**
 * The model call, with an upstream failure turned into a sentence. The SDK
 * throws with the provider's own message and a stack, and h3 will happily
 * serialize both to a member who asked their HOA a question — including, in
 * the case that surfaced this, the state of the operator's Anthropic billing.
 * Nothing is charged: the callers charge after this returns.
 */
async function completeOrExplain(
  llm: ReturnType<typeof getLlmProvider>,
  params: Parameters<ReturnType<typeof getLlmProvider>["completeWithTools"]>[0],
) {
  try {
    return await llm.completeWithTools(params);
  } catch (err: any) {
    console.error("[ask] model call failed:", err?.message || err);
    throw createError({
      statusCode: 502,
      statusMessage: "The assistant is unavailable right now. Your community's records are unchanged — try again shortly.",
    });
  }
}
