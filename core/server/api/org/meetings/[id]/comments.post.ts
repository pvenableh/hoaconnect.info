/**
 * POST /api/org/meetings/:id/comments — { orgId, body, parentComment?,
 * attachments?, mentionedUsers?, isInternal? }: post on a meeting's thread
 * (docs/spec-meeting-audience.md). A meeting the caller may not see is a 404.
 * Commenting is the board's (a seat, or whoever works meetings), as
 * core/app/config/commentCapabilities.ts offers it, behind the caller's
 * posting pause. Written with the app's token, authored as the caller
 * (createAs). A reply names a comment on the same meeting. The page announces
 * the comment as it announces any.
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { sanitizeRichText } from "#core/shared/rich-text";
import { requireOrgId } from "#core/server/utils/area-reads";
import { requireCanPost } from "#core/server/utils/member-restrictions";
import { createAs } from "#core/server/utils/create-as";
import { MEETING_COMMENT_FIELDS, mayCommentOnMeeting, meetingByIdSpec, readMeetingCaller, requireVisibleMeeting } from "#core/server/utils/meeting-audience";

const Body = z.object({
  orgId: z.string().optional(),
  body: z.string().max(50_000),
  parentComment: z.string().trim().min(1).nullable().optional(),
  attachments: z.array(z.string().trim().min(1)).max(20).optional(),
  mentionedUsers: z.array(z.string().trim().min(1)).max(50).optional(),
  isInternal: z.boolean().optional(),
});

const isBlank = (html: string) => html.replace(/<[^>]*>/g, "").trim().length === 0;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Invalid body" });
  const { parentComment, attachments, mentionedUsers, isInternal } = parsed.data;
  const body = sanitizeRichText(parsed.data.body);
  if (isBlank(body) && !attachments?.length) throw createError({ statusCode: 400, message: "Write a comment first." });

  const session = await requireUserSession(event);
  const userId = String(session.user?.id ?? "");
  const { viewer, rows } = await readMeetingCaller(event, orgId, { meeting: meetingByIdSpec(orgId, id) });
  requireVisibleMeeting(rows.meeting?.[0], orgId, viewer);
  if (!mayCommentOnMeeting(viewer)) throw createError({ statusCode: 403, message: "Comments on a meeting are the board's." });
  await requireCanPost(event, orgId);

  const directus = getTypedDirectus();
  if (parentComment) {
    const parents = (await directus.request(
      readItems("hoa_comments" as any, {
        filter: {
          id: { _eq: parentComment },
          organization: { _eq: orgId },
          target_collection: { _eq: "hoa_meetings" },
          target_id: { _eq: id },
          status: { _neq: "deleted" },
        },
        fields: ["id"],
        limit: 1,
      } as any)
    )) as any[];
    if (!parents?.length) throw createError({ statusCode: 400, message: "That comment is not on this meeting." });
  }

  const comment: any = await createAs(
    "hoa_comments",
    {
      status: "published",
      target_collection: "hoa_meetings",
      target_id: id,
      organization: orgId,
      parent_comment: parentComment ?? null,
      body,
      attachments: attachments?.length ? attachments : null,
      mentioned_users: mentionedUsers?.length ? mentionedUsers : null,
      is_internal: isInternal === true,
    },
    userId,
    { query: { fields: [...MEETING_COMMENT_FIELDS] } }
  );
  return { comment };
});
