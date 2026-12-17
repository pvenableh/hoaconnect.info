/**
 * What a conversation has cost, and the two quiet lines the assistant says
 * about money (docs/plan-ai-companion.md §3.4, rules 4 and 5). PURE: no Nuxt,
 * no Directus, no clock.
 *
 *   · long   - every reply re-reads the conversation, so a long one costs more
 *              per reply than a fresh one. Said once per conversation, never
 *              a block. "Start fresh" carries a short, free note across
 *              (`carryOver`), built from what the person asked, not by a
 *              model: no hidden paid call stands behind that button.
 *   · month  - at 80% of the month's allowance, one notice per community per
 *              month. Measured on the wallet that already exists
 *              (`ai-wallet.ts`): the plan's included credits against what is
 *              left of the allowance pool, which drains first.
 *
 * Credits throughout: what `/api/ai/chat` returns as `credits` on each turn
 * and what the wallet holds. A records answer charges 0 and is not a paid turn.
 */

export interface ThreadSpend {
  /** Credits charged across the conversation's paid turns. */
  credits: number;
  /** Paid turns (a records answer is not one). */
  turns: number;
  /** The first paid turn's charge: what a fresh conversation's reply costs. */
  first: number;
  /** The latest paid turn's charge. */
  last: number;
}

export const EMPTY_THREAD_SPEND: ThreadSpend = { credits: 0, turns: 0, first: 0, last: 0 };

/** Past this many times a fresh conversation's first reply, the conversation is long. */
export const GROWN_TIMES = 4;
/** Not before this many paid turns: one reply that read a big file is not a long conversation. */
export const GROWN_MIN_TURNS = 3;
/**
 * A conversation opened from history has no charges on it. By length alone it
 * is long once the route's history window (30 messages) is nearly full.
 */
export const LONG_MESSAGES = 24;

/** The share of the month's allowance at which the one notice appears. */
export const ALLOWANCE_NOTICE_AT = 0.8;

/** What is said, word for word (the plan's line). */
export const LONG_CONVERSATION_TEXT = "This conversation is long, so each reply costs more.";
export const START_FRESH_TEXT = "Start fresh? I'll bring what matters.";

const credit = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** The spend after one more settled turn that charged `credits`. A turn that charged nothing leaves it as it was. */
export function addThreadTurn(spend: ThreadSpend, credits: unknown): ThreadSpend {
  const c = credit(credits);
  if (c === 0) return spend;
  return {
    credits: spend.credits + c,
    turns: spend.turns + 1,
    first: spend.turns === 0 ? c : spend.first,
    last: c,
  };
}

/** The conversation is long: its replies cost several times a fresh one's, or it has run on for a long while. */
export function isLongConversation(spend: ThreadSpend, messageCount: number): boolean {
  if (spend.turns >= GROWN_MIN_TURNS && spend.first > 0 && spend.last >= GROWN_TIMES * spend.first) return true;
  // Only by length when nothing was charged here (a conversation opened from history).
  return spend.turns === 0 && messageCount >= LONG_MESSAGES;
}

export interface LongConversationNotice {
  text: string;
  /** What the button offers, so the line and the button say the same thing. */
  offer: string;
}

/** The line, once: null when the conversation is not long, or the line has been said for it. */
export function longConversationNotice(input: {
  spend: ThreadSpend;
  messageCount: number;
  said: boolean;
}): LongConversationNotice | null {
  if (input.said || !isLongConversation(input.spend, input.messageCount)) return null;
  return { text: LONG_CONVERSATION_TEXT, offer: START_FRESH_TEXT };
}

// ── Start fresh ───────────────────────────────────────────────────────────────

export interface CarriedNote {
  /** What goes to the assistant with the first message of the new conversation. */
  note: string;
  /** What the person is told was brought. */
  label: string;
  /** How many of their earlier questions it holds. */
  count: number;
}

const CARRY_QUESTIONS = 3;
const CARRY_EACH = 70;
/** The chat route keeps 240 characters of a page's summary; the note must fit with room to spare. */
export const CARRY_MAX = 200;

const squeeze = (text: string, max: number) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

/**
 * What matters from a long conversation, found without a model: the last few
 * things the person asked, in order. Questions answered from the records
 * count too, since they are what the person was after. Null when nothing was
 * asked (there is nothing to bring).
 */
export function carryOver(messages: ReadonlyArray<{ role: string; content?: string | null }>): CarriedNote | null {
  const asked = messages
    .filter((m) => m.role === "user")
    .map((m) => squeeze(m.content ?? "", CARRY_EACH))
    .filter(Boolean)
    .slice(-CARRY_QUESTIONS);
  if (!asked.length) return null;

  let note = `Carried from an earlier chat; the person asked: ${asked.map((q) => `"${q}"`).join("; ")}.`;
  // Drop the oldest until it fits, rather than cutting a question in half.
  const rest = [...asked];
  while (note.length > CARRY_MAX && rest.length > 1) {
    rest.shift();
    note = `Carried from an earlier chat; the person asked: ${rest.map((q) => `"${q}"`).join("; ")}.`;
  }
  return {
    note: squeeze(note, CARRY_MAX),
    label: rest.length === 1 ? "your last question" : `your last ${rest.length} questions`,
    count: rest.length,
  };
}

/**
 * The note as the chat route accepts it: one bounded line of plain text. The
 * route puts it in the user turn, never the cached system prefix. Null when
 * there is nothing usable. Brackets become parentheses so the note cannot
 * close the bracketed line it is placed in.
 */
export function cleanCarry(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim();
  return t ? squeeze(t, CARRY_MAX) : null;
}

// ── The month's allowance ─────────────────────────────────────────────────────

export interface AllowanceNotice {
  /** Whole percent of the month's included credits used, 80 or more. */
  percent: number;
  text: string;
}

/**
 * The one notice at 80%. `includedCredits` is the plan's allowance for the
 * month; `allowanceCredits` is what is left of it (spent before any pack). A
 * community with no plan allowance has no month to measure.
 */
export function allowanceNotice(wallet: {
  includedCredits?: number | null;
  allowanceCredits?: number | null;
}): AllowanceNotice | null {
  const included = credit(wallet.includedCredits);
  if (included <= 0) return null;
  const left = Math.min(included, credit(wallet.allowanceCredits));
  const fraction = (included - left) / included;
  if (fraction < ALLOWANCE_NOTICE_AT) return null;
  const percent = Math.min(100, Math.floor(fraction * 100));
  return {
    percent,
    text: `Your community has used ${percent}% of this month's AI credits. A credit pack keeps the assistant going.`,
  };
}

/** One notice per community per month: the key it is remembered under. Null with no month to measure. */
export function allowanceNoticeKey(orgId: string | null | undefined, periodResetsAt: string | null | undefined): string | null {
  if (!orgId || !periodResetsAt) return null;
  return `ai-allowance-notice:${orgId}:${periodResetsAt}`;
}
