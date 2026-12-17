// PATCH /api/ai/memories/settings — body { orgId, person?: boolean, community?: boolean,
// background?: boolean, backgroundCap?: number | null } (the last two admin only).
// `person` is the signed-in person's own switch (their profile); `community` is
// the community's, for admins only. Off means nothing is read and nothing is
// written. No model is called.

import { callerFrom, parseBackgroundCap, readBackground, readSwitches, setBackground, setCommunitySwitch, setPersonSwitch } from "#core/server/utils/ai-memory";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event);
  const orgId = String(body?.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const wantsPerson = typeof body?.person === "boolean";
  const wantsCommunity = typeof body?.community === "boolean";
  // Background learning: the switch, and the daily ceiling in credits (empty: the default).
  const wantsBackground = typeof body?.background === "boolean";
  const wantsCap = !!body && Object.prototype.hasOwnProperty.call(body, "backgroundCap");
  if (!wantsPerson && !wantsCommunity && !wantsBackground && !wantsCap) throw createError({ statusCode: 400, message: "person or community must be true or false" });
  const cap = wantsCap ? parseBackgroundCap(body.backgroundCap) : null;
  if (cap && !cap.ok) throw createError({ statusCode: 400, message: "The daily limit must be a whole number of credits from 0 to 100,000, or empty." });
  const actors = await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "assistant", orgId);

  const caller = callerFrom(session, orgId, actors);
  if (wantsCommunity && !actors.includes("admin")) {
    throw createError({ statusCode: 403, message: "Only an admin can turn memory off for the community" });
  }
  if ((wantsBackground || wantsCap) && !actors.includes("admin")) {
    throw createError({ statusCode: 403, message: "Only an admin can change background learning" });
  }
  if (wantsBackground || wantsCap) {
    await setBackground(orgId, { ...(wantsBackground ? { enabled: body.background } : {}), ...(cap?.ok ? { cap: cap.cap } : {}) });
  }
  if (wantsPerson) await setPersonSwitch(caller.userId, orgId, body.person);
  if (wantsCommunity) await setCommunitySwitch(orgId, body.community);
  const s = await readSwitches(orgId, caller.userId);
  return {
    switches: { community: s.community, person: s.person },
    ...(actors.includes("admin") ? { background: await readBackground(orgId) } : {}),
  };
});
