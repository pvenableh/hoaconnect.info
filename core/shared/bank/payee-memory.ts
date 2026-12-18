/**
 * Payee memory (docs/spec-bank-learner.md §3): per community, payee key and
 * direction, what people answered and how often. Pure: no Directus.
 *
 * - Only a person's answer is evidence. The assistant's answer is kept apart
 *   and never counts.
 * - Each row remembers what it taught (`bank_transactions.learned`), so a
 *   replayed save changes nothing and `total` stays equal to rows, not clicks.
 * - Strength only pre-ticks a row in the queue; nothing is applied without a click.
 */
import type { LineKind } from "./row-lines";

/** Kinds that enter memory. Homes, other income and unexplained never do. */
export const LEARN_KINDS = ["expense", "bank_fee", "transfer", "bank_interest", "not_ours"] as const satisfies readonly LineKind[];
export type LearnKind = (typeof LEARN_KINDS)[number];

export const LEARNER_THRESHOLDS = {
  /** The leading answer's count for strong. */
  strongCount: 3,
  /** The leading answer's share of `total` for strong. */
  strongShare: 0.75,
  /** Days since the last correction before strong comes back (Q4). */
  correctionQuietDays: 90,
} as const;

export type Direction = "out" | "in";
export type Strength = "strong" | "suggest" | "none";

/** What a row is: two answers are the same when all four agree (null equals null). */
export interface Answer {
  kind: LearnKind;
  category: string | null;
  vendor: string | null;
  fund: string | null;
}

export interface MemoryAnswer extends Answer {
  count: number;
  first_at: string;
  last_at: string;
}

export interface Memory {
  answers: MemoryAnswer[];
  /** Σ answers[].count: rows a person tagged. */
  total: number;
  last_tagged_at: string | null;
  last_corrected_at: string | null;
  /** The AI tier's answer: a suggestion, never evidence. */
  assistant?: { kind: string; category: string | null; at: string } | null;
}

export const emptyMemory = (): Memory => ({ answers: [], total: 0, last_tagged_at: null, last_corrected_at: null, assistant: null });

const isLearnKind = (k: unknown): k is LearnKind => typeof k === "string" && (LEARN_KINDS as readonly string[]).includes(k);

/** Money out or in, by the row's sign; null for a zero row. */
export const directionOf = (amountCents: number): Direction | null => (amountCents < 0 ? "out" : amountCents > 0 ? "in" : null);

/** The text a row keeps in `learned`: "expense|landscaping|<vendor>|<fund>". */
export const answerText = (a: Answer): string => [a.kind, a.category ?? "", a.vendor ?? "", a.fund ?? ""].join("|");

/** The answer behind a row's `learned`; null when there is none or it cannot be read. */
export function parseAnswer(text: string | null | undefined): Answer | null {
  if (!text) return null;
  const parts = String(text).split("|");
  if (parts.length !== 4 || !isLearnKind(parts[0])) return null;
  const [kind, category, vendor, fund] = parts as [LearnKind, string, string, string];
  return { kind, category: category || null, vendor: vendor || null, fund: fund || null };
}

export const sameAnswer = (a: Answer, b: Answer): boolean => answerText(a) === answerText(b);

/**
 * The one answer a row's confirmed lines teach (§3.1), or null: a split across
 * kinds, categories or vendors teaches nothing; a split across funds alone
 * teaches its answer with no fund. Home kinds, other income and unexplained
 * teach nothing.
 */
export function answerFromLines(lines: ReadonlyArray<{ kind: string; category?: string | null; vendorId?: string | null; fundId?: string | null }>): Answer | null {
  if (!lines.length) return null;
  const first = lines[0]!;
  if (!isLearnKind(first.kind)) return null;
  const same = (l: (typeof lines)[number]) => l.kind === first.kind && (l.category ?? null) === (first.category ?? null) && (l.vendorId ?? null) === (first.vendorId ?? null);
  if (!lines.every(same)) return null;
  const funds = new Set(lines.map((l) => l.fundId ?? null));
  return { kind: first.kind, category: first.category ?? null, vendor: first.vendorId ?? null, fund: funds.size === 1 ? [...funds][0]! : null };
}

/** The answer with the highest count; ties go to the latest `last_at`. */
export function leadingAnswer(memory: Pick<Memory, "answers"> | null | undefined): MemoryAnswer | null {
  let best: MemoryAnswer | null = null;
  for (const a of memory?.answers ?? []) {
    if (a.count <= 0) continue;
    if (!best || a.count > best.count || (a.count === best.count && a.last_at > best.last_at)) best = a;
  }
  return best;
}

export interface Learned {
  memory: Memory;
  /** What the row keeps in `learned` now. */
  learned: string | null;
  /** Whether memory changed (a replay changes nothing). */
  changed: boolean;
  /** Whether this write corrected the leading answer. */
  corrected: boolean;
}

/**
 * Teach memory one row's answer (§3.2). `learned` is what the row taught
 * before; `answer` null means the row no longer says anything (lines cleared,
 * row unignored, expense unlinked). Never changes its inputs.
 */
export function learn(memory: Memory | null | undefined, learned: string | null | undefined, answer: Answer | null, at: string): Learned {
  const before = memory ?? emptyMemory();
  const was = parseAnswer(learned);
  const text = answer ? answerText(answer) : null;
  if ((was ? answerText(was) : null) === text) return { memory: before, learned: text, changed: false, corrected: false };

  const answers = before.answers.map((a) => ({ ...a }));
  const lead = leadingAnswer(before);
  const find = (a: Answer) => answers.find((x) => sameAnswer(x, a));
  let corrected = false;

  if (was) {
    const old = find(was);
    if (old) old.count -= 1;
    if (answer && lead && sameAnswer(lead, was)) corrected = true;
  }
  if (answer) {
    if (!was && lead && !sameAnswer(lead, answer)) corrected = true;
    const hit = find(answer);
    if (hit) {
      hit.count += 1;
      hit.last_at = at;
    } else {
      answers.push({ ...answer, count: 1, first_at: at, last_at: at });
    }
  }

  const kept = answers.filter((a) => a.count > 0);
  const next: Memory = {
    ...before,
    answers: kept,
    total: kept.reduce((s, a) => s + a.count, 0),
    last_tagged_at: answer ? at : before.last_tagged_at,
    last_corrected_at: corrected ? at : before.last_corrected_at,
  };
  return { memory: next, learned: text, changed: true, corrected };
}

const DAY_MS = 86_400_000;

/** How sure memory is (§3.3). Strong only pre-ticks; nothing is applied without a click. */
export function strength(memory: Memory | null | undefined, now: string | Date): Strength {
  const lead = leadingAnswer(memory);
  if (!lead) return memory?.assistant ? "suggest" : "none";
  const total = memory!.total || lead.count;
  const t = LEARNER_THRESHOLDS;
  const nowMs = new Date(now).getTime();
  const quiet = !memory!.last_corrected_at || nowMs - new Date(memory!.last_corrected_at).getTime() > t.correctionQuietDays * DAY_MS;
  return lead.count >= t.strongCount && lead.count / total >= t.strongShare && quiet ? "strong" : "suggest";
}

/** What `suggestLines` needs from a memory record (§4, source 4). */
export interface MemoryFact {
  direction: Direction;
  kind: LearnKind;
  category: string | null;
  vendorId: string | null;
  fundId: string | null;
  count: number;
  total: number;
  strength: Exclude<Strength, "none">;
  /** YYYY-MM-DD of the last correction, when there was one. */
  correctedOn: string | null;
}

/** The memory fact for `suggestLines`, or null when no person has answered. */
export function memoryFact(memory: Memory | null | undefined, direction: Direction, now: string | Date): MemoryFact | null {
  const lead = leadingAnswer(memory);
  if (!lead) return null;
  const s = strength(memory, now);
  if (s === "none") return null;
  return {
    direction,
    kind: lead.kind,
    category: lead.category,
    vendorId: lead.vendor,
    fundId: lead.fund,
    count: lead.count,
    total: memory!.total || lead.count,
    strength: s,
    correctedOn: memory!.last_corrected_at ? memory!.last_corrected_at.slice(0, 10) : null,
  };
}

/** The assistant's stored answer, when memory has no person answer (§4, source 6). */
export function assistantFact(memory: Memory | null | undefined): { kind: LearnKind; category: string | null } | null {
  if (leadingAnswer(memory) || !memory?.assistant || !isLearnKind(memory.assistant.kind)) return null;
  return { kind: memory.assistant.kind, category: memory.assistant.category ?? null };
}
