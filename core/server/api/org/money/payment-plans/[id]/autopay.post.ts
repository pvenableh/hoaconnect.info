/**
 * POST /api/org/money/payment-plans/[id]/autopay — { orgId, autopay }
 * (docs/spec-payment-plans.md §6): whether autopay pays each of the plan's
 * payments, changed from the plan card. Autopay itself stays the separate
 * authorization the owner signed; without one this carries nothing.
 *
 * Guards, in order: a member of the community → the plan's own member (nobody
 * turns autopay on for someone else) → Payments → QuickBooks → the demo → the
 * plan still asked or running (409).
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { loadPlan, refusePlanWrite } from "#core/server/utils/payment-plans";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), autopay: z.boolean() }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, autopay } = parsed.data;
  const own = (await requireMembership(event, orgId)) as { memberId?: string | null };
  const plan = await loadPlan(orgId, String(getRouterParam(event, "id") || ""));
  if (!own.memberId || String(own.memberId) !== plan.member) {
    throw createError({ statusCode: 403, message: "Only the owner chooses autopay for their plan." });
  }
  await requireModule(event, orgId, "payments");
  await refusePlanWrite(orgId);
  if (plan.status !== "asked" && plan.status !== "active") {
    throw createError({ statusCode: 409, message: "This plan is over." });
  }
  await getTypedDirectus().request(updateItem("payment_plans" as any, plan.id, { autopay } as any));
  return { autopay };
});
