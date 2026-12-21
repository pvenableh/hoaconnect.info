/** GET /api/org/money/pay-to/[id]/qr.png?orgId= — the code image, never cached by a shared cache. */
import { paymentContext, refId } from "#core/server/utils/payment-settings";
import { streamDirectusFile } from "#core/server/utils/asset-stream";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const ctx = await paymentContext(event, orgId, "admin");
  const id = String(getRouterParam(event, "id") ?? "");
  const file = refId(ctx.payTo.find((a) => String(a.id) === id)?.zelle_qr);
  if (!file) throw createError({ statusCode: 404, message: "No code for this account." });
  return streamDirectusFile(event, { id: file, filename_download: "zelle-code.png" }, { transforms: false });
});
