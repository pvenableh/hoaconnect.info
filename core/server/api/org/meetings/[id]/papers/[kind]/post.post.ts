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
 *      A signature on the minutes is withdrawn when what they print changed (docs/spec-meeting-papers.md).
 *   2. rewrites the plain-text mirror on hoa_meetings.agenda / .minutes, so the
 *      reminder email, the AI's grounding and anything else reading those keep working.
 *   3. draws the PDF and stores it as a meeting file marked `record-meeting`,
 *      named by `pdf_file`; a repost replaces the file's bytes in place (same id, so an emailed link still opens it). A PDF that cannot be
 *      drawn or stored is logged and does not undo the post (`pdf: false`; the
 *      PDF route draws from the posted blocks when no file is stored).
 *   4. when `send` is true, tells the meeting's audience (bell, push, and email
 *      with the PDF linked; docs/plan-meeting-papers.md §7, meeting-paper-send.ts).
 *      One send per posted version: the same blocks posted again claim the same
 *      keys and send nothing. `sent_at` and `sent_count` (the emails sent) are
 *      stamped. A failed send is reported in `notice` and never undoes the post.
 * `dryRun` writes nothing and says what posting would do, with `recipients`: the
 * people an email would really reach, with or without an account (their own choices applied, those already
 * told this version left out; none in a demo community), and `notified` for the bell.
 */
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { paperIsEmpty } from "#core/shared/meetings/paper/blocks";
import { paperToPlainText } from "#core/shared/meetings/paper/plain-text";
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import { meetingByIdSpec } from "#core/server/utils/meeting-audience";
import { requireMeetingsWork } from "#core/server/utils/meeting-access";
import { alreadyToldUsers, memberClaim, paperVersionKey, planPaperSend, sendPaperNotice } from "#core/server/utils/meeting-paper-send";
import { reconcileSignature } from "#core/server/utils/minutes-signature";
import { reminderSchema } from "#core/server/utils/reminders";
import { PAPER_PDF_MEETING_FIELDS, paperOrgSpec, storePaperPdf } from "#core/server/utils/meeting-paper-file";
import { PAPER_FIELDS, PAPERS, paperForWork, paperKindParam, pdfFileIdOf, readPaper, sameInstant, staleError, stampOf } from "#core/server/utils/meeting-papers";

const body = z.object({ dryRun: z.boolean().optional(), send: z.boolean().optional(), date_updated: z.string().max(40).nullable().optional() });
const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const meetingId = String(getRouterParam(event, "id") || "");
  const kind = paperKindParam(event);
  const read = await readBeforeGate(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, PAPER_PDF_MEETING_FIELDS),
    org: paperOrgSpec(orgId),
  });
  await requireMeetingsWork(event, orgId);
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the request." });

  const rows = await read.rows();
  const meeting = rows.meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  if (meeting.is_published !== true) throw createError({ statusCode: 409, message: "Publish the meeting before posting its agenda or minutes." });

  const row = await readPaper(orgId, meetingId, kind, false);
  if (!row) throw createError({ statusCode: 404, message: "Write it first: there is nothing to post." });
  if (parsed.data.date_updated && !sameInstant(stampOf(row), parsed.data.date_updated)) throw staleError(row);
  const paper = paperForWork(row);
  if (paperIsEmpty(paper.blocks)) throw createError({ statusCode: 400, message: "It is empty: there is nothing to post." });

  const revising = row.posted_blocks != null;
  if (parsed.data.dryRun) {
    const plan = await planPaperSend(orgId, meeting);
    const logged = await reminderSchema(getTypedDirectus() as never);
    // Claims are per person for the whole audience, so a person told by any channel is not told again.
    const told = logged ? await alreadyToldUsers(String(row.id), paperVersionKey(kind, paper.blocks), [...plan.audience, ...plan.addresses.map((a) => memberClaim(a.id))]) : new Set<string>();
    const emailNew = plan.emailTo.filter((u) => !told.has(u)).length + plan.addresses.filter((a) => !told.has(memberClaim(a.id))).length;
    const bellNew = plan.bellTo.filter((u) => !told.has(u)).length;
    return {
      dryRun: true,
      kind,
      revising,
      blockCount: paper.blocks.length,
      /** People an email would reach (0 in a demo community). */
      recipients: logged ? emailNew : 0,
      /** People who would get the bell and push (their notification choices respected); 0 when nothing can be sent. */
      notified: logged ? bellNew : 0,
      alreadyTold: told.size,
      demo: plan.demo,
      audience: String(meeting.target_audience || "all"),
      /** Without the reminder log nothing is emailed: a second click could not be stopped. */
      emailBlocked: logged ? null : ("no-log" as const),
    };
  }

  const now = new Date().toISOString();
  const userId = (session.user as { id?: string } | undefined)?.id ?? null;
  const directus = getTypedDirectus();
  const saved = (await directus.request(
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
  )) as Record<string, unknown>;

  // The mirror: the paper as plain lines on the meeting.
  await directus.request((sdk as any).updateItem("hoa_meetings", meetingId, { [kind]: paperToPlainText(paper.blocks) || null }));

  // The PDF, drawn from what was just posted. Its failure is logged inside and never undoes the post.
  const after = { ...row, ...saved };
  // Reposting changes what the minutes print (the revised date at least, and the approval is gone): a signature
  // for the earlier version is withdrawn, compared by hash. Nobody is told.
  if (kind === "minutes" && revising) {
    await reconcileSignature(
      { orgId, paperId: String(row.id), meeting, org: rows.org?.[0], kind, status: "posted", blocks: paper.blocks, postedAt: after.posted_at, revisedAt: after.revised_at, approvedAt: null },
      { withdraw: true }
    );
  }
  const pdfId = await storePaperPdf({
    orgId,
    userId: userId ?? "",
    paperId: String(row.id),
    oldFileId: pdfFileIdOf(row),
    meeting,
    org: rows.org?.[0],
    kind,
    status: "posted",
    blocks: paper.blocks,
    postedAt: after.posted_at,
    revisedAt: after.revised_at,
  });
  if (pdfId) after.pdf_file = pdfId;
  // Step 4: tell the audience, once per posted version. Never throws; what happened is returned.
  let notice: Awaited<ReturnType<typeof sendPaperNotice>> | { error: true } | null = null;
  if (parsed.data.send === true) {
    try {
      const result = await sendPaperNotice({
        orgId,
        paperId: String(row.id),
        meeting,
        org: rows.org?.[0],
        kind,
        status: "posted",
        blocks: paper.blocks,
        pdfFileId: pdfFileIdOf(after),
        revised: revising,
        plan: await planPaperSend(orgId, meeting),
      });
      notice = result;
      if (result.told > 0) {
        const stamp = { sent_at: new Date().toISOString(), sent_count: result.email };
        await directus.request((sdk as any).updateItem(PAPERS, row.id, stamp, { fields: [...PAPER_FIELDS] })).then((r: any) => Object.assign(after, stamp, r ?? {})).catch((e: any) => console.warn("[meeting-papers] send not stamped:", e?.message));
      }
    } catch (e: any) {
      console.error("[meeting-papers] notice failed:", e?.message ?? e);
      notice = { error: true };
    }
  }
  return { dryRun: false, kind, pdf: pdfId != null, paper: paperForWork(after), notice };
});
