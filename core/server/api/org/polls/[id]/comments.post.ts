/**
 * POST /api/org/polls/:id/comments — { orgId|slug, body, parentComment?,
 * attachments?, mentionedUsers?, isInternal? }: post on a decision's thread
 * (docs/spec-decisions.md, "Pages"). A decision the caller may not see is a
 * 404. Members who see it comment (core/app/config/commentCapabilities.ts);
 * an internal note is for whoever runs decisions. Behind the caller's posting
 * pause; written with the app's token, authored as the caller (createAs). A
 * reply names a comment on the same decision. The page announces the comment
 * as it announces any.
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { sanitizeRichText } from "#core/shared/rich-text";
import { requireCanPost } from "#core/server/utils/member-restrictions";
import { createAs } from "#core/server/utils/create-as";
import {
  DECISION_COMMENT_FIELDS,
  DECISION_COMMENT_TARGET,
  mayCommentOnDecision,
  mayPostDecisionNote,
  readDecisionThread,
} from "#core/server/utils/decision-comments";

const Body = z.object({
  orgId: z.string().optional(),
  slug: z.string().optional(),
  body: z.string().max(50_000),
  parentComment: z.string().trim().min(1).nullable().optional(),
  attachments: z.array(z.string().trim().min(1)).max(20).optional(),
  mentionedUsers: z.array(z.string().trim().min(1)).max(50).optional(),
  isInternal: z.boolean().optional(),
});

const isBlank = (html: string) => html.replace(/<[^>]*>/g, "").trim().length === 0;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Invalid body" });
  const { parentComment, attachments, mentionedUsers, isInternal } = parsed.data;
  const body = sanitizeRichText(parsed.data.body);
  if (isBlank(body) && !attachments?.length) throw createError({ statusCode: 400, message: "Write a comment first." });

  const { viewer, userId } = await readDecisionThread(event, orgId, pollId, {});
  if (!mayCommentOnDecision(viewer)) throw createError({ statusCode: 403, message: "Only active members comment on a decision." });
  if (isInternal === true && !mayPostDecisionNote(viewer)) {
    throw createError({ statusCode: 403, message: "Internal notes are for whoever runs this community's decisions." });
  }
  await requireCanPost(event, orgId);

  if (parentComment) {
    const parents = (await getTypedDirectus().request(
      readItems("hoa_comments" as any, {
        filter: {
          id: { _eq: parentComment },
          organization: { _eq: orgId },
          target_collection: { _eq: DECISION_COMMENT_TARGET },
          target_id: { _eq: pollId },
          status: { _neq: "deleted" },
        },
        fields: ["id"],
        limit: 1,
      } as any)
    )) as any[];
    if (!parents?.length) throw createError({ statusCode: 400, message: "That comment is not on this decision." });
  }

  const comment: any = await createAs(
    "hoa_comments",
    {
      status: "published",
      target_collection: DECISION_COMMENT_TARGET,
      target_id: pollId,
      organization: orgId,
      parent_comment: parentComment ?? null,
      body,
      attachments: attachments?.length ? attachments : null,
      mentioned_users: mentionedUsers?.length ? mentionedUsers : null,
      is_internal: isInternal === true,
    },
    userId,
    { query: { fields: [...DECISION_COMMENT_FIELDS] } }
  );
  return { comment };
});
