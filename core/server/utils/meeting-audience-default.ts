/**
 * The community's default audience for board meetings, on the server
 * (docs/spec-meeting-audience.md, "The community's default"): what the
 * Features page shows, and who keeps a meeting's notice once it is narrowed.
 */
import { readItems } from "@directus/sdk";
import { meetingAudienceDefaultOf, meetingsToReaudience, type MeetingAudienceDefault } from "#core/shared/meetings/default-audience";
import { adminUserIds, orgAudienceUserIds } from "#core/server/utils/notification-events";
import { withdrawItemNotifications } from "#core/server/utils/notify";

export interface BoardMeetingRow {
  id: string;
  type?: string | null;
  target_audience?: string | null;
  is_published?: boolean | null;
}

/** Every board meeting of the community, drafts included: id, type and audience only. */
export async function readBoardMeetings(orgId: string): Promise<BoardMeetingRow[]> {
  return ((await getTypedDirectus().request(
    readItems("hoa_meetings" as never, {
      filter: { organization: { _eq: orgId }, _or: [{ type: { _eq: "board" } }, { type: { _null: true } }] },
      fields: ["id", "type", "target_audience", "is_published"],
      limit: -1,
    } as never)
  )) ?? []) as unknown as BoardMeetingRow[];
}

export interface MeetingAudienceDefaultView {
  audience: MeetingAudienceDefault;
  /** Board meetings in the community. */
  total: number;
  /** Existing board meetings the default would change if it were applied to them. */
  wouldChange: number;
}

export function meetingAudienceDefaultView(modules: unknown, meetings: readonly BoardMeetingRow[]): MeetingAudienceDefaultView {
  const audience = meetingAudienceDefaultOf(modules);
  return { audience, total: meetings.length, wouldChange: meetingsToReaudience(meetings, audience).length };
}

/**
 * Archive the unread notices about these meetings for people `audience` no
 * longer reaches; a notice names the meeting and its time. Whoever the meeting
 * still reaches, the board and the admins keep theirs. Best-effort: the write
 * has landed, and if who is reached can't be read, every notice stays.
 */
export async function withdrawMeetingNoticesOutside(orgId: string, meetingIds: readonly string[], audience: string): Promise<void> {
  if (!meetingIds.length || audience === "all") return;
  try {
    const reached = await Promise.all([orgAudienceUserIds(orgId, audience), orgAudienceUserIds(orgId, "board_members"), adminUserIds(orgId)]);
    const keep = [...new Set(reached.flat())];
    for (const id of meetingIds) await withdrawItemNotifications("hoa_meetings", id, keep);
  } catch (e) {
    console.warn("[meetings] could not withdraw notices after an audience change:", (e as Error).message);
  }
}
