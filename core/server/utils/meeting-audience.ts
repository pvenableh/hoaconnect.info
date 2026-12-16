/**
 * A meeting's audience on the server (docs/spec-meeting-audience.md): the
 * member's reads of meetings, and the check every route that takes a meeting
 * id makes before it answers.
 *
 * The decision is `meetingVisibleTo` (core/shared/meetings/audience.ts). This
 * file assembles the viewer from the caller's role context, read in the same
 * Directus batch as the meeting rows (getRoleContextWith), so a member read
 * stays one round trip. No row leaves here before the decision.
 *
 * Directus cannot express residency in a permission filter, so the HOA Member
 * policy does not read hoa_meetings: every member read is a route with the
 * app's token, behind this.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import type { BatchSpec, ReadSpec } from "#core/server/utils/directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import { meetingVisibleTo, type MeetingViewer } from "#core/shared/meetings/audience";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

/** The viewer a role context describes: the work rule, residency and board seat in THIS community. */
export function meetingViewerOf(context: Pick<RoleContext, "active" | "residency" | "hats" | "areas">): MeetingViewer {
  return {
    works: context.areas?.meetings?.canWork === true,
    active: context.active === true,
    residency: context.residency ?? "none",
    board: context.hats?.board === true,
  };
}

/**
 * May this person mark minutes approved (docs/spec-meeting-papers.md)? An admin or a current board
 * seat, whether or not they work meetings. The papers read says so to the page, and the approve
 * route decides by it: one rule, so a button shown is a button that works.
 */
export function mayApproveMinutes(context: Pick<RoleContext, "hats">, viewer: MeetingViewer): boolean {
  return context.hats?.admin === true || (viewer.active && viewer.board);
}

/** What the member meetings page, the feed and the home's Up next show. */
export const MEMBER_MEETING_FIELDS = [
  "id", "title", "type", "status", "meeting_date", "end_date", "location", "virtual_url", "agenda", "minutes",
  "recording_url", "is_published", "target_audience", "date_created", "organization",
  "attendees.id", "attendees.hoa_member.first_name", "attendees.hoa_member.last_name",
  "attendees.role_at_meeting", "attendees.is_board_member", "attendees.attendance",
] as const;

/** Every published meeting of `orgId`, newest first. The audience is applied after the read. */
export function publishedMeetingsSpec(orgId: string): ReadSpec {
  return {
    collection: "hoa_meetings",
    filter: { organization: { _eq: orgId }, is_published: { _eq: true } },
    fields: [...MEMBER_MEETING_FIELDS],
    sort: ["-meeting_date"],
    limit: -1,
  };
}

/** One meeting of `orgId` by id, with the fields the audience decision reads and `fields`. */
/** Directus returns 100 nested rows unless told otherwise: an annual meeting's attendance must be whole. */
export const ALL_ATTENDEES = { attendees: { _limit: -1 } } as const;

export function meetingByIdSpec(orgId: string, id: string, fields: readonly string[] = []): ReadSpec {
  return {
    collection: "hoa_meetings",
    filter: { id: { _eq: id }, organization: { _eq: orgId } },
    fields: [...new Set(["id", "organization", "is_published", "target_audience", ...fields])],
    ...(fields.some((f) => f.startsWith("attendees.")) ? { deep: ALL_ATTENDEES } : {}),
    limit: 1,
  };
}

/** A meeting as a member read returns it: the audience and the community stay on the server. */
export function memberMeetingOut(row: any) {
  const { organization: _o, target_audience: _a, is_published: _p, ...rest } = row ?? {};
  return rest;
}

/** The meetings among `rows` the viewer may see. */
export function visibleMeetings<T extends { is_published?: boolean | null; target_audience?: string | null }>(rows: readonly T[], viewer: MeetingViewer): T[] {
  return (rows ?? []).filter((m) => meetingVisibleTo(m, viewer));
}

export interface MeetingCaller<K extends string> {
  context: RoleContext;
  viewer: MeetingViewer;
  /** An active or pending membership here, or the platform App Admin. */
  allowed: boolean;
  rows: Record<K, any[]>;
}

/**
 * The caller's role context and `specs`, as ONE batch. 401 without a session;
 * 403 for someone who neither belongs to the community nor works its meetings.
 * The caller decides from `viewer` before returning any row.
 */
export async function readMeetingCaller<K extends string>(event: H3Event, orgId: string, specs: Record<K, BatchSpec>): Promise<MeetingCaller<K>> {
  await requireUserSession(event);
  const { context, allowed, rows } = await getRoleContextWith(event, orgId, specs);
  const viewer = meetingViewerOf(context);
  if (!allowed && !viewer.works) throw createError({ statusCode: 403, message: "Not a member of this community" });
  return { context, viewer, allowed, rows };
}

/** 404 unless `row` is a meeting of `orgId` the viewer may see. Returns it. */
export function requireVisibleMeeting<T extends Record<string, any>>(row: T | null | undefined, orgId: string, viewer: MeetingViewer): T {
  if (!row || idOf(row.organization) !== orgId || !meetingVisibleTo(row, viewer)) {
    throw createError({ statusCode: 404, message: "Meeting not found" });
  }
  return row;
}

// ── Comments on a meeting ───────────────────────────────────────────────────
//
// hoa_comments is polymorphic (target_collection + target_id), so Directus
// cannot tie a comment to its meeting's audience. The HOA Member policy leaves
// meeting comments out (scripts/setup-directus-permissions.ts), and every
// viewer reads and writes them through /api/org/meetings/[id]/comments.

export const MEETING_COMMENT_FIELDS = [
  "id", "status", "target_collection", "target_id", "parent_comment", "body", "attachments",
  "mentioned_users", "is_edited", "is_internal", "is_hidden", "hidden_reason", "report_count",
  "organization", "date_created", "date_updated",
  "user_created.id", "user_created.first_name", "user_created.last_name", "user_created.email", "user_created.avatar",
] as const;

/** Every comment on one meeting that is not deleted, oldest first. Who sees which is `meetingCommentsFor`. */
export function meetingCommentsSpec(orgId: string, meetingId: string): ReadSpec {
  return {
    collection: "hoa_comments",
    filter: {
      organization: { _eq: orgId },
      target_collection: { _eq: "hoa_meetings" },
      target_id: { _eq: meetingId },
      status: { _neq: "deleted" },
    },
    fields: [...MEETING_COMMENT_FIELDS],
    sort: ["date_created"],
    limit: 500,
  };
}

/**
 * Moderators (a board seat, whoever works meetings) see every comment,
 * internal and hidden; anyone else what the HOA Member policy's comment read
 * allows: no internal notes, and a hidden comment only its author's.
 */
export function meetingCommentsFor<T extends { is_internal?: boolean | null; is_hidden?: boolean | null; user_created?: unknown }>(
  rows: readonly T[],
  viewer: MeetingViewer,
  userId: string
): T[] {
  if (viewer.works || (viewer.active && viewer.board)) return [...(rows ?? [])];
  return (rows ?? []).filter((c) => c.is_internal !== true && (c.is_hidden !== true || idOf(c.user_created) === userId));
}

/** May the viewer write on a meeting's thread? commentCapabilities: comment and internal are the board's (and the work rule's). */
export function mayCommentOnMeeting(viewer: MeetingViewer): boolean {
  return viewer.works || (viewer.active && viewer.board);
}

// ── A meeting's files through the asset proxy ───────────────────────────────

const FILE_MEETING_FIELDS = ["id", "organization", "is_published", "target_audience"] as const;

/**
 * May the viewer open a file of this meeting (its notice, its recording, an
 * attachment)? Exactly when they may see the meeting itself: whoever works
 * meetings opens every meeting's files, published or not; a board seat every
 * published meeting's; anyone else only a published meeting that reaches
 * them. A draft's files are the work rule's alone, as the draft is.
 */
export function meetingFileOpenTo(meeting: { is_published?: boolean | null; target_audience?: string | null }, viewer: MeetingViewer): boolean {
  return meetingVisibleTo(meeting, viewer);
}

/**
 * The asset proxy's question for a meeting's file (core/server/api/directus/
 * assets/[id].get.ts): null when no meeting holds the file (another rule
 * decides), true when one of the meetings that holds it is open to the caller
 * in its community (`meetingFileOpenTo`), false otherwise. A lookup that fails
 * counts as no meeting, so the file falls to the proxy's fail-closed owner rule.
 */
export async function mayOpenMeetingFile(event: H3Event, fileId: string): Promise<boolean | null> {
  const directus = getTypedDirectus();
  const read = async (query: () => unknown): Promise<any[]> => {
    try {
      return ((await directus.request(query() as never)) as any[]) ?? [];
    } catch {
      return [];
    }
  };
  const [direct, linked, papers] = await Promise.all([
    read(() =>
      readItems("hoa_meetings" as never, {
        filter: { _or: [{ notice_file: { _eq: fileId } }, { recording_file: { _eq: fileId } }] },
        fields: [...FILE_MEETING_FIELDS],
        limit: -1,
      } as never)
    ),
    read(() =>
      readItems("hoa_meetings_files" as never, {
        filter: { directus_files_id: { _eq: fileId } },
        fields: FILE_MEETING_FIELDS.map((f) => `hoa_meetings_id.${f}`),
        limit: -1,
      } as never)
    ),
    // An agenda's or minutes' PDF is named only by its paper (pdf_file). Its
    // meeting decides it, as for the notice: a paper's file is as visible as
    // the meeting (docs/plan-meeting-papers.md §9.4).
    read(() =>
      readItems("hoa_meeting_papers" as never, {
        filter: { pdf_file: { _eq: fileId } },
        fields: FILE_MEETING_FIELDS.map((f) => `meeting.${f}`),
        limit: -1,
      } as never)
    ),
  ]);
  const meetings = [...(direct ?? []), ...(linked ?? []).map((l) => l?.hoa_meetings_id), ...(papers ?? []).map((p) => p?.meeting)].filter((m) => m && typeof m === "object");
  if (!meetings.length) return null;
  const byOrg = new Map<string, any[]>();
  for (const m of meetings) {
    const orgId = idOf(m.organization);
    if (orgId) byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), m]);
  }
  for (const [orgId, list] of byOrg) {
    const { context, allowed } = await getRoleContext(event, orgId);
    const viewer = meetingViewerOf(context);
    if (!allowed && !viewer.works) continue;
    if (list.some((m) => meetingFileOpenTo(m, viewer))) return true;
  }
  return false;
}
