/** PATCH /api/org/money/pay-to/[id] — change or archive one. Admin only; the default cannot be archived. */
import { z } from "zod";
import { paymentContext } from "#core/server/utils/payment-settings";
import { updatePayTo, PAY_TO_BODY } from "#core/server/utils/pay-to-write";

const body = z.object(PAY_TO_BODY).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await paymentContext(event, parsed.data.orgId, "admin", { write: true });
  return updatePayTo(event, ctx, String(getRouterParam(event, "id") ?? ""), parsed.data);
});
