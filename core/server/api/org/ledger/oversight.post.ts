/**
 * POST /api/org/ledger/oversight — change who can see and check the books (docs/spec-month-close.md §7; package Y.3).
 * Admin or board member. One of:
 *   { orgId, action: "set", member | group, grants: [...], preset? }   exactly these grants for that holder
 *   { orgId, action: "make_group", name, members: [...] }
 *   { orgId, action: "group_members", group, members: [...] }
 *   { orgId, action: "end_group", group }
 */
import { z } from "zod";
import { createGroup, endGroup, setGrants, setGroupMembers } from "#core/server/utils/oversight";
import { requireOversightEditor } from "#core/server/utils/oversight-access";
import { closeRefusalToHttp, ledgerDirectus } from "#core/server/utils/month-close-route";
import { OVERSIGHT_GRANTS } from "#core/shared/ledger/close/grants";

const grants = z.array(z.enum(OVERSIGHT_GRANTS));
const body = z.discriminatedUnion("action", [
  z.object({ orgId: z.string().min(1), action: z.literal("set"), member: z.string().optional(), group: z.string().optional(), grants, preset: z.string().max(60).nullish() }),
  z.object({ orgId: z.string().min(1), action: z.literal("make_group"), name: z.string().min(1).max(120), members: z.array(z.string()).default([]) }),
  z.object({ orgId: z.string().min(1), action: z.literal("group_members"), group: z.string().min(1), members: z.array(z.string()) }),
  z.object({ orgId: z.string().min(1), action: z.literal("end_group"), group: z.string().min(1) }),
]);

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the form." });
  const b = parsed.data;
  const { ctx, userId } = await requireOversightEditor(event, b.orgId);
  const client = ledgerDirectus();
  try {
    if (b.action === "set") await setGrants(client, ctx, userId, { member: b.member, group: b.group }, b.grants, b.preset);
    else if (b.action === "make_group") await createGroup(client, ctx, userId, b.name, b.members);
    else if (b.action === "group_members") await setGroupMembers(client, ctx, userId, b.group, b.members);
    else await endGroup(client, ctx, userId, b.group);
  } catch (e) {
    closeRefusalToHttp(e);
  }
  return { ok: true };
});
