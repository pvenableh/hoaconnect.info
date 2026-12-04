/**
 * PATCH /api/org/ideas/:id — { orgId|slug, title?, body?, category?,
 * isAnonymous? } (docs/spec-ideas.md, "Routes" and "Who sees what").
 *
 *   author   title, body, category and anonymity, while the idea is
 *            `submitted` with no supports and no comments from anyone else
 *            (`editableIdeaFields`). After that it belongs to the discussion.
 *   run      category, any time.
 *
 * A field the caller may not change is a 403 naming it; nothing is written.
 * The category must be an active one of this community, or the archived one
 * the idea already has, or none. 404 for an idea of another community or one
 * the caller may not see. One request: the role context, the idea, the
 * categories, its support count and who commented.
 */
import { updateItem } from "@directus/sdk";
import { editableIdeaFields, type IdeaEditableField } from "#core/shared/ideas/access";
import { categoryAllowedForIdea } from "#core/shared/ideas/categories";
import { MAX_IDEA_BODY_LENGTH, MAX_IDEA_TITLE_LENGTH, refId } from "#core/shared/ideas/records";
import { ideaOut } from "#core/shared/ideas/view";
import {
  IDEA_FIELDS,
  countOf,
  ideaCategoriesSpec,
  ideaCommentersSpec,
  ideaParam,
  ideasOrgId,
  loadIdeaAs,
  othersCommentCount,
  supportCountSpec,
  textField,
} from "#core/server/utils/idea-reads";

const BODY_KEYS: Record<string, IdeaEditableField> = { title: "title", body: "body", category: "category", isAnonymous: "is_anonymous" };

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    cats: ideaCategoriesSpec(orgId),
    supports: supportCountSpec(orgId, ideaId),
    commenters: ideaCommentersSpec(orgId, ideaId),
  });
  const activity = { supportCount: countOf(rows.supports), othersComments: othersCommentCount(rows.commenters, refId(idea.user_created)) };
  const allowed = new Set(editableIdeaFields(idea, viewer, activity));

  const asked = Object.entries(BODY_KEYS).filter(([key]) => raw?.[key] !== undefined);
  if (!asked.length) throw createError({ statusCode: 400, statusMessage: "Nothing to change." });
  const refused = asked.filter(([, field]) => !allowed.has(field)).map(([key]) => key);
  if (refused.length) {
    throw createError({
      statusCode: 403,
      statusMessage: allowed.size ? `You may not change ${refused.join(", ")} on this idea.` : "This idea can no longer be edited.",
      data: { reason: "not_editable", fields: refused },
    });
  }

  const patch: Record<string, unknown> = {};
  if (raw.title !== undefined) {
    const title = textField(raw.title) ?? "";
    if (!title || title.length > MAX_IDEA_TITLE_LENGTH) throw createError({ statusCode: 400, statusMessage: `A title is 1 to ${MAX_IDEA_TITLE_LENGTH} characters.`, data: { reason: "title" } });
    patch.title = title;
  }
  if (raw.body !== undefined) {
    const body = textField(raw.body) ?? "";
    if (!body || body.length > MAX_IDEA_BODY_LENGTH) throw createError({ statusCode: 400, statusMessage: `An idea is 1 to ${MAX_IDEA_BODY_LENGTH.toLocaleString("en-US")} characters.`, data: { reason: "body" } });
    patch.body = body;
  }
  if (raw.category !== undefined) {
    const category = raw.category == null || raw.category === "" ? null : String(raw.category);
    if (!categoryAllowedForIdea(category, rows.cats ?? [], refId(idea.category))) {
      throw createError({ statusCode: 400, statusMessage: "Choose one of this community's categories.", data: { reason: "category" } });
    }
    patch.category = category;
  }
  if (raw.isAnonymous !== undefined) {
    if (typeof raw.isAnonymous !== "boolean") throw createError({ statusCode: 400, statusMessage: "isAnonymous is true or false." });
    patch.is_anonymous = raw.isAnonymous;
  }

  const updated: any = await getTypedDirectus().request(updateItem("hoa_ideas" as any, ideaId, patch as any, { fields: [...IDEA_FIELDS] } as any));
  return { idea: ideaOut({ ...idea, ...(updated ?? {}), ...(updated ? {} : patch) }, viewer, { categories: rows.cats }) };
});
