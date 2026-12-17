// POST /api/ai/actions/:id/feedback — why a proposal was skipped. The card
// offers four chips right after Skip (Wrong Details, Wrong Person, Not Now, Not
// Needed); the reason lands in `ai_actions.feedback` beside any edits, and
// lessons are computed from it by rule (core/shared/ai/lessons.ts).
//
// Body: { orgId, reason?, note? } with at least one of the two.
// Same gates as approve and reject. Only a `rejected` row takes a reason, never
// one the expiry sweep closed, and only the person who skipped it may give one.
// No model is called, so there is nothing to record as AI activity.

import { readItem, updateItem } from "@directus/sdk";
import { isAutoExpired } from "#core/shared/ai/actions";
import { rebuildLessons } from "#core/server/utils/ai-lessons";
import { readFeedback, readSkipNote, readSkipReason } from "#core/shared/ai/feedback";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = (session.user as any)?.id ?? null;
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const body = ((await readBody(event)) || {}) as { orgId?: unknown; reason?: unknown; note?: unknown };
  const orgId = String(body.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "notices", orgId);

  const reason = readSkipReason(body.reason);
  const note = readSkipNote(body.note);
  if (body.reason != null && body.reason !== "" && !reason) {
    throw createError({ statusCode: 400, message: "That isn't a reason the card offers." });
  }
  if (!reason && !note) throw createError({ statusCode: 400, message: "A reason or a note is required" });

  const directus = getTypedDirectus();
  const row = (await directus.request(
    readItem("ai_actions", id, {
      fields: ["id", "organization", "status", "approved_by", "error_message", "feedback"],
    } as any)
  )) as any;
  if (!row) throw createError({ statusCode: 404, message: "Action not found" });
  const rowOrg = typeof row.organization === "string" ? row.organization : row.organization?.id;
  if (String(rowOrg) !== orgId) throw createError({ statusCode: 404, message: "Action not found" });

  if (row.status !== "rejected" || isAutoExpired(row)) {
    throw createError({ statusCode: 409, message: "Only a skipped proposal takes a reason." });
  }
  const decidedBy = typeof row.approved_by === "object" ? row.approved_by?.id : row.approved_by;
  if (decidedBy && String(decidedBy) !== String(userId)) {
    throw createError({ statusCode: 403, message: "Only the person who skipped it can say why." });
  }

  const prior = row.feedback && typeof row.feedback === "object" ? row.feedback : {};
  const kept = readFeedback(prior);
  const feedback = {
    ...prior,
    edits: kept.edits ?? [],
    ...(reason ? { reason } : {}),
    ...(note ? { note } : {}),
  };
  await directus.request(updateItem("ai_actions", id, { feedback } as any));
  // A reason can complete a lesson ("3 of the last 4 as not needed").
  await rebuildLessons(userId, orgId);
  return { id, feedback };
});
