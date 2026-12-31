/**
 * Algorithm first (docs/plan-ai-access.md §2.13, §3.6). Every question passes
 * through guided search before any model call; the router reads what it found
 * and picks the cheapest route that is still honest:
 *
 *   answer   a quick answer matched with a stored fact, or one cited passage
 *            stands far above the rest and the question is a lookup. No call.
 *   cached   the same question, from the same visibility, was answered before
 *            and nothing it cited has changed. No call.
 *   compose  facts or passages were found and the question wants them worded
 *            (explain, summarize, why, compare). Fast tier, found facts only.
 *   reason   anything else, any request to do something, or the person tapped
 *            "Ask the assistant anyway". Today's full turn.
 *
 * The router only makes a turn cheaper, never wider: its inputs are guided
 * search's, already narrowed by each owning module's visibility rule.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { ROUTE_ANSWER_MARGIN, ROUTE_ANSWER_SCORE, ROUTE_COMPOSE_SCORE } from "./ask";

export const AI_ROUTES = ["answer", "cached", "compose", "reason"] as const;
export type AiRoute = (typeof AI_ROUTES)[number];

/** The routes that cost nothing: no model call was made. */
export const FREE_ROUTES: readonly AiRoute[] = ["answer", "cached"];

export type RouteWhy =
  | "anyway"
  | "action"
  | "this_record"
  | "judgment"
  | "remember"
  | "fact"
  | "passage"
  | "cache"
  | "wording"
  | "found"
  | "nothing_found";

export interface RouteDecision {
  route: AiRoute;
  why: RouteWhy;
}

export interface RouteInput {
  question: string;
  /** Quick answers guided search resolved (each a complete stored fact). */
  answers: readonly unknown[];
  /** Passage scores, any order. */
  passages: readonly { score: number }[];
  /** A stored answer for this question is still valid (cacheEntryValid). */
  cacheHit?: boolean;
  /** "reason": the person asked for the assistant anyway. */
  override?: AiRoute | null;
  /** The person is looking at a record (a project, a request, a member…). */
  focused?: boolean;
  /** Memory is on for this turn: a "remember…" or "forget…" always goes to the model. */
  memory?: boolean;
}

// ── Reading the question ─────────────────────────────────────────────────────

/**
 * Verbs that ask the assistant to do something. Matched only at the start of
 * the request (after "please", "can you" and the like), so "how do I file a
 * request?" is a question and "file a request for the hallway light" is not.
 */
export const ACTION_VERBS = [
  "add", "approve", "assign", "book", "cancel", "change", "close", "compose", "create", "decline", "delete",
  "draft", "edit", "email", "file", "invite", "log", "make", "mark", "message", "move", "notify", "open", "plan",
  "post", "prepare", "publish", "reassign", "record", "reject", "remind", "remove", "reopen", "reply", "reschedule",
  "resolve", "respond", "schedule", "send", "set", "start", "submit", "text", "update", "write",
] as const;

const VERB_RE = new RegExp(`^(?:${ACTION_VERBS.join("|")})\\b`, "i");
/** Openers before an imperative: "please", "can you", "I need you to", "go ahead and"… */
const OPENER_RE =
  /^(?:(?:please|pls|ok(?:ay)?|now|then|also|and|hey|hi)[,\s]+)*(?:(?:can|could|would|will) you(?: please)?\s+|(?:i(?:'d| would) like you to|i need you to|i want you to|help me|go ahead and|let'?s)\s+)?(?:please\s+)?/i;

const clean = (text: string) => String(text ?? "").trim().replace(/\s+/g, " ");

/** The request asks for an action: an action verb leads it. */
export function isActionRequest(text: string): boolean {
  const t = clean(text).replace(OPENER_RE, "");
  if (!VERB_RE.test(t)) return false;
  // "set up" / "open" as a question about where things are: "open hours", "set of rules".
  return !/^(?:open|set)\s+(?:hours|times?|of)\b/i.test(t);
}

/** Wants the found facts worded, not just shown. */
export function asksForWording(text: string): boolean {
  return /\b(explain|summari[sz]e|summary|overview|why|compare|comparison|difference|versus|vs\.?|walk me through|tell me (more )?about|describe|what does .+ mean|in plain (english|words)|break (it |this )?down|breakdown|trend|so far)\b/i.test(
    clean(text),
  );
}

/** Wants advice or a judgment: no stored fact holds that. */
export function asksForJudgment(text: string): boolean {
  return /\b((?<!(who|where|what|when|how) )should (we|i)|recommend|advice|advise|suggest|best way|what if|is it (a good|worth|wise|fair|reasonable)|worth it|pros and cons|how (can|could|should) (we|i) (improve|reduce|cut|save|fix|handle|deal)|what would you|strategy|priorit(y|ies|i[sz]e))\b/i.test(
    clean(text),
  );
}

/** A plain lookup: what, when, who, where, how much… */
export function isLookup(text: string): boolean {
  return /^(?:(?:and|so|ok|okay|hey|hi)[,\s]+)*(what|what's|whats|when|who|who's|whos|where|where's|which|how much|how many|how often|is|are|was|were|did|does|do|has|have|can i|may i|am i|list|show|find|any)\b/i.test(
    clean(text),
  );
}

/** Points at the record on screen ("this project", "here"): the full turn has its dossier. */
export function pointsAtRecord(text: string): boolean {
  return /\b(this|these|that one|here|it)\b/i.test(clean(text));
}

// ── The router ───────────────────────────────────────────────────────────────

/** Passage scores, best first. */
const ranked = (passages: readonly { score: number }[]) => passages.map((p) => p.score).sort((a, b) => b - a);

/** One passage stands far above the rest. */
export function dominantPassage(passages: readonly { score: number }[]): boolean {
  const [top = 0, next] = ranked(passages);
  return top >= ROUTE_ANSWER_SCORE && (next === undefined || top - next >= ROUTE_ANSWER_MARGIN);
}

export function routeQuestion(input: RouteInput): RouteDecision {
  const q = input.question;
  if (input.override === "reason") return { route: "reason", why: "anyway" };
  if (isActionRequest(q)) return { route: "reason", why: "action" };
  if (input.memory && asksToRemember(q)) return { route: "reason", why: "remember" };
  if (input.focused && pointsAtRecord(q)) return { route: "reason", why: "this_record" };
  if (asksForJudgment(q)) return { route: "reason", why: "judgment" };

  const wording = asksForWording(q);
  if (input.answers.length && !wording) return { route: "answer", why: "fact" };
  if (input.cacheHit) return { route: "cached", why: "cache" };
  if (!wording && isLookup(q) && dominantPassage(input.passages)) return { route: "answer", why: "passage" };

  const [top = 0] = ranked(input.passages);
  if (input.answers.length || top >= ROUTE_COMPOSE_SCORE) return { route: "compose", why: wording ? "wording" : "found" };
  return { route: "reason", why: "nothing_found" };
}

/** A route the client may ask for: only "reason", the "anyway" button. */
export function overrideFrom(value: unknown): AiRoute | null {
  return value === "reason" ? "reason" : null;
}

// ── What a records answer says ───────────────────────────────────────────────

export interface RecordsCitation {
  kind: "fact" | "provision" | "rule" | "ledger" | "document" | "announcement";
  id: string | null;
  /** The citation line: "Rules §4.2 · Mar 3, 2026", or the fact's title. */
  label: string;
  title: string;
  /** Org-relative path. */
  to: string;
  date: string | null;
}

interface FactCard {
  intent: string;
  title: string;
  text: string;
  to: string;
  date?: string;
}

interface QuotedPassage {
  kind: Exclude<RecordsCitation["kind"], "fact">;
  id: string;
  title: string;
  text: string;
  citation: string;
  date: string | null;
  to: string;
  score: number;
}

/**
 * The answer and its citations, as stored: a fact card's own words, or the top
 * passage quoted with its citation. Nothing is rephrased (§2.14).
 */
export function recordsAnswer(
  why: RouteWhy,
  answers: readonly FactCard[],
  passages: readonly QuotedPassage[],
): { text: string; citations: RecordsCitation[] } {
  if (why === "fact" && answers.length) {
    return {
      text: answers.map((a) => (answers.length > 1 ? `${a.title}: ${a.text}` : a.text)).join("\n"),
      citations: answers.map((a) => ({ kind: "fact", id: a.intent, label: a.title, title: a.title, to: a.to, date: a.date ?? null })),
    };
  }
  const top = [...passages].sort((a, b) => b.score - a.score)[0];
  if (!top) return { text: "", citations: [] };
  return {
    text: `“${top.text.trim()}”`,
    citations: [{ kind: top.kind, id: top.id, label: top.citation, title: top.title, to: top.to, date: top.date }],
  };
}

/**
 * The assistant panel's reply when it cannot call a model (out of credits, or
 * over the person's monthly limit: §2.7): what `GET /api/search` found, as a
 * records answer. Fact cards first, else up to three passages quoted in the
 * order search ranked them. Empty text when nothing matched.
 */
export function guidedReply(
  answers: readonly FactCard[],
  passages: readonly Omit<QuotedPassage, "score">[],
): { text: string; citations: RecordsCitation[] } {
  if (answers.length) return recordsAnswer("fact", answers, []);
  const top = passages.slice(0, 3);
  return {
    text: top.map((p) => `“${p.text.trim()}”`).join("\n"),
    citations: top.map((p) => ({ kind: p.kind, id: p.id, label: p.citation, title: p.title, to: p.to, date: p.date })),
  };
}

/** One line for history replay: an algorithm answer is never replayed in full. */
export function recordsLine(text: string): string {
  const line = clean(text).replace(/^“|”$/g, "");
  return `[From the records] ${line.length > 160 ? `${line.slice(0, 160)}…` : line}`;
}

// ── The answer cache (ai_answer_cache) ───────────────────────────────────────

/** The question as the cache keys it: case, punctuation and spacing do not count. */
export function normalizeQuestion(q: string): string {
  return clean(q)
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\b(what|who|where|when|how|it|that|there)'s\b/g, "$1 is")
    .replace(/[^\p{L}\p{N}'\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The visibility a cached answer is shared within, sorted so it is stable. */
export function tiersKey(viewer: { ledgerTiers: readonly string[]; governing: boolean; staff: boolean; pastWithheld?: boolean }): string {
  const parts = [...viewer.ledgerTiers];
  if (viewer.governing) parts.push("governing");
  if (viewer.staff) parts.push("staff");
  if (viewer.pastWithheld) parts.push("past-withheld");
  return [...new Set(parts)].sort().join(",") || "none";
}

export interface CachedSource {
  collection: string;
  id: string;
  updated: string | null;
}

/**
 * A stored answer may be served only while every source it cited is still among
 * what guided search finds for this caller now, unchanged. A source edited,
 * deleted, or no longer visible to this caller invalidates it. No extra read.
 */
export function cacheEntryValid(stored: unknown, current: readonly CachedSource[]): boolean {
  if (!Array.isArray(stored) || !stored.length) return false;
  const now = new Map(current.map((s) => [`${s.collection}:${s.id}`, s.updated ?? null]));
  return stored.every((s: any) => {
    const key = `${s?.collection}:${s?.id}`;
    return now.has(key) && now.get(key) === (s?.updated ?? null);
  });
}

// ── Chat turns ───────────────────────────────────────────────────────────────

/** Turns replayed in full; older ones are clipped. */
export const HISTORY_FULL_TURNS = 8;
/** What an older turn keeps. */
export const HISTORY_CLIP_CHARS = 240;

export interface StoredTurn {
  role: "user" | "assistant";
  content: string;
  /** "records" / "cache" on an algorithm answer (ai_messages.model). */
  model?: string | null;
}

/** Oldest first in, oldest first out: last 8 turns whole, older clipped, algorithm answers one line. */
export function clipHistory(turns: readonly StoredTurn[]): Array<{ role: "user" | "assistant"; content: string }> {
  const cut = turns.length - HISTORY_FULL_TURNS;
  return turns.map((t, i) => {
    if (t.role === "assistant" && isRecordsModel(t.model)) return { role: t.role, content: recordsLine(t.content) };
    if (i >= cut || t.content.length <= HISTORY_CLIP_CHARS) return { role: t.role, content: t.content };
    return { role: t.role, content: `${t.content.slice(0, HISTORY_CLIP_CHARS)}…` };
  });
}

/** The `ai_messages.model` written for an algorithm answer. */
export const RECORDS_MODEL = "records";
export const CACHED_MODEL = "cache";
export const isRecordsModel = (model: unknown) => model === RECORDS_MODEL || model === CACHED_MODEL;

/**
 * Whether this turn carries the action tools. On when the message asks for an
 * action, and from then on for the rest of the conversation: tools sit ahead of
 * the cached prefix, so flipping them off again would throw the cache away.
 */
export function toolsForTurn(message: string, earlierUserTurns: readonly string[]): boolean {
  return isActionRequest(message) || earlierUserTurns.some(isActionRequest);
}

/**
 * The message asks the assistant to remember or forget something: "remember",
 * "from now on", "always", "never", "forget" (docs/plan-ai-companion.md §3.6.3).
 */
export function asksToRemember(text: string): boolean {
  return /\b(remember|from now on|always|never|forget)\b/i.test(clean(text));
}

/**
 * Whether this turn carries the remember and forget tools: on when the message
 * asks, and then for the rest of the conversation, since tools sit ahead of the
 * cached prefix and dropping them again would throw the cache away.
 */
export function memoryToolsForTurn(message: string, earlierUserTurns: readonly string[]): boolean {
  return asksToRemember(message) || earlierUserTurns.some(asksToRemember);
}
