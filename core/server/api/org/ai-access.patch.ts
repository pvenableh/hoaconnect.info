/**
 * PATCH /api/org/ai-access — set the audience of one or more surfaces, the
 * per-person monthly limit, or "Help improve the assistant". Body `{ orgId,
 * audiences?: { ask?: string[], … }, member_monthly_credits?: number | null,
 * ai_improve_opt_in?: boolean }`; what is not named keeps what is stored. Admin
 * or billing account owner. No ledger entry: assistant settings stay out of the
 * community ledger (docs/plan-ai-access.md P3). The operator's trail records
 * what changed (§2.21).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { AI_SURFACES, normalizePolicy, type AiSurface } from "#core/shared/ai/access";
import { readAsAiAdmin } from "#core/server/utils/ai-access-admin";
import { recordAiSettingsChange, type AiSettingsKind } from "#core/server/utils/ai-activity";
import { requireOrgId } from "#core/server/utils/area-reads";
import { featureOrgFor } from "#core/server/utils/features";

const groups = z.array(z.string()).max(20).optional();
const bodySchema = z
  .object({
    orgId: z.string().trim().min(1).max(64),
    audiences: z
      .object(Object.fromEntries(AI_SURFACES.map((s) => [s, groups])) as Record<(typeof AI_SURFACES)[number], typeof groups>)
      .strict()
      .refine((a) => Object.values(a).some((v) => v !== undefined), "Name at least one surface.")
      .optional(),
    /** Credits one person may use in a month; null removes the limit. */
    member_monthly_credits: z.number().int().min(0).max(10_000_000).nullable().optional(),
    /** Off: turns are counted, their text is not kept. */
    ai_improve_opt_in: z.boolean().optional(),
  })
  .refine(
    (b) => b.audiences !== undefined || b.member_monthly_credits !== undefined || b.ai_improve_opt_in !== undefined,
    "Nothing to change.",
  );

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const orgId = requireOrgId(parsed.data.orgId);

  await readAsAiAdmin(event, orgId, {});
  const org = await featureOrgFor(event, orgId);
  const stored = normalizePolicy(org.ai_access);
  const sent = Object.fromEntries(Object.entries(parsed.data.audiences ?? {}).filter(([, v]) => v !== undefined));
  const cap = parsed.data.member_monthly_credits;
  const policy = normalizePolicy({
    ...stored,
    audiences: { ...stored.audiences, ...sent },
    ...(cap === undefined ? {} : { member_monthly_credits: cap }),
  });
  const wasOptedIn = org.ai_improve_opt_in !== false;
  const optIn = parsed.data.ai_improve_opt_in;
  const touchesPolicy = parsed.data.audiences !== undefined || cap !== undefined;

  await getTypedDirectus().request(
    updateItem("hoa_organizations" as any, orgId, {
      ...(touchesPolicy ? { ai_access: policy } : {}),
      ...(optIn === undefined ? {} : { ai_improve_opt_in: optIn }),
    } as any),
  );

  // Only what changed, as one trail row for the save.
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const changed: AiSettingsKind[] = [];
  const surfaces = Object.keys(sent).filter((s) => String(stored.audiences[s as AiSurface]) !== String(policy.audiences[s as AiSurface]));
  if (surfaces.length) {
    changed.push("audiences");
    before.audiences = Object.fromEntries(surfaces.map((s) => [s, stored.audiences[s as AiSurface]]));
    after.audiences = Object.fromEntries(surfaces.map((s) => [s, policy.audiences[s as AiSurface]]));
  }
  if (cap !== undefined && stored.member_monthly_credits !== policy.member_monthly_credits) {
    changed.push("member_cap");
    before.member_monthly_credits = stored.member_monthly_credits;
    after.member_monthly_credits = policy.member_monthly_credits;
  }
  if (optIn !== undefined && optIn !== wasOptedIn) {
    changed.push("improve_opt_in");
    before.ai_improve_opt_in = wasOptedIn;
    after.ai_improve_opt_in = optIn;
  }
  if (changed.length) {
    await recordAiSettingsChange({
      orgId,
      actorId: (session.user as any)?.id ?? null,
      kind: changed.length === 1 ? changed[0]! : "policy",
      before,
      after,
    });
  }
  return { policy, ai_improve_opt_in: optIn ?? wasOptedIn };
});
