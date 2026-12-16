/**
 * POST /api/org/meetings/[id]/papers/minutes/sign — { orgId, signedName, seen }:
 * sign approved minutes with a typed name (docs/spec-meeting-papers.md, "Signing the minutes"),
 * the way forms are signed (org/forms/sign.post.ts).
 *
 * Who: whoever may approve them (`mayApproveMinutes`: an admin or a current board seat), and the meeting must
 * be visible to them. The plan must include forms to sign (`formsGate`, 402 with the upgrade sentence).
 * Only approved minutes can be signed; signing is not approving.
 *
 * The server sets everything but the name: the time, IP, browser, community, signer and role. The role is
 * the person's current board position as the app labels it ("Secretary"), "Board member" for a seat with no
 * position, "Administrator" for someone with no seat. It is never read from the request.
 *
 * `seen` is the token the minutes read gave (`sign_seen`): the hash of everything the signer was shown, the
 * blocks, the meeting's facts, attendance, quorum and approval. If any of it changed since they opened it,
 * it is a 409 and nothing is signed.
 *
 * One standing signature per set of minutes (`active_key` is the paper's id, a unique key). A second signer
 * is told who signed and when; the same person signing again changes nothing and answers ok. A signature
 * left over from an earlier version is withdrawn first. Afterwards the stored PDF is drawn again in place.
 */
import { z } from "zod";
import { formsGate, formsGateMessage } from "#core/shared/billing/forms-plan";
import { cleanSignedName } from "#core/shared/home/forms";
import { signatureLine, signatureView, signerRole, signedDay } from "#core/shared/meetings/paper/signature";
import { orgTimeZone } from "#core/shared/org-timezone";
import { mayApproveMinutes, meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";
import { PAPER_PDF_MEETING_FIELDS, paperOrgSpec, storePaperPdf } from "#core/server/utils/meeting-paper-file";
import { pdfFileIdOf, readPaper, storedBlocks } from "#core/server/utils/meeting-papers";
import { createSignature, isNotUnique, minutesRecord, readStandingSignature, signerIdOf, withdrawSignature } from "#core/server/utils/minutes-signature";
import { formsGateSpec, getFormsGate } from "#core/server/utils/forms-gate";

const body = z.object({ signedName: z.unknown(), seen: z.string().max(100).nullable().optional() });

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = String(raw?.orgId || "");
  const meetingId = String(getRouterParam(event, "id") || "");
  if (!orgId || !meetingId) throw createError({ statusCode: 400, message: "id and orgId are required" });
  if (String(getRouterParam(event, "kind") || "") !== "minutes") throw createError({ statusCode: 400, message: "Only minutes are signed." });
  const parsed = body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the request." });
  const signedName = cleanSignedName(parsed.data.signedName);
  if (!signedName) throw createError({ statusCode: 400, message: "Type your full name to sign." });

  const { context, viewer, rows } = await readMeetingCaller(event, orgId, {
    meeting: meetingByIdSpec(orgId, meetingId, PAPER_PDF_MEETING_FIELDS),
    org: paperOrgSpec(orgId),
    plan: formsGateSpec(orgId),
  });
  if (!mayApproveMinutes(context, viewer)) throw createError({ statusCode: 403, message: "Only an admin or a board member can sign minutes." });
  const meeting = requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  const org = rows.org?.[0];
  const gate = rows.plan?.[0] ? formsGate(rows.plan[0]) : await getFormsGate(orgId);
  if (!gate.allowed) {
    throw createError({ statusCode: 402, statusMessage: formsGateMessage(gate.reason), message: formsGateMessage(gate.reason), data: { code: "forms_plan", reason: gate.reason } });
  }

  const row = await readPaper(orgId, meetingId, "minutes", false);
  if (!row || row.posted_blocks == null || row.status !== "approved") {
    throw createError({ statusCode: 409, message: "Only approved minutes can be signed. Approve them first." });
  }
  const session = await getUserSession(event);
  const userId = String((session?.user as { id?: unknown } | undefined)?.id ?? "");
  const tz = orgTimeZone(org);
  const paperId = String(row.id);
  const src = {
    orgId,
    meeting,
    org,
    kind: "minutes" as const,
    status: "approved" as const,
    blocks: storedBlocks(row.posted_blocks),
    postedAt: row.posted_at,
    revisedAt: row.revised_at,
    approvedAt: row.approved_at,
  };
  const { record, hash } = minutesRecord(src);

  const told = (who: Record<string, any>) => `${who.signed_name} signed these minutes on ${signedDay(String(who.signed_at), tz)}.`;
  let standing = await readStandingSignature(paperId, true);
  if (standing && standing.content_hash !== hash) {
    // Left over from an earlier version: it no longer stands, so it makes way.
    await withdrawSignature(String(standing.id));
    standing = null;
  }
  if (standing) {
    if (signerIdOf(standing) === userId) return { ok: true, already: true, signature: signatureView(standing as never, tz) };
    throw createError({ statusCode: 409, message: told(standing) });
  }
  if (parsed.data.seen !== hash) {
    throw createError({ statusCode: 409, message: "These minutes were changed since you opened them. Open them again and read the new version before signing." });
  }

  const position = await getBoardPosition(event, orgId);
  const title = signerRole({ position, board: context.hats?.board === true, admin: context.hats?.admin === true });
  let signed: Record<string, any>;
  try {
    signed = await createSignature({
      organization: orgId,
      paper: paperId,
      signedBy: userId,
      signedName,
      signedTitle: title,
      hash,
      record,
      ip: getRequestIP(event, { xForwardedFor: true }) || null,
      userAgent: (getRequestHeader(event, "user-agent") || "").slice(0, 500) || null,
    });
  } catch (e: any) {
    // The unique index caught a second signer that raced the first.
    if (!isNotUnique(e)) throw e;
    const winner = await readStandingSignature(paperId, true);
    if (winner && signerIdOf(winner) === userId) return { ok: true, already: true, signature: signatureView(winner as never, tz) };
    throw createError({ statusCode: 409, message: winner ? told(winner) : "Someone else signed these minutes just now." });
  }

  // The stored PDF now shows the signature in place of the blank lines. Best-effort: the signature stands either way.
  const view = signatureView(signed as never, tz);
  const pdfId = await storePaperPdf({ ...src, signature: { line: signatureLine({ name: view.name, title: view.title, at: view.at }, tz) }, paperId, userId, oldFileId: pdfFileIdOf(row) });
  return { ok: true, already: false, pdf: pdfId != null, signature: view };
});
