/**
 * POST /api/org/money/notices/[id]/dismiss — whoever matches deposits sets an
 * open notice aside (docs/spec-payment-options.md §5). Nothing is booked.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { paymentContext } from "#core/server/utils/payment-settings";

const body = z.object({ orgId: z.string().min(1) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "orgId is required" });
  const { orgId } = parsed.data;
  const id = String(getRouterParam(event, "id") ?? "");
  const ctx = await paymentContext(event, orgId, "match", {
    write: true,
    more: { notice: { collection: "payment_notices", filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: ["id", "status"], limit: 1 } },
  });
  const row = ctx.read.notice?.[0];
  if (!row) throw createError({ statusCode: 404, message: "No such notice." });
  if (row.status !== "open") throw createError({ statusCode: 409, message: "That one has already been handled.", data: { reason: "not_open" } });
  await getTypedDirectus().request(
    updateItem("payment_notices" as never, id as never, { status: "dismissed", settled_by: ctx.userId, settled_at: new Date().toISOString() } as never),
  );
  return { ok: true };
});
