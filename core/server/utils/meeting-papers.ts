/**
 * Meeting papers on the server (docs/plan-meeting-papers.md §8): the reads and
 * shapes the four routes under /api/org/meetings/[id]/papers share.
 *
 * hoa_meeting_papers gets no Directus policy for anyone: every read and write
 * is a route with the app's token behind a gate. A member's answer is built
 * from `posted_blocks` alone (paperForMember); the working copy never leaves
 * for them, and neither does the fact that one exists.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { PAPER_KINDS, normalizeBlocks, PaperLimitError, type PaperBlock, type PaperKind } from "#core/shared/meetings/paper/blocks";
import type { MeetingPaperMember, MeetingPaperWork } from "#core/shared/meetings/paper/api";

export const PAPERS = "hoa_meeting_papers";

export const PAPER_FIELDS = [
  "id", "meeting", "organization", "kind", "status", "blocks", "posted_blocks", "posted_at", "posted_by", "revised_at",
  "approved_at", "approved_at_meeting", "pdf_file", "sent_at", "sent_count", "date_created", "date_updated",
] as const;

export type PaperRow = Record<string, any>;

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

/** The stored PDF's file id (a relation reads back as an id or as { id }). */
export const pdfFileIdOf = (row: PaperRow | null | undefined): string | null => idOf(row?.pdf_file);

/** The `kind` route param, or 400. */
export function paperKindParam(event: H3Event): PaperKind {
  const kind = String(getRouterParam(event, "kind") || "");
  if (!(PAPER_KINDS as readonly string[]).includes(kind)) throw createError({ statusCode: 400, message: "kind must be agenda or minutes" });
  return kind as PaperKind;
}

/** hoa_meeting_papers.paper_key: one paper of each kind per meeting, enforced by a unique field. */
export const paperKey = (meetingId: string, kind: PaperKind) => `${meetingId}:${kind}`;

/**
 * The paper row, or null. `lenient` reads for a page that must not break
 * before the collection exists (its schema is applied apart from the code):
 * any failure reads as no paper. A write reads strictly and says so.
 */
export async function readPaper(orgId: string, meetingId: string, kind: PaperKind, lenient: boolean): Promise<PaperRow | null> {
  try {
    const rows = (await getTypedDirectus().request(
      readItems(PAPERS as never, {
        filter: { organization: { _eq: orgId }, meeting: { _eq: meetingId }, kind: { _eq: kind } },
        fields: [...PAPER_FIELDS],
        limit: 1,
      } as never)
    )) as PaperRow[];
    return rows?.[0] ?? null;
  } catch (e) {
    if (lenient) return null;
    console.error("[meeting-papers] read failed:", e);
    throw createError({ statusCode: 503, message: "Meeting agendas and minutes are not available yet." });
  }
}

/** Blocks from a body, or 400 naming the limit that was broken. */
export function blocksFromBody(raw: unknown): PaperBlock[] {
  if (!Array.isArray(raw)) throw createError({ statusCode: 400, message: "blocks must be a list" });
  try {
    return normalizeBlocks(raw);
  } catch (e) {
    if (e instanceof PaperLimitError) throw createError({ statusCode: 400, message: e.message });
    throw e;
  }
}

const stored = (v: unknown): PaperBlock[] => normalizeBlocks(typeof v === "string" ? safeJson(v) : v, { newId: () => "x" + Math.random().toString(36).slice(2, 10) });
/** A row's `blocks` or `posted_blocks` as valid blocks (stored as JSON; a string is parsed). */
export const storedBlocks = stored;
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Two timestamps name the same instant (Directus and the client may print it differently). */
export function sameInstant(a: unknown, b: unknown): boolean {
  const x = a ? new Date(String(a)).getTime() : NaN;
  const y = b ? new Date(String(b)).getTime() : NaN;
  return Number.isFinite(x) && x === y;
}

/** The save guard's value: when the row last changed. */
export const stampOf = (row: PaperRow): string | null => row.date_updated ?? row.date_created ?? null;

/** The shape whoever works meetings gets. */
export function paperForWork(row: PaperRow): MeetingPaperWork {
  const blocks = stored(row.blocks);
  const posted = row.posted_blocks == null ? null : stored(row.posted_blocks);
  return {
    id: String(row.id),
    status: row.status ?? "draft",
    blocks,
    posted_blocks: posted,
    posted_at: row.posted_at ?? null,
    revised_at: row.revised_at ?? null,
    approved_at: row.approved_at ?? null,
    approved_at_meeting: idOf(row.approved_at_meeting),
    date_updated: stampOf(row),
    has_changes: posted != null && !same(blocks, posted),
  };
}

/** The shape everyone else gets: the posted version, or null when there is none. Never `blocks`. */
export function paperForMember(row: PaperRow | null): MeetingPaperMember | null {
  if (!row || row.posted_blocks == null || (row.status !== "posted" && row.status !== "approved")) return null;
  return {
    status: row.status,
    blocks: stored(row.posted_blocks),
    posted_at: row.posted_at ?? null,
    revised_at: row.revised_at ?? null,
    approved_at: row.status === "approved" ? (row.approved_at ?? null) : null,
  };
}

/** 409 for a save made against a copy that is no longer the latest. */
export function staleError(row: PaperRow) {
  return createError({
    statusCode: 409,
    message: "Someone else changed this just now. Reload to see their changes.",
    data: { date_updated: stampOf(row) },
  });
}
