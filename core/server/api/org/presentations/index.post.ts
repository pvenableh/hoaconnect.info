/**
 * POST /api/org/presentations — { orgId, title, description? }: a new draft
 * deck in the community, authored as the caller. Admin, the `meetings` grant,
 * or a helper or committee holding it.
 */
import { requireOrgId } from "#core/server/utils/area-reads";
import { createAsCaller } from "#core/server/utils/create-as";
import { deckCreateBody, deckOut, parsePresentationBody, requirePresentationsWork } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = requireOrgId(raw?.orgId);
  await requirePresentationsWork(event, orgId);
  const body = parsePresentationBody(deckCreateBody, raw);
  const created: any = await createAsCaller(event, "hoa_presentations", {
    organization: orgId,
    title: body.title,
    description: body.description || null,
    status: "draft",
    show_before_meeting: false,
  });
  return { presentation: deckOut(created) };
});
