/**
 * POST /api/org/ideas/:id/comments — { orgId|slug, body, parentComment?,
 * attachments?, mentionedUsers?, isInternal? }: post on an idea's thread
 * (docs/spec-ideas.md, "Routes"), as on a decision. An idea the caller may
 * not see is a 404. Active members who see it comment
 * (core/app/config/commentCapabilities.ts); an internal note is for whoever
 * runs ideas. Behind the caller's posting pause; written with the app's
 * token, authored as the caller (createAs). A reply names a comment on the
 * same idea. Keeps the idea's `comment_count` (its public comments).
 */
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { sanitizeRichText } from "#core/shared/rich-text";
import { requireCanPost } from "#core/server/utils/member-restrictions";
import { createAs } from "#core/server/utils/create-as";
import { IDEA_COMMENT_FIELDS, IDEA_COMMENT_TARGET, mayCommentOnIdea, mayPostIdeaNote, recountIdeaComments } from "#core/server/utils/idea-comments";
import { ideaParam, ideasOrgId, loadIdeaAs } from "#core/server/utils/idea-reads";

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
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Invalid body" });
  const { parentComment, attachments, mentionedUsers, isInternal } = parsed.data;
  const body = sanitizeRichText(parsed.data.body);
  if (isBlank(body) && !attachments?.length) throw createError({ statusCode: 400, message: "Write a comment first." });

  const { viewer, userId, idea } = await loadIdeaAs(event, orgId, ideaId, {});
  if (!mayCommentOnIdea(idea, viewer)) throw createError({ statusCode: 403, message: "Only active members comment on an idea." });
  if (isInternal === true && !mayPostIdeaNote(viewer)) {
    throw createError({ statusCode: 403, message: "Internal notes are for whoever runs this community's ideas." });
  }
  await requireCanPost(event, orgId);

  if (parentComment) {
    const parents = (await getTypedDirectus().request(
      readItems("hoa_comments" as any, {
        filter: {
          id: { _eq: parentComment },
          organization: { _eq: orgId },
          target_collection: { _eq: IDEA_COMMENT_TARGET },
          target_id: { _eq: ideaId },
          status: { _neq: "deleted" },
        },
        fields: ["id"],
        limit: 1,
      } as any)
    )) as any[];
    if (!parents?.length) throw createError({ statusCode: 400, message: "That comment is not on this idea." });
  }

  const comment: any = await createAs(
    "hoa_comments",
    {
      status: "published",
      target_collection: IDEA_COMMENT_TARGET,
      target_id: ideaId,
      organization: orgId,
      parent_comment: parentComment ?? null,
      body,
      attachments: attachments?.length ? attachments : null,
      mentioned_users: mentionedUsers?.length ? mentionedUsers : null,
      is_internal: isInternal === true,
    },
    userId,
    { query: { fields: [...IDEA_COMMENT_FIELDS] } }
  );
  const commentCount = await recountIdeaComments(orgId, ideaId);
  return { comment, commentCount };
});
