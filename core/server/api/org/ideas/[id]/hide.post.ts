/**
 * POST /api/org/ideas/:id/hide — { orgId|slug, reason }: hide an idea from
 * members (docs/spec-ideas.md, "Moderation"). Whoever runs ideas.
 *
 * Sets `is_hidden` and `hidden_reason` (required, at most 300 characters),
 * resolves every OPEN report on the idea as actioned (`resolved_by`,
 * `resolved_at`, the reason as the resolution note), writes a history row
 * (status kept, note "Hidden: <reason>"; members other than the author never
 * see it), and tells the author in the app, with the reason, unless they hid
 * it themselves. Hiding an idea that is already hidden changes nothing and
 * answers as the first time did.
 *
 * One read: the role context, the idea and its open reports.
 */
import { createItem, updateItem, updateItems } from "@directus/sdk";
import { HIDE_REFUSAL_TEXT, checkHideReason, hideEventNote } from "#core/shared/ideas/moderation";
import { hiddenNotice } from "#core/shared/ideas/notices";
import { refId, statusOf } from "#core/shared/ideas/records";
import { ideaOut } from "#core/shared/ideas/view";
import { sendIdeaNotices } from "#core/server/utils/idea-notify";
import { IDEA_FIELDS, ideaParam, ideasOrgId, loadIdeaAs, requireRunsIdeas } from "#core/server/utils/idea-reads";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const ideaId = ideaParam(event);
  const orgId = await ideasOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { viewer, idea, rows } = await loadIdeaAs(event, orgId, ideaId, {
    open: { collection: "hoa_idea_reports", filter: { idea: { _eq: ideaId }, organization: { _eq: orgId }, status: { _eq: "open" } }, fields: ["id"], limit: -1 },
  });
  requireRunsIdeas(viewer, "Hiding an idea");

  const checked = checkHideReason(raw?.reason);
  if (checked.ok === false) throw createError({ statusCode: 400, statusMessage: HIDE_REFUSAL_TEXT[checked.refusal], data: { reason: checked.refusal } });
  if (idea.is_hidden === true) return { idea: ideaOut(idea, viewer), hidden: true, changed: false, reportsActioned: 0, notified: 0 };

  const now = new Date().toISOString();
  const directus = getTypedDirectus();
  const updated: any = await directus.request(
    updateItem("hoa_ideas" as any, ideaId, { is_hidden: true, hidden_reason: checked.reason } as any, { fields: [...IDEA_FIELDS] } as any)
  );
  const reportIds = (rows.open ?? []).map((r: any) => String(r.id)).filter(Boolean);
  if (reportIds.length) {
    await directus.request(
      updateItems("hoa_idea_reports" as any, reportIds, { status: "actioned", resolved_by: userId, resolved_at: now, resolution_note: checked.reason } as any)
    );
  }
  const status = statusOf(idea.status) ?? "submitted";
  await directus.request(
    createItem("hoa_idea_events" as any, { idea: ideaId, organization: orgId, from_status: status, to_status: status, note: hideEventNote(checked.reason), actor: userId, at: now } as any, { fields: ["id"] } as any)
  );
  const notified = await sendIdeaNotices(
    orgId,
    ideaId,
    [hiddenNotice({ ideaId, title: idea.title, reason: checked.reason, actorUserId: userId, authorUserId: refId(idea.user_created) })],
    userId
  );
  return { idea: ideaOut({ ...idea, ...(updated ?? { is_hidden: true, hidden_reason: checked.reason }) }, viewer), hidden: true, changed: true, reportsActioned: reportIds.length, notified };
});
