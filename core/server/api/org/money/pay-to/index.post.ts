/** POST /api/org/money/pay-to — a new place members send offline payments. Admin only. */
import { z } from "zod";
import { paymentContext } from "#core/server/utils/payment-settings";
import { createPayTo, PAY_TO_BODY } from "#core/server/utils/pay-to-write";

const body = z.object(PAY_TO_BODY).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await paymentContext(event, parsed.data.orgId, "admin", { write: true });
  return createPayTo(event, ctx, parsed.data);
});
