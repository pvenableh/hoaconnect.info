/**
 * GET /api/org/meetings/mine?orgId= — the published meetings of the community
 * that reach the caller (docs/spec-meeting-audience.md), newest first, with
 * what the member meetings page, the feed and the home's Up next show.
 *
 * A meeting whose audience does not include the caller is left out, as an
 * unpublished one is; a board seat and whoever works meetings get every
 * published meeting. The caller's role context and the meetings are ONE
 * Directus request, and the audience is applied before anything is returned.
 *
 * `&with=presentations` (the member meetings page) adds each meeting's decks,
 * `presentations: [{ id, title, status, slideCount }]`, read in the same
 * batch (docs/spec-meeting-presentations.md): a member gets a deck under a
 * meeting only when that meeting opens it to them (meetingDecksFor); whoever
 * works meetings gets every deck on it, drafts included. The feed and home do
 * not ask, and pay nothing for it.
 *
 * `&with=attachments` adds each meeting's files, `attachments: [{ id, type,
 * filename, filesize, isImage, url }]`, on the same meetings read. Every
 * meeting returned here is one whose files the asset proxy opens to the
 * caller (meetingFileOpenTo is meetingVisibleTo), and `url` is that proxy,
 * never a bare Directus URL. `with` takes both, comma-separated.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { memberMeetingOut, publishedMeetingsSpec, readMeetingCaller, visibleMeetings } from "#core/server/utils/meeting-audience";
import { getPresentationHats, memberDeckRows, memberMeetingDeckSpecs, slideCountsOf } from "#core/server/utils/presentation-access";
import { meetingDecksFor } from "#core/shared/presentations/meeting-decks";
import { MEETING_ATTACHMENT_FIELDS, meetingAttachmentOut, type MeetingAttachment } from "#core/shared/meetings/files";

const ATTACHMENT_FIELDS = MEETING_ATTACHMENT_FIELDS.map((f) => `attachments.${f}`);

/** A meeting's attachment links as the page shows them; the link id and the label (for whoever works meetings) left out. */
function attachmentsOf(row: any): Array<Omit<MeetingAttachment, "linkId" | "kind">> {
  return ((row?.attachments ?? []) as any[])
    .map(meetingAttachmentOut)
    .filter((a): a is MeetingAttachment => !!a)
    .map(({ linkId: _l, kind: _k, ...a }) => a);
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = requireOrgId(query.orgId);
  const wants = new Set(String(query.with ?? "").split(",").map((w) => w.trim()));
  const withDecks = wants.has("presentations");
  const withFiles = wants.has("attachments");
  const meetingsSpec = publishedMeetingsSpec(orgId);
  if (withFiles) meetingsSpec.fields = [...meetingsSpec.fields, ...ATTACHMENT_FIELDS];
  const specs: Record<string, ReadSpec> = { meetings: meetingsSpec, ...(withDecks ? memberMeetingDeckSpecs(orgId) : {}) };
  const { viewer, rows } = await readMeetingCaller(event, orgId, specs);
  const meetings = visibleMeetings(rows.meetings ?? [], viewer).map((row: any) => {
    const out = memberMeetingOut(row) as any;
    if (withFiles) out.attachments = attachmentsOf(row);
    return out;
  });
  if (!withDecks) return { meetings };

  // Membership comes from the access snapshot the batch above already read.
  const hats = await getPresentationHats(event, orgId);
  const decks = meetingDecksFor(
    memberDeckRows(rows.deckLinks ?? [], viewer),
    { works: viewer.works, isMember: hats.isMember },
    slideCountsOf(rows.deckSlides ?? []),
    new Date()
  );
  return { meetings: meetings.map((m: any) => ({ ...m, presentations: decks[String(m.id)] ?? [] })) };
});
