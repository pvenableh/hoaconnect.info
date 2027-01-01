/** DELETE /api/org/projects/:id/payments/:paymentId?orgId — take a payment off the project. */
import { disconnectPayment } from "#core/server/utils/project-payments";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  const paymentId = getRouterParam(event, "paymentId");
  const orgId = String(getQuery(event).orgId || "");
  if (!id || !paymentId || !orgId) throw createError({ statusCode: 400, message: "id, paymentId and orgId are required" });
  await disconnectPayment(event, orgId, id, paymentId);
  return { ok: true };
});
