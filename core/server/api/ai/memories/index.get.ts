// GET /api/ai/memories?orgId= — what the assistant remembers, for the review
// page: the board's memories and the signed-in person's own, in two lists, and
// the two switches. A board memory is read by everyone the community lets use the
// staff assistant; a money memory only by roles that see money. The lists show
// either way: the switches govern conversations, not this page. No model is called.

import { callerFrom, listMemories, memoryView } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  const { switches, board, mine } = await listMemories(caller);
  return {
    switches: { community: switches.community, person: switches.person },
    canSwitchCommunity: actors.includes("admin"),
    board: board.map((m) => memoryView(m, caller)),
    mine: mine.map((m) => memoryView(m, caller)),
  };
});
