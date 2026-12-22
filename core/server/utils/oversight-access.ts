/** Who may change the grants: an admin or a board member (spec §8, "written through one settings route"). */
import type { H3Event } from "h3";
import { requireCloseContext } from "./month-close-route";
import type { CloseContext } from "./month-close";

export async function requireOversightEditor(event: H3Event, orgId: string): Promise<{ ctx: CloseContext; userId: string }> {
  const ctx = await requireCloseContext(event, orgId);
  const admin = await checkAdminAccess(event, orgId).then((r: { isAdmin?: boolean }) => !!r?.isAdmin, () => false);
  if (!admin && !ctx.actor?.officerOrBoard) throw createError({ statusCode: 403, message: "Only an admin or a board member can change who can see the books." });
  const session = await requireUserSession(event);
  return { ctx, userId: String((session.user as { id?: unknown }).id ?? "") };
}
