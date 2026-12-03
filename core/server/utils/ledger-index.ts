/**
 * Indexing the Community Ledger for retrieval — the write side of `ai_ledger_chunks`.
 *
 * One row per `org_audit_log` entry, carrying the entry's embedded text and a
 * DENORMALIZED copy of its visibility tier so the vector scan itself can be
 * narrowed in the query rather than after it.
 *
 * ── The rule this file exists to obey ───────────────────────────────────────
 *
 * **Embedding must never block, fail, or delay a ledger write.**
 *
 * `writeAuditEntry` deliberately does not swallow failures — "a transition that
 * silently doesn't get recorded is worse than one that fails loudly" — and it
 * would be a poor trade to let a third-party embedding vendor turn a Voyage
 * outage into a hole in a community's permanent record. So indexing is
 * best-effort in every direction: gated on `isRagConfigured()`, wrapped in its
 * own try/catch, and bounded by a hard timeout.
 *
 * It is **awaited** rather than fired and forgotten, and that is deliberate: on
 * Vercel the function can be frozen the moment the response is sent, so a
 * dangling promise is not a background job, it is a coin flip. Awaiting a
 * bounded, failure-proof call is honest about the cost (a few hundred
 * milliseconds) and reliable. `backfill:ledger-embeddings` closes any gap it
 * still leaves — a missing chunk costs retrieval one entry, not correctness.
 *
 * Server-only, over REST, so it stays decoupled from the generated Directus
 * Schema types (the collection is created out-of-band by
 * `scripts/create-ai-ledger-chunks.ts`), exactly like rag-ingest.
 */

import { createHash } from "node:crypto";
// Relative, not `#core/…`, and no Nitro auto-imports: this module runs inside
// Nitro AND inside `scripts/backfill-ledger-embeddings.ts` under plain tsx,
// where the Nuxt alias and the auto-import graph do not exist.
import { embed, isRagConfigured, VOYAGE_MODEL } from "./voyage";
import { chargeEmbeddingRest } from "./rag-ingest";
import { embeddableLedgerText, type AskableEntry } from "../../shared/ai/ask";
import { normalizeVisibility } from "../../shared/ledger/visibility";

/** How long a ledger write is willing to wait for its own indexing. */
const INDEX_BUDGET_MS = 2500;

const q = (obj: unknown) => encodeURIComponent(JSON.stringify(obj));

async function dxFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const url = process.env.DIRECTUS_URL;
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!url || !token) throw new Error("Directus is not configured.");
  const res = await fetch(`${url}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export interface IndexableEntry extends AskableEntry {
  readonly organization: string;
  readonly visibility: unknown;
}

/** The `content_hash` a chunk of this text carries. */
export const ledgerContentHash = (text: string) => createHash("sha256").update(text).digest("hex");

export type IndexResult = "indexed" | "unchanged" | "skipped" | "failed";

/**
 * Index one entry. Idempotent on `content_hash`, so a re-run is cheap and a
 * backfill can be pointed at everything without re-billing Voyage.
 *
 * Throws. Callers on a write path must use `indexLedgerEntrySafely`; the
 * backfill script wants the error.
 */
export async function indexLedgerEntry(entry: IndexableEntry): Promise<IndexResult> {
  if (!isRagConfigured()) return "skipped";
  if (!entry.id || !entry.organization) return "skipped";

  const text = embeddableLedgerText(entry);
  if (!text.trim()) return "skipped";
  const hash = ledgerContentHash(text);

  const existing = (
    await dxFetch(
      `/items/ai_ledger_chunks?filter=${q({ entry: { _eq: entry.id } })}&fields=id,content_hash&limit=1`
    )
  )?.data?.[0];
  if (existing?.content_hash === hash) return "unchanged";

  const { vectors, tokens } = await embed([text], "document");
  const vector = vectors[0];
  if (!vector) return "failed";

  const row = {
    organization: entry.organization,
    entry: entry.id,
    // Through `normalizeVisibility`, so an unrecognised tier becomes `board`
    // rather than reaching the index as something the reader will not match.
    // The narrower direction is always the safe one.
    visibility: normalizeVisibility(entry.visibility),
    event_type: entry.event_type ?? null,
    occurred_at: entry.occurred_at ?? null,
    summary: entry.summary ?? "",
    chunk_text: text,
    embedding: vector,
    tokens,
    content_hash: hash,
  };

  if (existing?.id) {
    await dxFetch(`/items/ai_ledger_chunks/${existing.id}`, {
      method: "PATCH",
      body: JSON.stringify(row),
    });
  } else {
    await dxFetch(`/items/ai_ledger_chunks`, { method: "POST", body: JSON.stringify(row) });
  }

  // Metered as an `embed` debit against the org wallet, like doc ingestion.
  // Best-effort inside a best-effort path: a metering failure must not make a
  // successful index look like a failed one.
  if (tokens > 0) await chargeEmbeddingRest(entry.organization, tokens, null);

  return "indexed";
}

/**
 * The write-path wrapper: bounded, and incapable of throwing.
 *
 * Every failure mode collapses to a warning and a `"failed"`, because the
 * caller is in the middle of recording something a community may need to prove
 * years later and this is a search index.
 */
export async function indexLedgerEntrySafely(entry: IndexableEntry): Promise<IndexResult> {
  if (!isRagConfigured()) return "skipped";
  try {
    return await Promise.race<IndexResult>([
      indexLedgerEntry(entry),
      new Promise<IndexResult>((resolve) =>
        setTimeout(() => resolve("failed"), INDEX_BUDGET_MS)
      ),
    ]);
  } catch (err: any) {
    console.warn("[ledger-index] indexing failed (the entry itself is safe):", err?.message || err);
    return "failed";
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Sweeping: entries written without the hook
 * ────────────────────────────────────────────────────────────────────────── */

/** The fields an entry needs to be indexed, as `org_audit_log` stores them. */
const SWEEP_FIELDS = "id,organization,event_type,occurred_at,actor_name,visibility,summary,payload";

/**
 * Which entries still need a chunk, newest first, at most `cap` of them.
 *
 * Newest first because a capped sweep should spend its budget on what Ask is
 * most likely to be asked about; the rest is picked up by the next sweep or by
 * `backfill:ledger-embeddings`. Pure.
 */
export function pickUnindexed<T extends { id: string; occurred_at?: string | null }>(
  entries: readonly T[],
  indexedIds: Iterable<string>,
  cap: number = Infinity
): { todo: T[]; deferred: number } {
  const indexed = new Set([...indexedIds].map(String));
  const missing = entries
    .filter((e) => e.id && !indexed.has(String(e.id)))
    .sort((a, b) => String(b.occurred_at ?? "").localeCompare(String(a.occurred_at ?? "")));
  const n = Math.max(0, cap);
  return { todo: missing.slice(0, n), deferred: Math.max(0, missing.length - n) };
}

/**
 * Which entries' chunks are current: the chunk exists and its `content_hash`
 * is the hash of the entry's text today. Pure. An entry whose text changed
 * (because `embeddableLedgerText` did) is not current, so the sweep and the
 * backfill re-embed it rather than leave a stale vector behind.
 */
export function currentChunkIds(
  entries: readonly IndexableEntry[],
  chunks: readonly { entry: unknown; content_hash?: string | null }[]
): Set<string> {
  const hashOf = new Map(chunks.map((c) => [String(c.entry), c.content_hash ?? null]));
  const current = new Set<string>();
  for (const e of entries) {
    const stored = hashOf.get(String(e.id));
    if (stored && stored === ledgerContentHash(embeddableLedgerText(e))) current.add(String(e.id));
  }
  return current;
}

/**
 * The entries in `orgIds` (or every org, when null) with no chunk, or a chunk
 * of text that has since changed. Two reads, whatever the count.
 */
export async function findUnindexedLedgerEntries(
  orgIds: readonly string[] | null
): Promise<{ total: number; indexed: number; stale: number; missing: IndexableEntry[] }> {
  const filter = orgIds ? { organization: { _in: [...orgIds] } } : {};
  const entries: IndexableEntry[] =
    (await dxFetch(`/items/org_audit_log?filter=${q(filter)}&fields=${SWEEP_FIELDS}&limit=-1`))?.data ?? [];
  const chunks: { entry: unknown; content_hash?: string | null }[] =
    (await dxFetch(`/items/ai_ledger_chunks?filter=${q(filter)}&fields=entry,content_hash&limit=-1`))?.data ?? [];
  const current = currentChunkIds(entries, chunks);
  const chunked = new Set(chunks.map((c) => String(c.entry)));
  const missing = pickUnindexed(entries, current).todo;
  return {
    total: entries.length,
    indexed: current.size,
    stale: missing.filter((e) => chunked.has(String(e.id))).length,
    missing,
  };
}

export type IndexCounts = Record<IndexResult, number>;

/**
 * Index a list of entries one by one, counting outcomes. An entry that throws
 * counts as `failed` and the sweep moves on. With `budgetMs`, no new entry is
 * started once the budget is spent; the rest count as `deferred`.
 *
 * `index` is injectable so the loop can be tested without a network.
 */
export async function indexLedgerEntries(
  entries: readonly IndexableEntry[],
  opts: {
    budgetMs?: number;
    index?: (e: IndexableEntry) => Promise<IndexResult>;
    onResult?: (e: IndexableEntry, result: IndexResult, err?: unknown) => void;
    now?: () => number;
  } = {}
): Promise<{ counts: IndexCounts; deferred: number }> {
  const index = opts.index ?? indexLedgerEntry;
  const now = opts.now ?? Date.now;
  const started = now();
  const counts: IndexCounts = { indexed: 0, unchanged: 0, skipped: 0, failed: 0 };
  let done = 0;
  for (const e of entries) {
    if (opts.budgetMs !== undefined && now() - started >= opts.budgetMs) break;
    let result: IndexResult;
    let error: unknown;
    try {
      result = await index(e);
    } catch (err) {
      result = "failed";
      error = err;
    }
    counts[result] += 1;
    done += 1;
    opts.onResult?.(e, result, error);
  }
  return { counts, deferred: entries.length - done };
}

/** How many entries one reset may embed, and how long it may spend doing it. */
export const SWEEP_CAP = 50;
export const SWEEP_BUDGET_MS = 20_000;

export interface SweepResult {
  readonly ran: boolean;
  readonly counts: IndexCounts;
  readonly deferred: number;
  readonly error?: string;
}

/**
 * Index whatever in `orgIds` has no current chunk — bounded, and incapable of
 * throwing. For writers that put rows in `org_audit_log` without
 * `writeAuditEntry` (the demo seed), so Ask can find them without a manual
 * backfill. Idempotent on `content_hash`: only entries with no chunk, or a
 * chunk of older text, are embedded.
 *
 * A no-op when RAG is not configured. An embedding outage costs the sweep its
 * chunks, never its caller; the next sweep or the backfill picks them up.
 */
export async function indexUnindexedLedgerEntriesSafely(
  orgIds: readonly string[],
  opts: { cap?: number; budgetMs?: number } = {}
): Promise<SweepResult> {
  const empty: IndexCounts = { indexed: 0, unchanged: 0, skipped: 0, failed: 0 };
  if (!isRagConfigured() || !orgIds.length) return { ran: false, counts: empty, deferred: 0 };
  const budgetMs = opts.budgetMs ?? SWEEP_BUDGET_MS;
  const sweep = async (): Promise<SweepResult> => {
    const { missing } = await findUnindexedLedgerEntries(orgIds);
    const { todo, deferred: overCap } = pickUnindexed(missing, [], opts.cap ?? SWEEP_CAP);
    const { counts, deferred } = await indexLedgerEntries(todo, { budgetMs });
    return { ran: true, counts, deferred: overCap + deferred };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The per-entry budget stops new work; this stops one hung request from
    // holding the caller past it.
    return await Promise.race<SweepResult>([
      sweep(),
      new Promise<SweepResult>((resolve) => {
        timer = setTimeout(
          () => resolve({ ran: true, counts: empty, deferred: 0, error: "timed out" }),
          budgetMs + INDEX_BUDGET_MS
        );
      }),
    ]);
  } catch (err: any) {
    console.warn("[ledger-index] sweep failed (the entries themselves are safe):", err?.message || err);
    return { ran: true, counts: empty, deferred: 0, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
