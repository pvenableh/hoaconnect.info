/**
 * Posting an internal note on a record for someone Directus treats as a plain
 * member (a helper or committee member working the area, docs/spec-delegation.md):
 * written with the app's token, authored as the caller (createAs), always
 * `is_internal`, behind the record's own gate and the caller's posting pause.
 * A reply names a comment on the same record. Used by the request and project
 * notes routes.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { z } from "zod";
import { sanitizeRichText } from "#core/shared/rich-text";
import { NOTE_FIELDS } from "./area-requests";
import { requireCanPost } from "./member-restrictions";
import { createAs } from "./create-as";

const Body = z.object({
  orgId: z.string().optional(),
  body: z.string().max(50_000),
  parentComment: z.string().trim().min(1).nullable().optional(),
  attachments: z.array(z.string().trim().min(1)).max(20).optional(),
  mentionedUsers: z.array(z.string().trim().min(1)).max(50).optional(),
});

const isBlank = (html: string) => html.replace(/<[^>]*>/g, "").trim().length === 0;

/** Check the note, pass the record's gate, write it. `gate` throws when the caller may not. */
export async function postInternalNote(
  event: H3Event,
  orgId: string,
  target: { collection: "hoa_requests" | "hoa_projects"; id: string },
  raw: unknown,
  gate: () => Promise<unknown>
): Promise<any> {
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Invalid body" });
  const { parentComment, attachments, mentionedUsers } = parsed.data;
  const body = sanitizeRichText(parsed.data.body);
  if (isBlank(body) && !attachments?.length) throw createError({ statusCode: 400, message: "Write a note first." });

  await gate();
  await requireCanPost(event, orgId);
  const session = await requireUserSession(event);
  const userId = String(session.user?.id ?? "");

  const directus = getTypedDirectus();
  if (parentComment) {
    const parents = (await directus.request(
      readItems("hoa_comments" as any, {
        filter: {
          id: { _eq: parentComment },
          organization: { _eq: orgId },
          target_collection: { _eq: target.collection },
          target_id: { _eq: target.id },
          status: { _neq: "deleted" },
        },
        fields: ["id"],
        limit: 1,
      } as any)
    )) as any[];
    if (!parents?.length) throw createError({ statusCode: 400, message: "That comment is not on this record." });
  }

  const note: any = await createAs(
    "hoa_comments",
    {
      status: "published",
      target_collection: target.collection,
      target_id: target.id,
      organization: orgId,
      parent_comment: parentComment ?? null,
      body,
      attachments: attachments?.length ? attachments : null,
      mentioned_users: mentionedUsers?.length ? mentionedUsers : null,
      is_internal: true,
    },
    userId,
    { query: { fields: [...NOTE_FIELDS] } }
  );
  return note;
}
