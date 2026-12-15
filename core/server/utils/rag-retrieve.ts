// Doc/bylaw RAG retrieval — the read side of the index built by rag-ingest.ts.
// Embeds the user's question, scores it against the org's ai_doc_chunks with
// brute-force cosine (fine at HOA scale; pgvector is the deferred upgrade), and
// returns a citations block to inject into the chat system prompt when a strong
// match exists. The query embedding is metered into the org wallet as an `embed`
// debit (negligible — one short query).
//
// Server-only (called from the Nitro chat route). Reads ai_doc_chunks over REST
// so it stays decoupled from the generated Directus Schema types (the collection
// is created out-of-band by create-ai-rag-collections.ts).

import { embed, cosineSimilarity, VOYAGE_MODEL } from "./voyage";

/** How many top passages to inject, and the cosine floor below which we inject none. */
const TOP_K = 8;
const RAG_MIN_SCORE = 0.45;
/** Upper bound on chunks scanned per query (brute-force cosine in JS). */
const MAX_SCAN = 1000;

/** Who a chunk is for. A chunk with no audience (every row before the field existed) is for owners. */
export type RagAudience = "owners" | "board";

/** Fails closed: anything that is not exactly `owners` (or missing) is treated as board. */
function chunkAudience(value: unknown): RagAudience {
  return value == null || value === "owners" ? "owners" : "board";
}

/**
 * Until the Phase 2 schema adds `ai_doc_chunks.audience`, an owner's narrowed
 * read is refused by Directus. The first refusal is remembered for a few
 * minutes, so later owner questions go straight to the fallback (one read, no
 * probe); after that the narrowed read is tried again, so applying the schema
 * needs no restart. The fallback leaves out every financial-report chunk, so a
 * stale memory can only hide reports from owners, never show them a board one.
 */
const AUDIENCE_RETRY_MS = 5 * 60 * 1000;
let audienceMissingUntil = 0;

function audienceFieldMissing(): boolean {
  return Date.now() < audienceMissingUntil;
}

function noteAudienceFieldMissing(): void {
  audienceMissingUntil = Date.now() + AUDIENCE_RETRY_MS;
}

/** For tests: forget the remembered refusal. */
export function resetRagAudienceMemo(): void {
  audienceMissingUntil = 0;
}

function withoutReports(filter: Record<string, unknown>) {
  return { _and: [filter, { source_collection: { _neq: "hoa_financial_reports" } }] };
}

interface ChunkRow {
  source_collection?: string | null;
  source_id?: string | null;
  audience?: string | null;
  source_title?: string | null;
  section?: string | null;
  chunk_text?: string | null;
  embedding?: number[] | null;
}

const SOURCES = ["hoa_financial_reports", "hoa_governance", "hoa_documents"] as const;
const sourceKey = (collection: unknown, id: unknown) => `${collection}:${id}`;

/**
 * Of the sources these passages came from, the ones this reader may be quoted
 * now: published, and a report only to its audience. A chunk is a copy made
 * when its source was last indexed, and indexing never throws, so a source
 * unpublished, or a report closed to owners, while it failed keeps its old
 * chunks. The source decides. One request for all of them; if it fails, none.
 */
async function sourcesOpenNow(orgId: string, rows: readonly ChunkRow[], narrowed: boolean): Promise<Set<string>> {
  const specs: Record<string, { collection: string; filter: Record<string, unknown>; fields: string[]; limit: number }> = {};
  for (const collection of SOURCES) {
    const ids = [...new Set(rows.filter((r) => r.source_collection === collection && r.source_id).map((r) => String(r.source_id)))];
    if (!ids.length) continue;
    specs[collection] = {
      collection,
      filter: { _and: [{ organization: { _eq: orgId } }, { id: { _in: ids } }] },
      fields: collection === "hoa_financial_reports" ? ["id", "status", "audience"] : ["id", "status"],
      limit: -1,
    };
  }
  const open = new Set<string>();
  if (!Object.keys(specs).length) return open;
  try {
    const read = (await readItemsBatch(specs)) as Record<string, Array<{ id: string; status?: string | null; audience?: string | null }>>;
    for (const [collection, sources] of Object.entries(read)) {
      for (const s of sources ?? []) {
        const closed = narrowed && collection === "hoa_financial_reports" && chunkAudience(s.audience) !== "owners";
        if (s.status === "published" && !closed) open.add(sourceKey(collection, s.id));
      }
    }
  } catch (err: any) {
    console.warn("[rag] could not check the sources; quoting none of them:", err?.message || err);
  }
  return open;
}

export interface RagRetrieval {
  /** The citations block to append to the system prompt, or null when no strong match. */
  block: string | null;
  /** The best cosine score seen (for logging / threshold tuning). */
  topScore: number;
}

/**
 * Retrieve the top governing-document passages for `query` in `orgId`. Always
 * embeds + charges the query (the cost is incurred regardless of match); returns
 * a non-null `block` only when the best match clears RAG_MIN_SCORE.
 *
 * `tiers` is what the caller may read (the ledger's `visibleTiersFor`). Owners
 * pass `["owners"]` and never receive a `board` chunk: the filter runs in the
 * query AND again on the rows. Every reader's passages are then checked against
 * their sources as they are now (`sourcesOpenNow`). The default is owners-only,
 * so a caller that forgets the argument fails closed.
 */
export async function retrieveRagContext(
  orgId: string,
  query: string,
  userId: string | null,
  tiers: readonly RagAudience[] = ["owners"]
): Promise<RagRetrieval> {
  const url = process.env.DIRECTUS_URL;
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  if (!url || !token) return { block: null, topScore: 0 };

  // Embed the question, then meter it (best-effort — never block the answer).
  const { vectors, tokens } = await embed([query], "query");
  if (tokens > 0) {
    try {
      await chargeForEmbedding({ orgId, userId, tokens, model: VOYAGE_MODEL });
    } catch (err: any) {
      console.warn("[rag] query-embed charge failed:", err?.message || err);
    }
  }
  const qv = vectors[0];
  if (!qv) return { block: null, topScore: 0 };

  // Pull the org's chunks and score them in-process.
  // Staff and board read both tiers, so they send no audience filter (and need
  // no audience column). Everyone else is narrowed in the query: rows without
  // an audience are owners', which is what every pre-existing chunk is.
  const sawBoard = tiers.includes("board");
  const sawOwners = tiers.includes("owners");
  if (!sawBoard && !sawOwners) return { block: null, topScore: 0 };
  const narrowed = !sawBoard;
  const get = (filter: unknown, fields: string) =>
    fetch(
      `${url}/items/ai_doc_chunks?filter=${encodeURIComponent(JSON.stringify(filter))}&fields=${encodeURIComponent(fields)}&limit=${MAX_SCAN}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
  const base = "source_collection,source_id,source_title,section,chunk_text,embedding";
  const org = { organization: { _eq: orgId } };
  let res: Response;
  if (!narrowed) {
    res = await get(org, base);
  } else if (audienceFieldMissing()) {
    res = await get(withoutReports(org), base);
  } else {
    res = await get({ _and: [org, { _or: [{ audience: { _eq: "owners" } }, { audience: { _null: true } }] }] }, `${base},audience`);
    // Before `ai_doc_chunks.audience` exists (schema not yet applied) the
    // narrowed query is refused. Owners keep their governance and document
    // passages; every financial-report chunk is left out, whatever its tier.
    if (!res.ok) {
      noteAudienceFieldMissing();
      res = await get(withoutReports(org), base);
    }
  }
  if (!res.ok) return { block: null, topScore: 0 };
  const rows = (((await res.json()) as { data?: ChunkRow[] })?.data ?? []).filter((r) => Array.isArray(r.embedding))
    // Belt and braces: the query already narrowed, but a tier decision should not rest on one layer.
    .filter((r) => (narrowed ? chunkAudience(r.audience) === "owners" : true));
  if (!rows.length) return { block: null, topScore: 0 };

  const ranked = rows
    .map((r) => ({ r, score: cosineSimilarity(qv, r.embedding as number[]) }))
    .sort((a, b) => b.score - a.score);
  // Checked before the top few are taken, so a source left out does not use up their places.
  const matched = ranked.filter((s) => s.score >= RAG_MIN_SCORE);
  const open = await sourcesOpenNow(orgId, matched.map((s) => s.r), narrowed);
  const scored = matched.filter((s) => open.has(sourceKey(s.r.source_collection, s.r.source_id)));
  // With nothing matched, the near miss is still worth logging; a source left out is not.
  const topScore = (matched.length ? scored : ranked)[0]?.score ?? 0;
  const top = scored.slice(0, TOP_K);
  if (!top.length) return { block: null, topScore };

  const passages = top.map((s, i) => {
    const title = s.r.source_title || "Document";
    const cite = s.r.section ? `${title} §${s.r.section}` : title;
    return `[${i + 1}] ${cite}\n${String(s.r.chunk_text ?? "").trim()}`;
  });
  const block = [
    "Relevant passages from this association's governing documents and published",
    "financial reports. Use them to",
    "answer the user's question, and CITE the source inline as [Title §section].",
    "If the answer isn't in these passages, say so rather than inventing it.",
    "",
    ...passages,
  ].join("\n");
  return { block, topScore };
}
