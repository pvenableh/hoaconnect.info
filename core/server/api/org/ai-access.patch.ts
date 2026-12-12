/**
 * PATCH /api/org/ai-access — set the audience of one or more surfaces. Body
 * `{ orgId, audiences: { ask?: string[], … } }`; surfaces not named keep what
 * is stored. Admin or billing account owner. No ledger entry: assistant
 * settings stay out of the community ledger (docs/plan-ai-access.md P3; the
 * operator's trail is P8).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { AI_SURFACES, normalizePolicy } from "#core/shared/ai/access";
import { readAsAiAdmin } from "#core/server/utils/ai-access-admin";
import { requireOrgId } from "#core/server/utils/area-reads";
import { featureOrgFor } from "#core/server/utils/features";

const groups = z.array(z.string()).max(20).optional();
const bodySchema = z.object({
  orgId: z.string().trim().min(1).max(64),
  audiences: z
    .object(Object.fromEntries(AI_SURFACES.map((s) => [s, groups])) as Record<(typeof AI_SURFACES)[number], typeof groups>)
    .strict()
    .refine((a) => Object.values(a).some((v) => v !== undefined), "Name at least one surface."),
});

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const orgId = requireOrgId(parsed.data.orgId);

  await readAsAiAdmin(event, orgId, {});
  const stored = normalizePolicy((await featureOrgFor(event, orgId)).ai_access);
  const sent = Object.fromEntries(Object.entries(parsed.data.audiences).filter(([, v]) => v !== undefined));
  const policy = normalizePolicy({ ...stored, audiences: { ...stored.audiences, ...sent } });

  await getTypedDirectus().request(updateItem("hoa_organizations" as any, orgId, { ai_access: policy } as any));
  return { policy };
});
