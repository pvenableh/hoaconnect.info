/**
 * POST /api/org/polls/:id/share — `{ orgId|slug, shared }`: share a draft as
 * "Coming to a vote", or stop (docs/spec-decision-track.md, slice 4). A shared
 * draft stays a draft: the members it is put to read it and ask questions,
 * nobody votes, and its options can still be changed. Nobody is told by
 * sharing it; opening it tells them. 409 once the decision has opened. Who:
 * whoever runs decisions.
 */
import { updateItem } from "@directus/sdk";
import { loadDecisionToEdit } from "#core/server/utils/decision-reads";

export default defineEventHandler(async (event) => {
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>;
  const pollId = decisionParam(event);
  const orgId = await decisionOrgId({ orgId: body.orgId, slug: body.slug });
  if (typeof body.shared !== "boolean") throw createError({ statusCode: 400, statusMessage: "Say whether to share it." });

  const { poll } = await loadDecisionToEdit(event, orgId, pollId, {} as Record<string, never>, { draftOnly: true });
  const sharedAt = body.shared ? (poll.shared_at ?? new Date().toISOString()) : null;
  await getTypedDirectus().request(updateItem("hoa_polls", pollId, { shared_at: sharedAt } as any));
  return { id: pollId, shared_at: sharedAt };
});
