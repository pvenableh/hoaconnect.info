/** POST /api/org/projects/:id/payments — `{ orgId, rowId, label, amount?, stepId? }`. Connect a past bank payment, or part of one. */
import { connectPayment } from "#core/server/utils/project-payments";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  const body = await readBody(event);
  if (!id || !body?.orgId) throw createError({ statusCode: 400, message: "id and orgId are required" });
  return { payment: await connectPayment(event, String(body.orgId), id, body) };
});
