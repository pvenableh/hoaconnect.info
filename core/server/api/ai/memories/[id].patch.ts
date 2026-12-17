// PATCH /api/ai/memories/:id — body { orgId, scope: "me" | "board" }. "Keep This
// to Me" (the person who taught a board memory) or "Share With the Board" (the
// person whose own memory it is). Nothing changes while memory is off. No model
// is called.

import { callerFrom, memoryView, rescopeMemory, readSwitches } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const body = await readBody(event);
  const orgId = String(body?.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const scope = body?.scope === "me" || body?.scope === "board" ? body.scope : null;
  if (!scope) throw createError({ statusCode: 400, message: "scope must be me or board" });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  const switches = await readSwitches(orgId, caller.userId);
  const res = await rescopeMemory({ ...caller, on: switches.on }, id, scope);
  if (!res.success) throw createError({ statusCode: res.status ?? 400, message: res.error });
  return { memory: memoryView(res.memory!, caller) };
});
