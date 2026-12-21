/**
 * POST /api/org/money/notices/[id]/withdraw — the member takes back an open
 * notice (docs/spec-payment-options.md §5). Another member's is a 404.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { waysMember } from "#core/server/utils/ways-to-pay";

const body = z.object({ orgId: z.string().min(1) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "orgId is required" });
  const who = await waysMember(event, parsed.data.orgId);
  const id = String(getRouterParam(event, "id") ?? "");
  const { notice } = await readItemsBatch({
    notice: { collection: "payment_notices", filter: { id: { _eq: id }, organization: { _eq: who.orgId }, member: { _eq: who.memberId } }, fields: ["id", "status"], limit: 1 },
  });
  const row = notice?.[0] as { status?: string } | undefined;
  if (!row) throw createError({ statusCode: 404, message: "No such notice of yours." });
  if (row.status !== "open") throw createError({ statusCode: 409, message: "That one has already been handled.", data: { reason: "not_open" } });
  await getTypedDirectus().request(
    updateItem("payment_notices" as never, id as never, { status: "withdrawn", settled_by: who.userId, settled_at: new Date().toISOString() } as never),
  );
  return { ok: true };
});
