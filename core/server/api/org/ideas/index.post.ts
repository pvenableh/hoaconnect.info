/**
 * POST /api/org/ideas — { orgId|slug, title, body, category?, isAnonymous? }:
 * share an idea (docs/spec-ideas.md, "Routes"; Decided 1, 2, 4).
 *
 * Every active member may (owners, tenants, a board seat or manager with no
 * residency); it is shown at once, as `submitted`. Title 1–140 characters,
 * body 1–5 000 (plain text), category an ACTIVE category of this community or
 * none. At most 5 new ideas per member per day: counted from the ideas the
 * caller wrote in the last 24 hours (read with the role context, so it holds
 * across instances) and by `rateLimit` (per process, which also counts ideas
 * deleted since). Behind the caller's posting pause.
 *
 * Written with the app's token and authored as the caller (`createAsCaller`),
 * so the author is the member, not the token's user; the creation row of its
 * history goes with it. Whoever runs ideas is told in the app (one folded bell
 * row, "3 new in Ideas"), with "A neighbour" in place of the author on an
 * anonymous idea; who they are is read in the same request as the rest.
 */
import { createItem } from "@directus/sdk";
import { canSubmitIdea } from "#core/shared/ideas/access";
import { categoryAllowedForIdea } from "#core/shared/ideas/categories";
import { MAX_IDEAS_PER_DAY, MAX_IDEA_BODY_LENGTH, MAX_IDEA_TITLE_LENGTH } from "#core/shared/ideas/records";
import { ideaOut, personName } from "#core/shared/ideas/view";
import { newIdeaNotice } from "#core/shared/ideas/notices";
import { fullName } from "#core/shared/members/display-name";
import { ideaRunnerSpecs, ideaRunnersFrom, sendRunnerNotice } from "#core/server/utils/idea-notify";
import { requireCanPost } from "#core/server/utils/member-restrictions";
import { createAsCaller } from "#core/server/utils/create-as";
import { IDEA_FIELDS, countOf, ideaCategoriesSpec, ideasOrgId, readIdeasAs, textField } from "#core/server/utils/idea-reads";

const DAY_MS = 24 * 60 * 60_000;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const since = new Date(Date.now() - DAY_MS).toISOString();

  const { viewer, rows } = await readIdeasAs(event, orgId, {
    cats: ideaCategoriesSpec(orgId),
    today: { collection: "hoa_ideas", count: "*", filter: { organization: { _eq: orgId }, user_created: { _eq: userId }, date_created: { _gte: since } } },
    me: { collection: "hoa_members", filter: { organization: { _eq: orgId }, user: { _eq: userId } }, fields: ["first_name", "last_name"], limit: 1 },
    ...ideaRunnerSpecs(orgId, new Date().toISOString()),
  });
  if (!canSubmitIdea(viewer)) throw createError({ statusCode: 403, statusMessage: "Only active members share ideas." });

  const title = textField(raw?.title) ?? "";
  const body = textField(raw?.body) ?? "";
  if (!title) throw createError({ statusCode: 400, statusMessage: "Give the idea a title.", data: { reason: "title" } });
  if (title.length > MAX_IDEA_TITLE_LENGTH) throw createError({ statusCode: 400, statusMessage: `A title is at most ${MAX_IDEA_TITLE_LENGTH} characters.`, data: { reason: "title" } });
  if (!body) throw createError({ statusCode: 400, statusMessage: "Say what the idea is.", data: { reason: "body" } });
  if (body.length > MAX_IDEA_BODY_LENGTH) throw createError({ statusCode: 400, statusMessage: `An idea is at most ${MAX_IDEA_BODY_LENGTH.toLocaleString("en-US")} characters.`, data: { reason: "body" } });
  const category = raw?.category == null || raw.category === "" ? null : String(raw.category);
  if (!categoryAllowedForIdea(category, rows.cats ?? [])) {
    throw createError({ statusCode: 400, statusMessage: "Choose one of this community's categories.", data: { reason: "category" } });
  }
  if (raw?.isAnonymous !== undefined && typeof raw.isAnonymous !== "boolean") {
    throw createError({ statusCode: 400, statusMessage: "isAnonymous is true or false." });
  }

  const tooMany = () =>
    createError({ statusCode: 429, statusMessage: `You can share ${MAX_IDEAS_PER_DAY} ideas a day. Try again tomorrow.`, data: { reason: "rate_limited" } });
  if (countOf(rows.today) >= MAX_IDEAS_PER_DAY) throw tooMany();
  await requireCanPost(event, orgId);
  if (!rateLimit(`idea-new:${orgId}:${viewer.memberId}`, MAX_IDEAS_PER_DAY, DAY_MS)) throw tooMany();

  const now = new Date().toISOString();
  const created: any = await createAsCaller(
    event,
    "hoa_ideas",
    {
      organization: orgId,
      title,
      body,
      category,
      status: "submitted",
      status_changed_at: now,
      is_anonymous: raw?.isAnonymous === true,
      is_hidden: false,
      support_count: 0,
      comment_count: 0,
    },
    { query: { fields: [...IDEA_FIELDS] } }
  );
  await getTypedDirectus().request(
    createItem("hoa_idea_events" as any, { idea: created.id, organization: orgId, from_status: null, to_status: "submitted", note: null, actor: userId, at: now } as any, { fields: ["id"] } as any)
  );
  await sendRunnerNotice(
    orgId,
    "new",
    newIdeaNotice({
      ideaId: created.id,
      title,
      isAnonymous: created.is_anonymous === true,
      authorName: fullName(rows.me?.[0]) || personName(created.user_created),
      authorUserId: userId,
      runnerUserIds: ideaRunnersFrom(rows, orgId, now),
    }),
    title,
    userId
  );
  return { idea: ideaOut(created, viewer, { categories: rows.cats }) };
});
