/**
 * GET /api/hoa/channels/dm-people?organization=<id> — who I may start a direct
 * message with: the inbox's "New message" picker (docs/plan-inbox-and-presence.md §2.3).
 *
 * The same people `/channels/dm` admits (org admins and active board members),
 * less me. Someone who may not send one gets `{ may: false, people: [] }`, so
 * the page can hide the button without a 403 in the console.
 *
 * → { may, people: [{ id, name }] }
 */
import { memberNamesFor } from "#core/server/utils/member-names";

export default defineEventHandler(async (event) => {
  const organization = String(getQuery(event)?.organization ?? "").trim();
  if (!organization) throw createError({ statusCode: 400, message: "organization is required" });

  const { userId } = await requireAuthenticatedUser(event);
  const enrollees = await getOrgChannelEnrollees(getTypedDirectus(), organization);
  if (!enrollees.some((e) => e.user === userId)) return { may: false, people: [] };

  const others = [...new Set(enrollees.map((e) => e.user).filter((u) => u && u !== userId))];
  const names = await memberNamesFor(organization, others);
  const people = others
    .map((id) => ({ id, name: names.get(id) || "Member" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { may: true, people };
});
