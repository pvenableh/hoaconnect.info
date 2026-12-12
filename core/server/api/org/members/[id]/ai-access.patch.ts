/**
 * PATCH /api/org/members/:id/ai-access — one member's override. Body
 * `{ orgId, override: { "*"?, ask?, …: "allow" | "deny" } | null }`; null or
 * empty clears it. The member is read through the org filter (404 for another
 * community's). Refused on an admin, who always has access, and for a surface
 * the member's role can't hold. Admin or billing account owner; no ledger entry.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { AI_SURFACES, surfacesForRole } from "#core/shared/ai/access";
import { aiPeopleFrom, aiPeopleSpecs, readAsAiAdmin } from "#core/server/utils/ai-access-admin";
import { recordAiSettingsChange } from "#core/server/utils/ai-activity";
import { requireOrgId } from "#core/server/utils/area-reads";

const choice = z.enum(["allow", "deny"]).optional();
const bodySchema = z.object({
  orgId: z.string().trim().min(1).max(64),
  override: z
    .object(Object.fromEntries(["*", ...AI_SURFACES].map((k) => [k, choice])) as Record<"*" | (typeof AI_SURFACES)[number], typeof choice>)
    .strict()
    .nullable(),
});

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  if (!id) throw createError({ statusCode: 400, message: "id is required" });
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the choices: each is allow or deny." });
  const orgId = requireOrgId(parsed.data.orgId);

  const rows = await readAsAiAdmin(event, orgId, aiPeopleSpecs(orgId, id));
  const person = aiPeopleFrom(orgId, rows)[0];
  if (!person) throw createError({ statusCode: 404, message: "No such member in this community." });
  if (person.admin) throw createError({ statusCode: 409, message: "Admins always have access to the assistant." });

  const override = Object.fromEntries(Object.entries(parsed.data.override ?? {}).filter(([, v]) => v));
  const allowed: string[] = surfacesForRole(person.who);
  const above = Object.keys(override).filter((k) => (k === "*" ? !allowed.length : !allowed.includes(k)));
  if (above.length) {
    throw createError({
      statusCode: 400,
      message: allowed.length ? "Their role can't use that, whatever is set here." : "Only an active member can have assistant access.",
    });
  }

  const stored = Object.keys(override).length ? override : null;
  await getTypedDirectus().request(updateItem("hoa_members" as any, id, { ai_access: stored } as any));
  await recordAiSettingsChange({
    orgId,
    actorId: (session.user as any)?.id ?? null,
    kind: "member_override",
    subjectMemberId: id,
    before: Object.keys(person.override).length ? person.override : null,
    after: stored,
  });
  return { person: { ...person, override } };
});
