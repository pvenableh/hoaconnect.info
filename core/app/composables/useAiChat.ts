import { DURATION, prefersReducedMotion } from "#core/shared/motion";
// useAiChat — client state for the contextual AI assistant: the active
// conversation, its turns, the streaming consumer for POST /api/ai/chat, and
// the resume list. All money/metering lives server-side; this reads the stream
// and the persisted history. Mirrors useAiCredits.streamDraft for the SSE loop.

import type { ModelTier } from "#core/shared/ai/credits";
import { isRecordsModel, type AiRoute, type RecordsCitation } from "#core/shared/ai/route";

/** A memory the assistant saved or forgot this reply (the `memory` event of /api/ai/chat). */
export interface MemoryReceiptData {
  op: "remembered" | "forgotten";
  id: string;
  scope: "board" | "me";
  text: string;
  kind: string;
  aboutLabel: string | null;
  replacedId?: string | null;
  existing?: boolean;
}

export interface ChatMessage {
  id?: string;
  role: "user" | "assistant";
  content: string;
  /** True while the assistant turn is still streaming. */
  pending?: boolean;
  /** "records": answered from the community's records with no model call (P7). */
  source?: "records" | "model";
  route?: AiRoute;
  citations?: RecordsCitation[];
  /** Answered from the records because no model could be called (402): no "Ask anyway". */
  offline?: boolean;
  /** What the assistant remembered or forgot in this reply, each with its own Undo. */
  memories?: MemoryReceiptData[];
  /** A person's message the reply has started answering: the panel's 👍 tapback. */
  received?: boolean;
}

export interface ConversationSummary {
  id: string;
  title?: string | null;
  model?: string | null;
  date_updated?: string | null;
}

export function useAiChat(orgId: Ref<string | null | undefined>) {
  const { currentContext } = useAiContext();
  const { excludedKeys } = useAiAwareness();

  const conversationId = ref<string | null>(null);
  const messages = ref<ChatMessage[]>([]);
  const conversations = ref<ConversationSummary[]>([]);
  const isStreaming = ref(false);
  /** User-selectable model tier (default fast/Haiku). */
  const tier = ref<ModelTier>("fast");

  /** The entity the active thread is anchored to, e.g. "vendor:abc" — null when
   *  the conversation is general (page/route-scoped, not item-scoped). */
  const focusedEntityKey = ref<string | null>(null);

  function reset() {
    conversationId.value = null;
    messages.value = [];
  }

  // The panel outlives the page: one community's conversation is not carried into
  // the next, and a reply still streaming writes to the thread that was left.
  watch(
    () => orgId.value,
    (now, before) => {
      if (!before || now === before) return;
      reset();
      conversations.value = [];
      focusedEntityKey.value = null;
    },
  );

  /**
   * Resume the thread for whatever the user is currently looking at. When the
   * page has set an entity focus (member/vendor/project/ticket…), load that
   * item's most recent thread — or start a fresh one scoped to it (the next
   * send persists the scope). Returns true when an entity focus was handled.
   */
  async function hydrateForContext(): Promise<boolean> {
    const ctx = currentContext.value;
    const entityType = ctx.entityType;
    const entityId = ctx.entityId;
    const key = entityType && entityId ? `${entityType}:${entityId}` : null;
    focusedEntityKey.value = key;
    const org = orgId.value;
    if (!key || !org) return false;
    try {
      const res = await $fetch<{ conversations: ConversationSummary[] }>(
        "/api/ai/conversations/by-entity",
        { query: { orgId: org, entityType, entityId } }
      );
      if (orgId.value !== org) return true;
      const latest = res.conversations?.[0];
      if (latest) {
        await loadConversation(latest.id);
      } else {
        reset();
      }
    } catch {
      if (orgId.value === org) reset();
    }
    return true;
  }

  async function fetchConversations() {
    const org = orgId.value;
    if (!org) return;
    try {
      const res = await $fetch<{ conversations: ConversationSummary[] }>("/api/ai/conversations", {
        query: { orgId: org },
      });
      if (orgId.value === org) conversations.value = res.conversations || [];
    } catch {
      if (orgId.value === org) conversations.value = [];
    }
  }

  async function loadConversation(id: string) {
    const org = orgId.value;
    if (!org) return;
    try {
      const res = await $fetch<{
        conversation: ConversationSummary;
        messages: { id: string; role: "user" | "assistant"; content?: string | null; model?: string | null }[];
      }>("/api/ai/messages", { query: { orgId: org, conversationId: id } });
      if (orgId.value !== org) return;
      conversationId.value = res.conversation.id;
      const rows = res.messages || [];
      messages.value = rows.map((m, i) => ({
        id: m.id,
        role: m.role,
        content: String(m.content ?? ""),
        ...(m.role === "assistant" && isRecordsModel(m.model) ? { source: "records" as const } : {}),
        // The 👍 stays on a message once a reply has answered it, reopened or not.
        ...(m.role === "user" && rows[i + 1]?.role === "assistant" ? { received: true } : {}),
      }));
    } catch {
      // Unknown/foreign conversation — start fresh rather than error.
      if (orgId.value === org) reset();
    }
  }

  /**
   * Send a turn and stream the reply. Resolves with credits charged + new
   * balance, or throws with `.status` (402 = out of credits, 503 = AI not
   * configured) so the panel can react (e.g. open the buy-credits dialog).
   * `route: "reason"` is "Ask the assistant anyway" on a records answer: the
   * same question again, to the model, without a second question bubble.
   */
  async function send(
    text: string,
    opts: { route?: "reason"; carry?: string | null } = {},
  ): Promise<{ credits: number; balanceCredits: number | null; actions: any[] }> {
    const org = orgId.value;
    if (!org) throw new Error("No organization selected");
    const trimmed = text.trim();
    if (!trimmed) return { credits: 0, balanceCredits: 0, actions: [] };

    if (!opts.route) messages.value.push({ role: "user", content: trimmed });
    // The message this reply answers ("Ask anyway" re-asks an earlier one).
    const asked = [...messages.value].reverse().find((m) => m.role === "user");
    const assistant = reactive<ChatMessage>({ role: "assistant", content: "", pending: true });
    messages.value.push(assistant);
    isStreaming.value = true;

    // The nod, then the answer: on the reply's first chunk the person's message
    // gets its 👍, and the words wait one beat (DURATION.beat; DURATION.fade
    // under reduced motion) before they show. Chunks that arrive meanwhile are
    // held, not dropped, and join when the beat ends; then streaming is as it
    // was. A reply that fails before its first chunk never gets the 👍.
    let held = "";
    let beat: Promise<void> | null = null;
    let beatOver = false;
    const flush = () => {
      beatOver = true;
      if (held) assistant.content += held;
      held = "";
    };
    const take = (text: string) => {
      if (beatOver) {
        assistant.content += text;
        return;
      }
      held += text;
      if (beat) return;
      if (asked) asked.received = true;
      const ms = prefersReducedMotion() ? DURATION.fade : DURATION.beat;
      beat = new Promise((resolve) => setTimeout(resolve, ms)).then(flush);
    };

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orgId: org,
          conversationId: conversationId.value,
          message: trimmed,
          tier: tier.value,
          context: currentContext.value,
          // "Start fresh": the person's own earlier questions, for a new conversation's first turn.
          ...(opts.carry && !conversationId.value ? { carry: opts.carry } : {}),
          // Sources the user toggled OFF in the awareness chip (default none).
          excludedContext: excludedKeys.value,
          ...(opts.route ? { route: opts.route } : {}),
        }),
      });

      if (!res.ok || !res.body) {
        let data: any = null;
        try {
          data = await res.json();
        } catch {
          /* ignore */
        }
        throw Object.assign(new Error(data?.error || data?.message || "Chat failed"), {
          status: res.status,
          data,
        });
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const proposedActions: any[] = [];
      let result: { credits: number; balanceCredits: number | null; actions: any[] } = { credits: 0, balanceCredits: 0, actions: proposedActions };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          const payload = dataLine.slice(5).trim();
          if (!payload) continue;
          let msg: any;
          try {
            msg = JSON.parse(payload);
          } catch {
            continue;
          }
          if (msg.type === "meta") {
            if (orgId.value === org) conversationId.value = msg.conversationId;
          } else if (msg.type === "delta") {
            take(String(msg.text ?? ""));
          } else if (msg.type === "action") {
            // The assistant proposed a HITL action mid-turn (a pending row).
            if (msg.action) proposedActions.push(msg.action);
          } else if (msg.type === "memory") {
            if (msg.memory?.id) assistant.memories = [...(assistant.memories ?? []), msg.memory];
          } else if (msg.type === "done") {
            result = { credits: msg.credits, balanceCredits: msg.balanceCredits ?? null, actions: proposedActions };
            if (msg.source === "records") assistant.source = "records";
            if (msg.route) assistant.route = msg.route;
            if (Array.isArray(msg.citations)) assistant.citations = msg.citations;
          } else if (msg.type === "error") {
            throw new Error(msg.message || "Chat failed");
          }
        }
      }

      await beat;
      flush();
      assistant.pending = false;
      // Surface the (possibly new) conversation in the resume list.
      fetchConversations();
      return result;
    } catch (err) {
      // What the beat was holding is part of the reply.
      flush();
      // Drop the empty assistant placeholder on failure; keep the user turn.
      if (assistant.content === "") {
        const i = messages.value.indexOf(assistant);
        if (i !== -1) messages.value.splice(i, 1);
      } else {
        assistant.pending = false;
      }
      throw err;
    } finally {
      isStreaming.value = false;
    }
  }

  return {
    conversationId,
    messages,
    conversations,
    isStreaming,
    tier,
    focusedEntityKey,
    reset,
    hydrateForContext,
    fetchConversations,
    loadConversation,
    send,
  };
}
