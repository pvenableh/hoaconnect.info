/** GET /api/org/projects/:id/payments?orgId&q — past bank payments that could be connected to this project. */
import { paymentChoices } from "#core/server/utils/project-payments";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  const { orgId, q } = getQuery(event);
  if (!id || !orgId) throw createError({ statusCode: 400, message: "id and orgId are required" });
  return paymentChoices(event, String(orgId), id, String(q ?? ""));
});
