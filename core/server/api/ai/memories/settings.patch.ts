// PATCH /api/ai/memories/settings — body { orgId, person?: boolean, community?: boolean }.
// `person` is the signed-in person's own switch (their profile); `community` is
// the community's, for admins only. Off means nothing is read and nothing is
// written. No model is called.

import { callerFrom, readSwitches, setCommunitySwitch, setPersonSwitch } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event);
  const orgId = String(body?.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const wantsPerson = typeof body?.person === "boolean";
  const wantsCommunity = typeof body?.community === "boolean";
  if (!wantsPerson && !wantsCommunity) throw createError({ statusCode: 400, message: "person or community must be true or false" });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  if (wantsCommunity && !actors.includes("admin")) {
    throw createError({ statusCode: 403, message: "Only an admin can turn memory off for the community" });
  }
  if (wantsPerson) await setPersonSwitch(caller.userId, orgId, body.person);
  if (wantsCommunity) await setCommunitySwitch(orgId, body.community);
  const s = await readSwitches(orgId, caller.userId);
  return { switches: { community: s.community, person: s.person } };
});
