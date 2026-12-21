/** PUT /api/org/money/setup/next — keep a change prepared for its day (docs/spec-payment-options.md §6.5). Applies nothing. */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { isCalendarDay } from "#core/shared/receivables/record";
import { paymentContext } from "#core/server/utils/payment-settings";
import { SETUPS } from "#core/server/utils/setup-change";

const body = z.object({ orgId: z.string().min(1), to: z.string(), start: z.string() }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  const to = parsed.success ? SETUPS.find((s) => s === parsed.data.to) : undefined;
  if (!parsed.success || !to || !isCalendarDay(parsed.data.start)) throw createError({ statusCode: 400, message: "Pick the new setup and a start date." });
  const { orgId, start } = parsed.data;
  await paymentContext(event, orgId, "admin", { write: true });
  await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { payment_setup_next: { to, start } } as never, { fields: ["id"] } as never));
  return { next: { to, start } };
});
