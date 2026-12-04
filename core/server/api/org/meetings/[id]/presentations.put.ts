/**
 * PUT /api/org/meetings/:id/presentations — { orgId, ids }: the meeting's
 * decks, all of them, in order (docs/spec-meeting-presentations.md). An empty
 * list detaches every deck. Each id must be a deck of the meeting's community
 * (another community's deck is a 404, as its meeting is), each once, at most
 * MAX_DECKS_PER_MEETING. Detaching leaves the deck. Admin, the `meetings`
 * grant, or a helper or committee holding it.
 *
 * The meeting, the decks and the rows now are read in the same Directus
 * request as the caller's access snapshot (readBeforeGate), and returned only
 * past the gate; then only what changed is written (planMeetingDecks), with
 * the app's token: no Directus policy reads or writes the junction.
 */
import * as sdk from "@directus/sdk";
import { readBeforeGate, requireOrgId } from "#core/server/utils/area-reads";
import { requireMeetingsWork } from "#core/server/utils/meeting-access";
import { meetingDeckWriteSpecs, presentationParam } from "#core/server/utils/presentation-access";
import { MEETING_DECK_LIST_MESSAGES, meetingDeckListProblem, planMeetingDecks } from "#core/shared/presentations/meeting-decks";

const LINKS = "hoa_meetings_presentations";
const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const meetingId = presentationParam(event, "id");
  const problem = meetingDeckListProblem(raw?.ids);
  const ids: string[] = problem ? [] : raw.ids;
  const read = await readBeforeGate(event, orgId, meetingDeckWriteSpecs(orgId, meetingId, ids));
  await requireMeetingsWork(event, orgId);
  if (problem) throw createError({ statusCode: 400, message: MEETING_DECK_LIST_MESSAGES[problem] });

  const rows = await read.rows();
  const meeting = rows.meeting?.[0];
  if (!meeting || idOf(meeting.organization) !== orgId) throw createError({ statusCode: 404, message: "Meeting not found" });
  const found = new Set((rows.decks ?? []).filter((d) => idOf(d.organization) === orgId).map((d) => String(d.id)));
  if (ids.some((id) => !found.has(id))) throw createError({ statusCode: 404, message: "Presentation not found" });

  const plan = planMeetingDecks(
    (rows.links ?? []).map((l) => ({ id: String(l.id), deck: String(idOf(l.hoa_presentations_id)), sort: l.sort ?? null })),
    ids
  );
  const directus = getTypedDirectus();
  if (plan.remove.length) await directus.request((sdk as any).deleteItems(LINKS, [...plan.remove]));
  if (plan.update.length) await directus.request((sdk as any).updateItemsBatch(LINKS, plan.update));
  if (plan.create.length) {
    await directus.request(
      (sdk as any).createItems(LINKS, plan.create.map((c) => ({ hoa_meetings_id: meetingId, hoa_presentations_id: c.deck, sort: c.sort })))
    );
  }
  return { ids };
});
