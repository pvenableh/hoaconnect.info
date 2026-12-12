/**
 * POST /api/org/funds/assessments/preview — { orgId, purpose, totalAmount,
 * split_method, co_owner_split?, installments: [{ dueDate, share? }] } (docs/spec-funds.md §4, Q8).
 * Admins only. Returns the plan the publish route would write, line for line
 * and cent for cent: per unit, per member and installment, with the total
 * check and the units left out for having no owner. Nothing is written.
 */
export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = previewAssessmentBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const body = parsed.data;
  await requireAdminAccess(event, body.orgId);
  await requireModule(event, body.orgId, "funds");

  const plan = buildPlan(await readAssessmentRows(body.orgId), body);
  return { plan, totalMatches: plan.totalCents === plan.requestedCents };
});
