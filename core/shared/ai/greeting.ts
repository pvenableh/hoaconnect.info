/**
 * Home's first line for staff who may use the assistant
 * (docs/plan-ai-companion.md §3.8 rule 1): a sentence from a rotating set of
 * templates, filled only with counts the page has already read. No model, no
 * cost, no "Good morning".
 *
 * Rules the tests pin:
 *   - A number appears only if it was given. Counts that are not whole,
 *     non-negative numbers make the whole greeting `null` (Home then looks as
 *     it does without one), and a count the page could not read is simply left
 *     out of the counts, never guessed as zero.
 *   - Zero, one and many each have their own words ("One thing", "3 things").
 *   - The template is chosen from the person, the day and the kind of day
 *     (nothing waiting, one, many), so it holds still across re-renders and
 *     hydration, changes tomorrow, and differs between two people.
 *
 * Pure: no Vue, no clock (the caller says what day it is), no Directus.
 */

export interface GreetingCounts {
  /** Everything waiting on this person, as Home's stack lists it. */
  waiting: number;
  /** Of those, how many are past their due date. */
  late?: number;
  /** Of those, how many are the assistant's own proposals for them to review. */
  proposals?: number;
}

export interface Greeting {
  /** The sentence. */
  line: string;
  /** A second sentence about the part that is late or from the assistant, when there is one. */
  detail: string | null;
}

type Kind = "none" | "one" | "many";

const NONE: ReadonlyArray<() => string> = [
  () => "Nothing is waiting on you.",
  () => "You're clear for now. Nothing needs you.",
  () => "All quiet. Nothing is waiting for you today.",
  () => "Nothing needs your attention right now.",
];
const ONE: ReadonlyArray<() => string> = [
  () => "One thing is waiting on you.",
  () => "There is one thing that needs you.",
  () => "One item is waiting for you.",
];
const MANY: ReadonlyArray<(n: number) => string> = [
  (n) => `${n} things are waiting on you.`,
  (n) => `There are ${n} things that need you.`,
  (n) => `${n} items are waiting for you.`,
];

const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** FNV-1a: small, stable across runs and engines. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const pick = <T>(list: readonly T[], seed: string): T => list[hash(seed) % list.length]!;

/** "1 is" / "3 are", for a part of the waiting count. */
const are = (n: number) => (n === 1 ? "1 is" : `${n} are`);

function detailFor(waiting: number, late: number, proposals: number): string | null {
  const parts: string[] = [];
  if (late > 0) parts.push(waiting === 1 ? "It is past due." : late === waiting ? "All of them are past due." : `${are(late)} past due.`);
  if (proposals > 0) parts.push(waiting === 1 ? "It is from your assistant." : proposals === waiting ? "All of them are from your assistant." : `${are(proposals)} from your assistant.`);
  return parts.length ? parts.join(" ") : null;
}

/**
 * The greeting, or null when the counts cannot be trusted.
 * `seed` is who it is for (the user id); `day` is their calendar day, "YYYY-MM-DD".
 */
export function homeGreeting(counts: GreetingCounts | null | undefined, seed: string, day: string): Greeting | null {
  if (!counts || !whole(counts.waiting)) return null;
  const { waiting } = counts;
  // A part cannot exceed its whole; one that does is not read, so it is not said.
  const late = whole(counts.late) && counts.late <= waiting ? counts.late : 0;
  const proposals = whole(counts.proposals) && counts.proposals <= waiting ? counts.proposals : 0;
  const kind: Kind = waiting === 0 ? "none" : waiting === 1 ? "one" : "many";
  const at = `${seed}|${day}|${kind}`;
  const line = kind === "none" ? pick(NONE, at)() : kind === "one" ? pick(ONE, at)() : pick(MANY, at)(waiting);
  return { line, detail: kind === "none" ? null : detailFor(waiting, late, proposals) };
}

/** The sentence Home shows: the line, then its detail. */
export const greetingText = (g: Greeting): string => (g.detail ? `${g.line} ${g.detail}` : g.line);

/** What a need item must carry for the counts. */
export interface GreetingItem {
  source: string;
  due?: string | null;
}

/** The source that is the assistant's own proposal (core/shared/home/need-sources.ts); a "Worth a look" notice is not one. */
export const PROPOSAL_SOURCES: ReadonlySet<string> = new Set(["proposal"]);

/**
 * Counts from the items Home already lists for this person. `today` is
 * "YYYY-MM-DD" on their clock and `nowMs` the moment: a due day before today
 * is late, and so is a due moment already past. An item with no due date is
 * never counted late.
 */
export function greetingCounts(items: readonly GreetingItem[], today: string, nowMs: number): GreetingCounts {
  let late = 0;
  let proposals = 0;
  for (const it of items) {
    if (PROPOSAL_SOURCES.has(it.source)) proposals += 1;
    const due = typeof it.due === "string" ? it.due : null;
    if (!due) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      if (due < today) late += 1;
    } else {
      const t = Date.parse(due);
      if (Number.isFinite(t) && t < nowMs) late += 1;
    }
  }
  return { waiting: items.length, late, proposals };
}

/** The source Home gives a card that stands for a source that failed to load. */
export const FAILED_SOURCE = "failed";

/**
 * Home's sentence for the stack as it is now, or null: while any source has
 * failed (its Retry card is in the stack, and a count that could not be read
 * is never guessed), or when the counts cannot be trusted. `cards` is exactly
 * what the stack shows, so the sentence cannot disagree with the caught-up line.
 */
export function stackGreeting(cards: readonly GreetingItem[], who: { seed: string; today: string; nowMs: number }): string | null {
  if (cards.some((c) => c.source === FAILED_SOURCE)) return null;
  const g = homeGreeting(greetingCounts(cards, who.today, who.nowMs), who.seed, who.today);
  return g ? greetingText(g) : null;
}

/**
 * Home's header text. With a greeting it is the description and the roles line
 * ("Owner, unit 214 · Manager") moves up to the kicker, so neither is lost;
 * without one the header is exactly what it was: the roles line (or the page's
 * description) and no kicker.
 */
export function headerText(greeting: string | null, rolesLine: string | null | undefined): { kicker: string; description: string | undefined } {
  if (greeting) return { kicker: rolesLine ?? "", description: greeting };
  return { kicker: "", description: rolesLine ?? undefined };
}
