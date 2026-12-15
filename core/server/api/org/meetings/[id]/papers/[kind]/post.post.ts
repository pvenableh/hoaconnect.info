/**
 * POST /api/org/meetings/[id]/papers/[kind]/post — { orgId, dryRun?, date_updated? }:
 * post the agenda or minutes (docs/plan-meeting-papers.md §5, §8).
 *
 * Gate: requireMeetingsWork (writing and posting are one grant). The meeting
 * must be published, the paper must have something in it, and when the editor
 * sends the `date_updated` it last read, a newer save is a 409 (post what you saw).
 *
 * Posting, in order:
 *   1. freezes the working blocks as `posted_blocks` (status posted; the first
 *      post stamps posted_at, a repost stamps revised_at and, for minutes,
 *      withdraws an earlier approval, since what was approved changed);
 *   2. rewrites the plain-text mirror on hoa_meetings.agenda / .minutes, so the
 *      reminder email, the AI's grounding and anything else reading those keep working.
 * MP.5 adds step 3 (the PDF stored as a meeting file) and MP.6 step 4 (the email
 * to the meeting's audience, with its dryRun count); the marked places below.
 * `dryRun` writes nothing and says what posting would do.
 */
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { paperIsEmpty } from "#core/shared/meetings/paper/blocks";
import { paperToPlainText } from "#core/shared/meetings/paper/plain-text";
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import { meetingByIdSpec } from "#core/server/utils/meeting-audience";
import { requireMeetingsWork } from "#core/server/utils/meeting-access";
import { PAPER_FIELDS, PAPERS, paperForWork, paperKindParam, readPaper, sameInstant, staleError, stampOf } from "#core/server/utils/meeting-papers";

const body = z.object({ dryRun: z.boolean().optional(), date_updated: z.string().max(40).nullable().optional() });
const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const meetingId = String(getRouterParam(event, "id") || "");
  const kind = paperKindParam(event);
  const read = await readBeforeGate(event, orgId, { meeting: meetingByIdSpec(orgId, meetingId) });
  await requireMeetingsWork(event, orgId);
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the request." });

  const meeting = (await read.rows()).meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  if (meeting.is_published !== true) throw createError({ statusCode: 409, message: "Publish the meeting before posting its agenda or minutes." });

  const row = await readPaper(orgId, meetingId, kind, false);
  if (!row) throw createError({ statusCode: 404, message: "Write it first: there is nothing to post." });
  if (parsed.data.date_updated && !sameInstant(stampOf(row), parsed.data.date_updated)) throw staleError(row);
  const paper = paperForWork(row);
  if (paperIsEmpty(paper.blocks)) throw createError({ statusCode: 400, message: "It is empty: there is nothing to post." });

  const revising = row.posted_blocks != null;
  if (parsed.data.dryRun) {
    // MP.6: also the count of people the email would reach.
    return { dryRun: true, kind, revising, blockCount: paper.blocks.length, recipients: null as number | null };
  }

  const now = new Date().toISOString();
  const userId = (session.user as { id?: string } | undefined)?.id ?? null;
  const directus = getTypedDirectus();
  const saved = await directus.request(
    (sdk as any).updateItem(
      PAPERS,
      row.id,
      {
        posted_blocks: paper.blocks,
        status: "posted",
        posted_at: row.posted_at ?? now,
        posted_by: userId,
        revised_at: revising ? now : null,
        approved_at: null,
        approved_at_meeting: null,
      },
      { fields: [...PAPER_FIELDS] }
    )
  );

  // The mirror: the paper as plain lines on the meeting.
  await directus.request((sdk as any).updateItem("hoa_meetings", meetingId, { [kind]: paperToPlainText(paper.blocks) || null }));

  // MP.5: draw the PDF and store it as a meeting file (`record-meeting`), set `pdf_file`.
  // MP.6: when asked to send and not yet sent for this version, email the audience; stamp `sent_at`, `sent_count`.
  return { dryRun: false, kind, paper: paperForWork({ ...row, ...saved }) };
});
