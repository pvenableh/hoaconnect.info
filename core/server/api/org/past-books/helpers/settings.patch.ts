/**
 * PATCH /api/org/past-books/helpers/settings — { orgId, managersMayGrant }:
 * may a property manager grant past books helpers? The board decides (an
 * admin or a board seat); off unless set. One key in `modules`; a change
 * writes a board ledger line.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { setManagersMayGrant } from "#core/server/utils/past-helpers";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), managersMayGrant: z.boolean({ message: "Say whether managers may grant." }) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  return setManagersMayGrant(event, await bankOrgId(event, parsed.data.orgId), parsed.data.managersMayGrant);
});
