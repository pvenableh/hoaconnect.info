/** DELETE /api/org/money/setup/next?orgId= — drop a prepared change. */
import { updateItem } from "@directus/sdk";
import { paymentContext } from "#core/server/utils/payment-settings";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  await paymentContext(event, orgId, "admin", { write: true });
  await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { payment_setup_next: null } as never, { fields: ["id"] } as never));
  return { next: null };
});
