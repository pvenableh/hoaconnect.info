/**
 * The bank learner's server half (docs/spec-bank-learner.md §3, §6).
 *
 *   - `learnFromRows`: after a person's write, teach each row's answer to its
 *     payee's memory (`payee_memory`) in one read and one write per
 *     collection. It never throws: a failure is logged (no payee, no amount)
 *     and the save that called it has already answered. It writes no ledger
 *     record, and only to `payee_memory` and the rows' `learned` / `payee_key`.
 *   - `memoryIndex` / `memoryFactsFor`: what a list route hands `suggestLines`
 *     (memory and the assistant's stored answer), from one read of the
 *     community's memory taken in the route's own batch.
 *
 * The pure counting is `core/shared/bank/payee-memory.ts`.
 */
import * as sdk from "@directus/sdk";
import { expenseCategoryLabel } from "#core/shared/finance/categories";
import { cents } from "#core/shared/money/charge-corrections";
import { payeeOfRow } from "#core/shared/bank/payee-key";
import {
  assistantFact, directionOf, emptyMemory, learn, memoryFact, type Answer, type Direction, type Memory, type MemoryFact,
} from "#core/shared/bank/payee-memory";
import { packFact } from "#core/shared/bank/vendor-pack";
import { readItemsBatch } from "#core/server/utils/directus-graphql";

export const MEMORY_COLLECTION = "payee_memory";
export const MEMORY_FIELDS = ["id", "payee_key", "direction", "label", "answers", "total", "last_tagged_at", "last_corrected_at", "assistant"] as const;

/** The read spec for a community's whole memory, for a list route's own batch. */
export const memorySpec = (orgId: string) => ({ collection: MEMORY_COLLECTION, fields: [...MEMORY_FIELDS], filter: { organization: { _eq: orgId } }, limit: -1 });

export const memoryKey = (orgId: string, direction: Direction, payeeKey: string) => `${orgId}:${direction}:${payeeKey}`;

export interface LearnRow {
  id: string;
  amount: unknown;
  name?: string | null;
  merchant?: string | null;
  payee_key?: string | null;
  learned?: string | null;
  pending?: boolean | null;
  /** What the row now says; null when it no longer says anything. */
  answer: Answer | null;
}

const asMemory = (r: Record<string, any> | undefined): Memory => {
  if (!r) return emptyMemory();
  return {
    answers: Array.isArray(r.answers) ? r.answers : [],
    total: Number(r.total ?? 0),
    last_tagged_at: r.last_tagged_at ?? null,
    last_corrected_at: r.last_corrected_at ?? null,
    assistant: r.assistant ?? null,
  };
};

async function learn_(orgId: string, rows: readonly LearnRow[]): Promise<void> {
  const todo = rows.flatMap((r) => {
    if (r.pending) return [];
    if (!r.answer && !r.learned) return [];
    const payee = r.payee_key ? { key: r.payee_key, label: payeeOfRow(r).label } : payeeOfRow(r);
    const direction = directionOf(cents(r.amount));
    if (!payee.key || !direction) return [];
    return [{ row: r, payee, direction, key: memoryKey(orgId, direction, payee.key) }];
  });
  if (!todo.length) return;

  const keys = [...new Set(todo.map((t) => t.key))];
  const read = (await readItemsBatch({
    memory: { collection: MEMORY_COLLECTION, fields: ["id", "key", ...MEMORY_FIELDS], filter: { organization: { _eq: orgId }, key: { _in: keys } }, limit: -1 },
  } as any)) as Record<string, any[]>;
  const stored = new Map<string, Record<string, any>>((read.memory ?? []).map((m) => [String(m.key), m]));
  const memories = new Map<string, Memory>(keys.map((k) => [k, asMemory(stored.get(k))]));
  const labels = new Map<string, string>();
  const at = new Date().toISOString();

  const rowWrites: Array<Record<string, unknown>> = [];
  const touched = new Set<string>();
  for (const t of todo) {
    const out = learn(memories.get(t.key), t.row.learned, t.row.answer, at);
    if (!out.changed) continue;
    memories.set(t.key, out.memory);
    touched.add(t.key);
    if (t.payee.label) labels.set(t.key, t.payee.label);
    rowWrites.push({ id: t.row.id, learned: out.learned, ...(t.row.payee_key ? {} : { payee_key: t.payee.key }) });
  }
  if (!touched.size) return;

  // The rows first: a memory write that fails after them undercounts; the other order would count a replay twice.
  const d = getTypedDirectus();
  await d.request((sdk as any).updateItemsBatch("bank_transactions", rowWrites));
  const fresh: Array<Record<string, unknown>> = [];
  const changed: Array<Record<string, unknown>> = [];
  for (const k of touched) {
    const m = memories.get(k)!;
    const data = { answers: m.answers, total: m.total, last_tagged_at: m.last_tagged_at, last_corrected_at: m.last_corrected_at };
    const was = stored.get(k);
    const first = todo.find((t) => t.key === k)!;
    if (was) changed.push({ id: was.id, ...data, ...(labels.has(k) ? { label: labels.get(k) } : {}) });
    else fresh.push({ organization: orgId, payee_key: first.payee.key, direction: first.direction, key: k, label: labels.get(k) ?? null, ...data });
  }
  if (changed.length) await d.request((sdk as any).updateItemsBatch(MEMORY_COLLECTION, changed));
  if (fresh.length) await d.request((sdk as any).createItems(MEMORY_COLLECTION, fresh, { fields: ["id"] }));
}

/** Teach rows' answers to memory (§6.2). Never throws: the save already answered. */
export async function learnFromRows(orgId: string, rows: readonly LearnRow[]): Promise<void> {
  try {
    await learn_(orgId, rows);
  } catch (e) {
    const err = e as any;
    console.error("[bank-learner] could not learn:", err?.name ?? "Error", err?.statusCode ?? err?.errors?.[0]?.extensions?.code ?? "");
  }
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** A community's memory records by direction and payee key. */
export const memoryIndex = (records: ReadonlyArray<Record<string, any>> | undefined): Map<string, Record<string, any>> =>
  new Map((records ?? []).map((r) => [`${r.direction}:${r.payee_key}`, r]));

const KIND_WORDS: Record<string, string> = { bank_fee: "Bank fee", transfer: "Transfer", bank_interest: "Bank interest", not_ours: "Not ours" };

/** What a person reads beside a memory suggestion: "Landscaping · Greenleaf Lawn". */
const answerLabel = (m: MemoryFact, vendorName?: string | null): string => {
  const base = m.kind === "expense" ? (m.category ? expenseCategoryLabel(m.category) : "Expense") : (KIND_WORDS[m.kind] ?? m.kind);
  return vendorName ? `${base} · ${vendorName}` : base;
};

/**
 * What `suggestLines` takes from memory for one row: the payee's leading
 * person answer (with its strength), else the assistant's stored answer.
 * `payeeKey` is the row's stored key, or one computed on the fly.
 */
export function memoryFactsFor(
  index: ReadonlyMap<string, Record<string, any>>,
  row: { amount: unknown; payeeKey: string; name?: string | null; merchant?: string | null },
  now: Date,
  vendorName?: (id: string) => string | null,
): { memory: (MemoryFact & { label?: string | null }) | null; assistant: ReturnType<typeof assistantFact>; pack: ReturnType<typeof packFact> } {
  const direction = directionOf(cents(row.amount));
  // The pack: money out, a key, not a person rail (spec §4). Never strong, never counted until a person confirms.
  const pack = direction === "out" && row.payeeKey ? packFact({ amount: -1, name: row.name, merchant: row.merchant, payeeKey: row.payeeKey }) : null;
  const record = direction && row.payeeKey ? index.get(`${direction}:${row.payeeKey}`) : undefined;
  if (!record || !direction) return { memory: null, assistant: null, pack };
  const memory = asMemory(record);
  const fact = memoryFact(memory, direction, now);
  return {
    memory: fact ? { ...fact, label: answerLabel(fact, fact.vendorId ? (vendorName?.(fact.vendorId) ?? null) : null) } : null,
    assistant: assistantFact(memory),
    pack,
  };
}

// ── The queue's payee groups (spec §7) ──────────────────────────────────────

export interface GroupRow {
  id: string;
  amount: unknown;
  payeeKey: string;
  payeeLabel: string;
  rail: "person" | null;
  suggestion: { kind: string; category?: string | null; vendor?: string | null; strength?: string | null; suggestedReason?: string | null } | null;
}

/**
 * Waiting money-out rows with one non-empty key and one leading expense
 * suggestion form a group. Money in, a person rail and a row with no
 * suggestion are never grouped (Q2, §7). `strong` ticks the group by default.
 */
export function payeeGroups(rows: readonly GroupRow[]) {
  const groups = new Map<string, { key: string; label: string; category: string; vendor: string | null; strength: "strong" | "suggest"; reason: string | null; rowIds: string[] }>();
  for (const r of rows) {
    const s = r.suggestion;
    if (!r.payeeKey || r.rail === "person" || directionOf(cents(r.amount)) !== "out") continue;
    if (!s || s.kind !== "expense" || !s.category) continue;
    const id = `${r.payeeKey}|${s.category}|${s.vendor ?? ""}`;
    const g = groups.get(id) ?? { key: r.payeeKey, label: r.payeeLabel, category: s.category, vendor: s.vendor ?? null, strength: "strong" as const, reason: s.suggestedReason ?? null, rowIds: [] };
    if (s.strength !== "strong") g.strength = "suggest";
    g.rowIds.push(r.id);
    groups.set(id, g);
  }
  return [...groups.values()].map((g) => ({ ...g, count: g.rowIds.length }));
}
