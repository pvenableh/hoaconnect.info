// DELETE /api/ai/memories/:id?orgId= — Forget one memory. The row stays, marked
// forgotten and by whom. A person may forget their own; a board memory, an admin
// or an officer, or for 24 hours the person who taught it. Nothing changes while
// memory is off. No model is called.

import { callerFrom, forgetMemory, readSwitches } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const orgId = String(getQuery(event).orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  const switches = await readSwitches(orgId, caller.userId);
  const res = await forgetMemory({ ...caller, on: switches.on }, id);
  if (!res.success) throw createError({ statusCode: res.status ?? 400, message: res.error });
  return { id: res.receipt!.id, forgotten: true };
});
