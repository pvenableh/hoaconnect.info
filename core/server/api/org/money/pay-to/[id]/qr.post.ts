/**
 * POST /api/org/money/pay-to/[id]/qr?orgId= — the Zelle code image the bank
 * issued (docs/spec-payment-options.md §5): multipart `file`, PNG or JPEG up to
 * 1 MB, type read from the bytes, re-encoded as PNG (drops metadata), kept in
 * the community's records folder. Admin only.
 */
import sharp from "sharp";
import { paymentContext } from "#core/server/utils/payment-settings";
import { updatePayTo } from "#core/server/utils/pay-to-write";
import { storeRecordUpload } from "#core/server/utils/private-uploads";

export const QR_MAX_BYTES = 1024 * 1024;

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const ctx = await paymentContext(event, orgId, "admin", { write: true });
  const id = String(getRouterParam(event, "id") ?? "");
  if (!ctx.payTo.some((a) => String(a.id) === id)) throw createError({ statusCode: 404, message: "That account wasn't found." });
  const part = (await readMultipartFormData(event))?.find((p) => p.name === "file");
  const stored = await storeRecordUpload(orgId, ctx.userId, part, {
    record: "zelleQr",
    accept: ["png", "jpeg"],
    maxBytes: QR_MAX_BYTES,
    missing: "Choose the image of your Zelle code.",
    wrongKind: "The code has to be a PNG or JPEG picture.",
    tooBig: "That picture is over 1 MB. Save a smaller copy and try again.",
    fallbackName: "zelle-code",
    prepare: async (bytes, _type, filename) => ({
      bytes: await sharp(bytes).resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true }).png().toBuffer(),
      filename: filename.replace(/\.[a-z0-9]+$/i, ".png"),
    }),
  });
  await updatePayTo(event, ctx, id, {}, { zelle_qr: stored.id });
  return { qr: true };
});
