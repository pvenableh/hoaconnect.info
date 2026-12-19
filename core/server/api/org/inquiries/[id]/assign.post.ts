/**
 * POST /api/org/inquiries/:id/assign — { orgId, userId }: give a request to
 * one of the people who work requests (`assigneesFrom`), or `userId: null` to
 * leave it unassigned (docs/plan-ux-rollout.md W7.1). Used by the queue's
 * swipe Assign, its selection and the board's drag-to-person strip, on
 * `admin/requests` and `manage/inquiries` alike.
 *
 * Admin, the `inquiries` area, or `violations` for a violation
 * (readAreaRequest); 404 outside that scope; 422 for someone not on the list.
 * The request and the people ride in one batch with the access snapshot.
 * Writes `assigned_to` and an internal note naming who has it now.
 */
import { z } from "zod";
import { requireOrgId } from "#core/server/utils/area-reads";
import { readAreaRequest, writeAreaRequest } from "#core/server/utils/area-requests";
import { assigneeRoles, assigneeSpecs, assigneesFrom } from "#core/server/utils/request-assignees";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";
import { createAs } from "#core/server/utils/create-as";

const Body = z.object({ orgId: z.string().optional(), userId: z.string().trim().min(1).nullable() });

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const parsed = Body.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Invalid body" });

  const roles = assigneeRoles();
  const { rows } = await readAreaRequest(event, orgId, id, assigneeSpecs(orgId, roles));
  const { userId } = parsed.data;
  const person = userId ? assigneesFrom(rows, roles).find((p) => p.id === userId) : null;
  if (userId && !person) throw createError({ statusCode: 422, message: "That person does not work requests here." });

  // The save-time check (plan §3.2): the page sends the date_updated it loaded.
  await assertUnchanged("hoa_requests", id, raw?.expect && typeof raw.expect === "object" ? raw.expect : null);
  const updated = await writeAreaRequest(orgId, id, { assigned_to: userId });
  await noteSave(event, orgId, "hoa_requests", id);

  const session = await requireUserSession(event);
  try {
    await createAs(
      "hoa_comments",
      {
        status: "published",
        target_collection: "hoa_requests",
        target_id: id,
        organization: orgId,
        is_internal: true,
        body: person ? `<p><em>Assigned to <strong>${escapeHtml(person.name)}</strong></em></p>` : "<p><em>Unassigned</em></p>",
      },
      String(session.user?.id ?? "") || null
    );
  } catch (e) {
    console.warn("[inquiries/assign] note failed:", e);
  }

  return { request: updated, assignee: person };
});
