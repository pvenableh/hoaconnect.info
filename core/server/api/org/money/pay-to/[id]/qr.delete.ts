/** DELETE /api/org/money/pay-to/[id]/qr?orgId= — stop showing the code. Admin only. */
import { paymentContext } from "#core/server/utils/payment-settings";
import { updatePayTo } from "#core/server/utils/pay-to-write";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const ctx = await paymentContext(event, orgId, "admin", { write: true });
  await updatePayTo(event, ctx, String(getRouterParam(event, "id") ?? ""), {}, { zelle_qr: null });
  return { qr: false };
});
