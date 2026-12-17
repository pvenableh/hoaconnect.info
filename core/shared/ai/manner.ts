/**
 * How the assistant talks to this person (docs/plan-ai-companion.md §3.8 rule 2).
 *
 * Two dials, stored on the person's own `app_prefs` as `assistant.warmth` and
 * `assistant.depth`:
 *
 *   warmth  direct · plain · warm   (plain is today's voice)
 *   depth   short · full            (full is today's length)
 *
 * A dial at its default adds nothing to the prompt, so a person who never
 * touches them gets exactly the turn they get today, and the default is never
 * stored. A setting changes tone and length only. The block says so in its own
 * words, and the chat route puts it AFTER the cached organisation block, so the
 * cached prefix is the same bytes whatever anyone chose.
 *
 * Pure: no Vue, no Directus.
 */

export const WARMTHS = ["direct", "plain", "warm"] as const;
export type Warmth = (typeof WARMTHS)[number];
export const DEFAULT_WARMTH: Warmth = "plain";

export const DEPTHS = ["short", "full"] as const;
export type Depth = (typeof DEPTHS)[number];
export const DEFAULT_DEPTH: Depth = "full";

export interface AssistantPrefs {
  warmth?: Warmth;
  depth?: Depth;
}

export const isWarmth = (v: unknown): v is Warmth => typeof v === "string" && (WARMTHS as readonly string[]).includes(v);
export const isDepth = (v: unknown): v is Depth => typeof v === "string" && (DEPTHS as readonly string[]).includes(v);

/** Known keys with valid values, defaults included (a write may choose one to clear the key). */
export function sanitizeAssistantPrefs(input: unknown): AssistantPrefs {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const i = input as Record<string, unknown>;
  const out: AssistantPrefs = {};
  if (isWarmth(i.warmth)) out.warmth = i.warmth;
  if (isDepth(i.depth)) out.depth = i.depth;
  return out;
}

/** The same without any dial that sits at its default: what is stored. */
export function withoutDefaultManner(prefs: AssistantPrefs): AssistantPrefs {
  const out: AssistantPrefs = {};
  if (prefs.warmth && prefs.warmth !== DEFAULT_WARMTH) out.warmth = prefs.warmth;
  if (prefs.depth && prefs.depth !== DEFAULT_DEPTH) out.depth = prefs.depth;
  return out;
}

/** What each non-default setting adds, word for word. */
export const WARMTH_LINE: Record<Exclude<Warmth, "plain">, string> = {
  direct: "Warmth: direct. No warm-up and no encouragement. Lead with the answer, then the step.",
  warm: "Warmth: warm. Be kind and encouraging in tone, and acknowledge the effort behind the work before raising a concern.",
};

export const DEPTH_LINE: Record<Exclude<Depth, "full">, string> = {
  short: "Length: short. Straight to the answer in short sentences, a list where that is faster to read, and at most two or three short paragraphs.",
};

/** Said once above the lines, so a dial can never be read as leave something out. */
export const MANNER_HEADER =
  "How this person likes you to talk. This changes tone and length only. It never changes the accuracy rules, the safety rules, or anything that has to be stated (a figure, a date, a caveat, that something is only queued for review); when the answer needs more room than the length asks for, say so and offer the rest.";

/** The block for a turn, or null when both dials are at their defaults. */
export function mannerBlock(prefs: unknown): string | null {
  const p = withoutDefaultManner(sanitizeAssistantPrefs(prefs));
  const lines: string[] = [];
  if (p.warmth && p.warmth !== "plain") lines.push(`- ${WARMTH_LINE[p.warmth]}`);
  if (p.depth && p.depth !== "full") lines.push(`- ${DEPTH_LINE[p.depth]}`);
  return lines.length ? [MANNER_HEADER, ...lines].join("\n") : null;
}
