/**
 * The bank learner's AI tier, its pure half (docs/spec-bank-learner.md §8).
 *
 *   - `classifyCandidates`: the payee keys the assistant may look at: money
 *     out only, non-empty, not a person rail, never seen on money in, not a
 *     key a home's payment name holds, and with no person answer, no pack
 *     hit, no stored assistant answer and no earlier look (`ai_checked_at`).
 *   - `classifyPayload`: the whole of what is sent for one batch (at most
 *     `CLASSIFY_MAX_KEYS`): the task, the kinds, the categories and the keys
 *     under made-up ids. No amount, date, account, community, place, owner,
 *     unit or raw description.
 *   - `classifyFrom`: the model's answer, validated: an unknown id, kind or
 *     category is dropped; "unknown" is no answer.
 *
 * The answer is stored as `payee_memory.assistant`: a suggestion, never
 * evidence and never strong (`strength`, payee-memory.ts).
 */
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { cents } from "#core/shared/money/charge-corrections";
import { payeeOfRow } from "./payee-key";
import { directionOf } from "./payee-memory";
import { packFact } from "./vendor-pack";

/** At most this many keys a call; one call per batch, never per row. */
export const CLASSIFY_MAX_KEYS = 25;
/** At most this many calls a run (an ask or an automatic run). */
export const CLASSIFY_MAX_CALLS = 4;
/** The monthly credit cap when a community has not set one. */
export const CLASSIFY_DEFAULT_CAP = 300;

export const CLASSIFY_KINDS = ["expense", "bank_fee", "transfer", "not_ours", "unknown"] as const;
export type ClassifyKind = (typeof CLASSIFY_KINDS)[number];

export type LearnerAiSetting = "off" | "ask" | "auto";
export const learnerAiSetting = (v: unknown): LearnerAiSetting => (v === "ask" || v === "auto" ? v : "off");
export const learnerAiCap = (v: unknown): number => {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) || n < 0 ? CLASSIFY_DEFAULT_CAP : Math.floor(n);
};

export const CLASSIFY_TASK = "Classify each payee an HOA paid. Answer one of the kinds and, for expense, one category key.";

export const CLASSIFY_SYSTEM =
  "You classify payees a homeowners association paid, from the payee's name alone. " +
  "For each payee answer one kind; for expense also one category key from the list. " +
  'When the name does not tell you, answer "unknown". Answer with the tool only.';

export const CLASSIFY_TOOL_NAME = "classify_payees";

export const CLASSIFY_TOOL = {
  name: CLASSIFY_TOOL_NAME,
  description: "Record the kind (and, for expense, the category key) of each payee.",
  input_schema: {
    type: "object",
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "The payee's id, e.g. p1." },
            kind: { type: "string", enum: [...CLASSIFY_KINDS] },
            category: { type: "string", enum: [...EXPENSE_CATEGORY_KEYS], description: "For expense only." },
          },
          required: ["id", "kind"],
        },
      },
    },
    required: ["answers"],
  },
} as const;

export interface CandidateRow {
  amount: unknown;
  name?: string | null;
  merchant?: string | null;
  payee_key?: string | null;
}

export interface CandidateMemory {
  payee_key: string;
  direction: string;
  total?: number | null;
  answers?: unknown;
  assistant?: unknown;
  ai_checked_at?: string | null;
}

/** The keys the assistant may look at, in first-seen order. */
export function classifyCandidates(input: {
  rows: readonly CandidateRow[];
  memory: readonly CandidateMemory[];
  /** `payment_names.key` of every name a home holds or held. */
  homeNameKeys: Iterable<string>;
}): string[] {
  const homeNames = new Set([...input.homeNameKeys].filter(Boolean));
  const known = new Set(
    input.memory
      .filter((m) => m.direction === "out" && ((Array.isArray(m.answers) && m.answers.length > 0) || Number(m.total ?? 0) > 0 || m.assistant || m.ai_checked_at))
      .map((m) => m.payee_key),
  );
  const moneyIn = new Set<string>();
  const out = new Map<string, boolean>();
  for (const r of input.rows) {
    const direction = directionOf(cents(r.amount));
    if (!direction) continue;
    const payee = payeeOfRow(r);
    const key = r.payee_key || payee.key;
    if (!key) continue;
    if (direction === "in") {
      moneyIn.add(key);
      continue;
    }
    // A person rail on any row with this key keeps the key home.
    const ok = payee.rail !== "person" && !packFact({ amount: -1, name: r.name, merchant: r.merchant, payeeKey: key });
    out.set(key, (out.get(key) ?? true) && ok);
  }
  return [...out].filter(([key, ok]) => ok && !moneyIn.has(key) && !homeNames.has(key) && !known.has(key)).map(([key]) => key);
}

export interface ClassifyBatch {
  payload: { task: string; kinds: readonly string[]; categories: Array<{ key: string; label: string }>; payees: Array<{ id: string; text: string }> };
  /** Made-up id → payee key. */
  ids: Map<string, string>;
}

/** The whole of what is sent for one batch of keys. */
export function classifyPayload(keys: readonly string[]): ClassifyBatch {
  const batch = keys.slice(0, CLASSIFY_MAX_KEYS);
  const ids = new Map(batch.map((k, i) => [`p${i + 1}`, k]));
  return {
    payload: {
      task: CLASSIFY_TASK,
      kinds: CLASSIFY_KINDS,
      categories: EXPENSE_CATEGORIES.map((c) => ({ key: c.key, label: c.label })),
      payees: [...ids].map(([id, text]) => ({ id, text })),
    },
    ids,
  };
}

export interface ClassifyAnswer {
  key: string;
  kind: Exclude<ClassifyKind, "unknown">;
  category: string | null;
}

const CATEGORY_SET = new Set<string>(EXPENSE_CATEGORY_KEYS);
const KIND_SET = new Set<string>(CLASSIFY_KINDS);

/** The model's answer, validated against the batch. One answer per key, the first. */
export function classifyFrom(toolInput: unknown, ids: ReadonlyMap<string, string>): ClassifyAnswer[] {
  const list = Array.isArray((toolInput as any)?.answers) ? (toolInput as any).answers : [];
  const seen = new Set<string>();
  const out: ClassifyAnswer[] = [];
  for (const a of list) {
    const key = ids.get(String(a?.id ?? ""));
    const kind = String(a?.kind ?? "");
    if (!key || seen.has(key) || !KIND_SET.has(kind) || kind === "unknown") continue;
    let category: string | null = null;
    if (kind === "expense") {
      category = String(a?.category ?? "");
      if (!CATEGORY_SET.has(category)) continue;
    }
    seen.add(key);
    out.push({ key, kind: kind as ClassifyAnswer["kind"], category });
  }
  return out;
}
