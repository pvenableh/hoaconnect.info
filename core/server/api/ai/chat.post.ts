// POST /api/ai/chat — stream a contextual AI-assistant turn. Auth-gated,
// org-scoped, and metered: real token usage is debited from the org wallet on
// completion, and the call is refused up front when the wallet is empty.
// Conversations + turns persist to ai_conversations / ai_messages so the panel
// can resume. The assistant answers and drafts; actions it proposes are inert
// until a person approves them. Streams Server-Sent Events:
//   { type: "meta", conversationId, route }  — sent first so the client can resume
//   { type: "delta", text }                  — incremental model output
//   { type: "action", action }               — a proposal card
//   { type: "done", credits, balanceCredits, route, source, citations? }
//   { type: "error", message }
//
// Algorithm first (P7, docs/plan-ai-access.md §3.6). Guided search runs before
// the stream, in one request with the access snapshot, the conversation check
// and its history; the router (core/shared/ai/route.ts) picks the route:
//   answer / cached  pushed as one delta and done, credits 0, source "records",
//                    persisted with model "records" / "cache". No model call,
//                    and no wallet needed.
//   compose          the fast tier, no thinking, the found records as the only
//                    question-specific context.
//   reason           the full turn. The tier follows the route (a document match
//                    no longer escalates it); Voyage is called only when the
//                    lexical match is weak.
// `route: "reason"` in the body is "Ask the assistant anyway".

import { cleanCarry } from "#core/shared/ai/thread-spend";
import { createItem, updateItem } from "@directus/sdk";
import { ROUTE_LEXICAL_FLOOR } from "#core/shared/ai/ask";
import { MODEL_TIERS, type ModelTier } from "#core/shared/ai/credits";
import {
  CACHED_MODEL,
  RECORDS_MODEL,
  cacheEntryValid,
  clipHistory,
  overrideFrom,
  recordsAnswer,
  routeQuestion,
  toolsForTurn,
  type RecordsCitation,
  type StoredTurn,
} from "#core/shared/ai/route";
import { AI_PASSAGE_LIMITS } from "#core/shared/search/passages";
import { getLlmProvider } from "#core/server/utils/llm/provider";
import { getActionTools } from "#core/server/utils/llm/tools";
import { proposeAction } from "#core/server/utils/ai-actions";
import { getOrgAutonomyTier } from "#core/server/utils/ai-autonomy";
import { readMannerBlock } from "#core/server/utils/assistant-manner";
import { lessonsBlockFromRows, lessonsReadSpec as LESSONS_READ } from "#core/server/utils/ai-lessons";
import { recordAiActivity, type AiActivityInput } from "#core/server/utils/ai-activity";
import { runGuidedSearch } from "#core/server/utils/guided-search";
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
import type { SystemBlock } from "#core/server/utils/llm/types";

/** Newest-to-oldest turns read back; clipHistory decides what each costs. */
const HISTORY_LIMIT = 30;
/** Wording found records is short work. */
const COMPOSE_MAX_TOKENS = 600;

/** A human label for the system prompt, derived from the caller's actor hats. */
function actorLabelFor(actors: string[]): string {
  if (actors.includes("admin")) return "an administrator";
  if (actors.some((a) => a.startsWith("board"))) return "a board member";
  if (actors.includes("property_manager")) return "a property manager";
  return "a staff member";
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = (session.user as any)?.id ?? null;

  const body = await readBody(event);
  const orgId = String(body?.orgId || "").trim();
  const message = String(body?.message || "").trim();
  const conversationIdIn = body?.conversationId ? String(body.conversationId) : null;
  const context = body?.context && typeof body.context === "object" ? body.context : null;
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!message) throw createError({ statusCode: 400, message: "message is required" });

  // Awareness gate: sources the user switched OFF in the "what the AI can see"
  // chip. Empty (the default) grounds normally; a listed key is never fetched or
  // sent. Keys: "organization" | "documents" | "entity".
  const excludedContext: string[] = Array.isArray(body?.excludedContext)
    ? body.excludedContext.map((k: unknown) => String(k))
    : [];
  const allow = (k: string) => !excludedContext.includes(k);

  // Authorization — must be a comms-capable actor (admin / board / PM) in this org.
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId, { spends: true });

  // ── Guided search, with this turn's own reads in the same request ─────────
  const found = await runGuidedSearch(event, orgId, String(userId ?? ""), message, {
    groups: false,
    limits: AI_PASSAGE_LIMITS,
    extra: {
      org_name: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name"], limit: 1 },
      // The person's stored lessons (core/server/utils/ai-lessons.ts): the turn's
      // one added read, folded into this same request.
      ...(userId ? { lessons: LESSONS_READ(userId, orgId) } : {}),
      // An unknown, foreign or someone else's id finds nothing, and the turn
      // starts a fresh conversation rather than leaking across tenants or
      // between colleagues (a conversation is its author's alone).
      ...(conversationIdIn
        ? {
            conversation: {
              collection: "ai_conversations",
              filter: { id: { _eq: conversationIdIn }, organization: { _eq: orgId }, user: { _eq: userId } },
              fields: ["id"],
              limit: 1,
            },
            history: {
              collection: "ai_messages",
              filter: { conversation: { id: { _eq: conversationIdIn }, user: { _eq: userId } }, organization: { _eq: orgId } },
              fields: ["role", "content", "model"],
              sort: ["-date_created"],
              limit: HISTORY_LIMIT,
            },
          }
        : {}),
    },
  });
  const orgName: string | null = found.extra.org_name?.[0]?.name ?? null;
  let conversationId: string | null = found.extra.conversation?.[0]?.id ?? null;
  const stored: StoredTurn[] = conversationId
    ? (found.extra.history ?? [])
        .slice()
        .reverse()
        .filter((r: any) => r.content)
        .map((r: any) => ({ role: r.role, content: String(r.content), model: r.model ?? null }))
    : [];

  // ── Route ────────────────────────────────────────────────────────────────
  const focused = !!context?.entityType && allow("entity");
  const routeInput = {
    question: message,
    answers: found.answers,
    passages: found.passages,
    override: overrideFrom(body?.route),
    focused,
  };
  let decision = routeQuestion(routeInput);
  // A stored answer stands alone, so only a conversation's first turn, with
  // nothing but passages behind it, reads or writes the cache. Not with a
  // record in focus: its dossier rides the prompt, and the next colleague to
  // ask may not be able to open that record.
  const cacheable = !stored.length && !found.answers.length && found.passages.length > 0 && !context?.entityType;
  const tiers = viewerTiers(found.viewer);
  const hash = answerCacheHash(orgId, "assistant", tiers, message);
  const cachedRow = decision.route === "compose" && cacheable ? await readAnswerCache(orgId, hash) : null;
  if (cachedRow && cacheEntryValid(cachedRow.sources, sourcesOf(found.passages))) {
    decision = routeQuestion({ ...routeInput, cacheHit: true });
  }
  const free = decision.route === "answer" || (decision.route === "cached" && !!cachedRow);

  // Refuse at zero balance (friendly, not a hard error the UI can't read). A
  // records answer costs nothing, so it is served whatever the balance.
  let balanceCredits: number | null = null;
  if (!free) {
    const summary = await getWalletSummary(orgId);
    if (summary.balanceCredits <= 0) {
      setResponseStatus(event, 402);
      return { error: "insufficient_credits", balanceCredits: 0 };
    }
    balanceCredits = summary.balanceCredits;
  }

  // AI must be configured before we open a stream (getLlmProvider throws 503
  // when the key is missing). Not needed for a records answer.
  const llm = free ? null : getLlmProvider();

  // Tier from the route: compose is fast with no thinking; only reason may
  // escalate, when the client asks (heavy / tier) or the question wants a
  // judgment. A document match alone no longer moves a turn to Sonnet.
  const requestedTier = ["fast", "standard", "max"].includes(body?.tier) ? (body.tier as ModelTier) : null;
  const tier: ModelTier =
    decision.route === "compose"
      ? "fast"
      : (requestedTier ?? (body?.heavy === true || decision.why === "judgment" ? "standard" : "fast"));
  const model = free ? (decision.route === "answer" ? RECORDS_MODEL : CACHED_MODEL) : (MODEL_TIERS[tier] ?? MODEL_TIERS.fast);
  const isFast = model === MODEL_TIERS.fast;

  // HITL actions: tools ride only when the message asks for an action, and
  // then for the rest of the conversation (they sit ahead of the cached prefix:
  // flipping them back off would discard it). The client may opt out.
  const earlierAsks = stored.filter((t) => t.role === "user").map((t) => t.content);
  const actionsEnabled = !free && body?.allowActions !== false && toolsForTurn(message, earlierAsks);
  const autonomyTier = actionsEnabled ? await getOrgAutonomyTier(orgId) : 0;
  const actionTools = actionsEnabled ? getActionTools() : [];

  const directus = getTypedDirectus();

  if (!conversationId) {
    const title = message.length > 60 ? `${message.slice(0, 60)}…` : message;
    // Scope the new thread to what the user was looking at, so it can later be
    // resumed per-entity (a member/vendor/project/ticket's own thread) or
    // per-route. Entity-anchored when an entityId is present, else route/scope.
    const convoContext = context
      ? {
          entityType: context.entityType || undefined,
          entityId: context.entityId ? String(context.entityId) : undefined,
          label: context.label || undefined,
          route: context.route || undefined,
          scope: context.scope || undefined,
        }
      : null;
    const created = (await directus.request(
      createItem("ai_conversations", {
        organization: orgId,
        user: userId,
        title,
        model,
        context: convoContext,
      } as any)
    )) as { id: string };
    conversationId = created.id;
  }

  // Persist the user turn up front so it survives a mid-stream failure.
  await directus.request(
    createItem("ai_messages", {
      organization: orgId,
      conversation: conversationId,
      role: "user",
      content: message,
    } as any)
  );

  // Every push runs in the background: h3 holds the first write until send()
  // has handed the stream to the response.
  const sse = createEventStream(event);
  const meta = JSON.stringify({ type: "meta", conversationId, route: decision.route });

  // The operator's history: one row per turn, written once the answer has
  // reached the person, while the stream is still open.
  const record = (turn: Partial<AiActivityInput>) =>
    recordAiActivity(event, {
      orgId,
      userId,
      surface: "assistant",
      question: message,
      route: decision.route,
      why: decision.why,
      conversationId,
      entityType: context?.entityType && allow("entity") ? String(context.entityType) : null,
      model,
      ...turn,
    });

  // ── answer / cached: one delta and done, no model ─────────────────────────
  if (free) {
    const out =
      decision.route === "answer"
        ? recordsAnswer(decision.why, found.answers, found.passages)
        : { text: cachedRow?.answer ?? "", citations: (cachedRow?.citations ?? []) as RecordsCitation[] };
    // In the background like a model turn: h3's stream cannot close before
    // send() hands it to the response.
    (async () => {
      try {
        await sse.push(meta);
        await sse.push(JSON.stringify({ type: "delta", text: out.text }));
        await directus.request(
          createItem("ai_messages", {
            organization: orgId,
            conversation: conversationId,
            role: "assistant",
            content: out.text,
            model,
            input_tokens: 0,
            output_tokens: 0,
          } as any)
        );
        const transactionId = await recordFreeTurn({ orgId, userId, feature: "chat", route: decision.route });
        await sse
          .push(
            JSON.stringify({
              type: "done",
              credits: 0,
              balanceCredits,
              route: decision.route,
              source: "records",
              citations: out.citations,
            })
          )
          .catch(() => {});
        await record({ answer: out.text, citations: out.citations, transactionId });
      } catch (err: any) {
        console.error("AI chat (records) failed:", err?.message || err);
        await sse.push(JSON.stringify({ type: "error", message: "That didn't work. Try again in a moment." }));
      } finally {
        await sse.close();
      }
    })();
    return sse.send();
  }

  // ── compose / reason: the model ──────────────────────────────────────────
  // The person's own manner settings (core/shared/ai/manner.ts): one read of
  // their app_prefs, started now so it overlaps the reads below, awaited when
  // the prompt is assembled. It never rejects (a failed read is the defaults).
  const mannerRead = readMannerBlock(userId);
  // Lexical first: a strong term match is the passage block as it is; only a
  // weak one pays for an embedding search (Voyage), and only on reason.
  const lexicalTop = found.passages.reduce((m, p) => Math.max(m, p.score), 0);
  // Switching "documents" off keeps the community's records out of the prompt too.
  const recordsSection = allow("documents") ? recordsBlock(found.answers, found.passages) : null;
  let ragBlock: string | null = null;
  if (decision.route === "reason" && lexicalTop < ROUTE_LEXICAL_FLOOR && isRagConfigured() && allow("documents")) {
    try {
      // Cap RAG so a slow embed/retrieval can never wedge the turn — degrade to a
      // plain answer after RAG_BUDGET_MS. (Voyage also self-aborts at 6s.)
      const RAG_BUDGET_MS = 4500;
      const rag = await Promise.race([
        // Compose access is admin / board / manager: all of them read both tiers.
        retrieveRagContext(orgId, message, userId, ["owners", "board"]),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), RAG_BUDGET_MS)),
      ]);
      ragBlock = rag?.block ?? null;
    } catch (err: any) {
      console.warn("RAG retrieval failed (continuing without):", err?.message || err);
    }
  }
  const citations: RecordsCitation[] = [...answerCitations(found.answers), ...passageCitations(found.passages)];

  // History: the last turns whole, older ones clipped, records answers one line.
  const history = clipHistory(stored);

  // Compose the user turn, appending a compact page-context hint when present.
  // The entity-specific hint is dropped when the user excluded "entity"; a plain
  // route orientation (no entity) is always harmless to keep.
  let userText = message;
  const keepHint = allow("entity") || !context?.entityType;
  if (context && keepHint && (context.label || context.route || context.summary)) {
    const where = context.label || context.route;
    const ent = context.entityType ? ` (${context.entityType}${context.entityId ? ` ${context.entityId}` : ""})` : "";
    const sum = context.summary ? ` — ${String(context.summary).slice(0, 240)}` : "";
    userText += `\n\n[The user is currently viewing: ${where}${ent}${sum}]`;
  }
  // "Start fresh": the person's own earlier questions, for a new conversation's
  // first turn. Their words, not record context, so it needs no entity switch;
  // bounded and cleaned here, and in the user turn so the cached prefix stays put.
  const carry = stored.length ? null : cleanCarry(body?.carry);
  if (carry) userText += `\n\n[From the person's earlier chat, in their own words: ${carry}]`;

  // System = stable chat prompt + the community's profile, cached (the
  // breakpoint on the profile caches both across the conversation's turns).
  // Everything about THIS question follows the breakpoint, uncached.
  const systemInput: SystemBlock[] = [
    { text: chatSystemPrompt({ orgName, actorLabel: actorLabelFor(actors), canPropose: actionsEnabled }) },
  ];
  if (allow("organization")) {
    const orgContext = await getOrgContextCached(orgId);
    systemInput.push({ text: orgContext, cache: true });
  }
  if (recordsSection) systemInput.push({ text: recordsSection });
  if (ragBlock) systemInput.push({ text: ragBlock });

  // Entity focus dossier — when the user is looking at a specific record (member,
  // vendor, project, ticket/violation, meeting, channel), inject a compact
  // dossier so the assistant answers about THIS thing. Org-scoped inside the
  // builder; trailing + uncached (it changes per entity). Best-effort. Skipped
  // when the user toggled "entity" off.
  if (context?.entityType && context?.entityId && allow("entity")) {
    try {
      const dossier = await getEntityContext({
        orgId,
        entityType: String(context.entityType),
        entityId: String(context.entityId),
      });
      if (dossier) systemInput.push({ text: dossier });
    } catch {
      /* dossier unavailable — continue without it */
    }
  }

  // Lessons are per person, so they sit after the cached breakpoint with the
  // records and manner blocks. This is the staff assistant only; owners' Ask the
  // HOA never reads them.
  const lessonsBlock = lessonsBlockFromRows(found.extra.lessons);
  if (lessonsBlock) systemInput.push({ text: lessonsBlock });

  // Manner goes last, after the cached breakpoint, so the cached prefix is the
  // same bytes whatever the person chose. A default adds no block at all.
  const manner = await mannerRead;
  if (manner) systemInput.push({ text: manner });

  const messages = [...history, { role: "user" as const, content: userText }];
  const maxTokens = decision.route === "compose" ? COMPOSE_MAX_TOKENS : 1500;

  // Stream in the background; return the SSE response immediately.
  (async () => {
    let full = "";
    // Sum token usage across both tool rounds so metering is exact.
    const usageAcc = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const addUsage = (u: any) => {
      usageAcc.input_tokens += u?.input_tokens ?? 0;
      usageAcc.output_tokens += u?.output_tokens ?? 0;
      usageAcc.cache_read_input_tokens += u?.cache_read_input_tokens ?? 0;
      usageAcc.cache_creation_input_tokens += u?.cache_creation_input_tokens ?? 0;
    };

    // Stream one turn, forwarding text deltas to the client; returns finalMessage.
    const streamTurn = async (turnMessages: any[]) => {
      const stream = llm!.stream({
        model,
        maxTokens,
        system: systemInput,
        messages: turnMessages,
        thinking: !isFast,
        effort: isFast ? undefined : "medium",
        tools: actionTools.length ? actionTools : undefined,
      });
      for await (const ev of stream) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
          full += ev.delta.text;
          await sse.push(JSON.stringify({ type: "delta", text: ev.delta.text }));
        }
      }
      return stream.finalMessage();
    };

    try {
      await sse.push(meta);
      // Round 1 — the model may answer, or call tools (stop_reason "tool_use").
      const final1 = await streamTurn(messages);
      addUsage(final1.usage);
      let finalStop = final1.stop_reason;

      // Tool round: turn each tool_use into a PROPOSAL (a pending ai_actions row),
      // emit it to the client, feed the results back, and stream the model's
      // closing prose. Capped at one tool round to keep turns bounded + cheap.
      if (actionsEnabled && final1.stop_reason === "tool_use") {
        const toolUses = (final1.content as any[]).filter((b) => b.type === "tool_use");
        const toolResults: any[] = [];
        for (const tu of toolUses) {
          const res = await proposeAction(tu.name, tu.input as any, {
            orgId,
            userId,
            conversationId,
            entityType: context?.entityType ?? null,
            entityId: context?.entityId ? String(context.entityId) : null,
            autonomyTier,
          });
          // Surface the proposal so the client can render its card + refresh the queue.
          await sse.push(
            JSON.stringify({
              type: "action",
              action: {
                id: res.actionId ?? null,
                actionType: tu.name,
                status: res.status ?? (res.success ? "pending" : "error"),
                error: res.error ?? null,
              },
            })
          );
          toolResults.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: res.success
              ? JSON.stringify({ success: true, summary: res.summary })
              : JSON.stringify({ success: false, error: res.error }),
            is_error: !res.success,
          });
        }

        const round2Messages = [
          ...messages,
          { role: "assistant", content: final1.content },
          { role: "user", content: toolResults },
        ];
        const final2 = await streamTurn(round2Messages);
        addUsage(final2.usage);
        finalStop = final2.stop_reason;
      }

      // Persist the assistant turn with the summed, metered token channels.
      await directus.request(
        createItem("ai_messages", {
          organization: orgId,
          conversation: conversationId,
          role: "assistant",
          content: full,
          model,
          input_tokens: usageAcc.input_tokens,
          output_tokens: usageAcc.output_tokens,
          cache_read_tokens: usageAcc.cache_read_input_tokens,
          cache_write_tokens: usageAcc.cache_creation_input_tokens,
        } as any)
      );
      await directus.request(
        updateItem("ai_conversations", conversationId!, { model } as any)
      );

      const charge = await chargeForCompletion({
        orgId,
        userId,
        usage: usageAcc,
        model,
        feature: "chat",
        route: decision.route,
      });
      if (decision.route === "compose" && cacheable && full.trim()) {
        await storeAnswerCache({
          orgId,
          surface: "assistant",
          tiers,
          hash,
          existingId: cachedRow?.id,
          sources: sourcesOf(found.passages),
          answer: full.trim(),
          citations,
        });
      }
      await sse
        .push(
          JSON.stringify({
            type: "done",
            credits: charge.credits,
            balanceCredits: charge.balanceCredits,
            stop: finalStop,
            route: decision.route,
            source: "model",
            ...(decision.route === "compose" ? { citations } : {}),
          })
        )
        .catch(() => {});
      await record({
        answer: full,
        citations: decision.route === "compose" ? citations : null,
        usage: usageAcc,
        credits: charge.credits,
        transactionId: charge.transactionId,
      });
    } catch (err: any) {
      console.error("AI chat failed:", err?.message || err);
      await sse.push(JSON.stringify({ type: "error", message: err?.message || "Chat failed" }));
    } finally {
      await sse.close();
    }
  })();

  return sse.send();
});
