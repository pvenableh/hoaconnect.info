// GET /api/ai/memories?orgId= — what the assistant remembers, for the review
// page: the board's memories and the signed-in person's own, in two lists, and
// the two switches. A board memory is read by everyone the community lets use the
// staff assistant; a money memory only by roles that see money. The lists show
// either way: the switches govern conversations, not this page. No model is called.

import { readItems, updateItems } from "@directus/sdk";
import { normalizePolicy } from "#core/shared/ai/access";
import { backgroundFrom, callerFrom, listMemories, memoryView } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  const { switches, board, mine } = await listMemories(caller);
  // Whether the board's memories also reach management: the audience of the staff assistant.
  const [org] = (await getTypedDirectus().request(
    readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["id", "ai_access", "ai_background_enabled", "ai_background_daily_cap"], limit: 1 } as any),
  )) as any[];
  const managementReads = normalizePolicy(org?.ai_access).audiences.assistant.includes("management");
  const data = {
    managementReads,
    switches: { community: switches.community, person: switches.person },
    canSwitchCommunity: actors.includes("admin"),
    board: board.map((m) => memoryView(m, caller)),
    mine: mine.map((m) => memoryView(m, caller)),
    ...(actors.includes("admin") ? { background: backgroundFrom(org) } : {}),
  };
  // "Learned overnight" shows until the person has seen it: this response is the
  // sight, so the rows are stamped now (they still read as new in this one).
  const unseen = mine.filter((m) => (m.learned_via === "recap" || m.learned_via === "nightly") && !m.reviewed_at).map((m) => m.id);
  if (unseen.length) {
    try {
      await getTypedDirectus().request(updateItems("ai_memories" as any, unseen as any, { reviewed_at: new Date().toISOString() } as any));
    } catch (err: any) {
      console.warn("Could not mark learned memories as seen:", err?.message || err);
    }
  }
  return data;
});
