/**
 * DELETE /api/org/money/my-methods/[id]?orgId= — remove one of the caller's
 * saved methods (docs/spec-payments-owner.md §3.5): detached on Stripe (the
 * community's connected account, where it was saved) and `status: disabled`.
 * Refused (409 `autopay_method`) while autopay uses it. Another member's row
 * is 404, as is a row already removed.
 *
 * Guards: membership, then `requireModule('payments')`; the demo is refused
 * (it would reach Stripe).
 */
import { readItems, updateItem } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") || "");
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId || !id) throw createError({ statusCode: 400, message: "orgId and id are required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (await isDemoOrg(orgId)) throw createError({ statusCode: 403, message: "Saved payment methods are disabled in the demo." });

  const directus = getTypedDirectus();
  const [row] = (await directus.request(
    readItems("payment_methods", {
      filter: { id: { _eq: id }, organization: { _eq: orgId }, member: { _eq: memberId ?? "" }, status: { _eq: "active" } },
      fields: ["id", "stripe_payment_method_id", "is_autopay", "organization.stripe_connect_account_id"] as any,
      limit: 1,
    }),
  )) as unknown as Array<{ id: string; stripe_payment_method_id?: string | null; is_autopay?: boolean | null; organization?: { stripe_connect_account_id?: string | null } | null }>;
  if (!memberId || !row) throw createError({ statusCode: 404, message: "No such saved payment method of yours." });
  if (row.is_autopay) {
    const message = "Autopay uses this account. Turn autopay off or choose another method first.";
    throw createError({ statusCode: 409, statusMessage: message, message, data: { reason: "autopay_method" } });
  }

  const account = row.organization?.stripe_connect_account_id ?? null;
  if (row.stripe_payment_method_id && account) {
    const { stripe } = await getStripeFor(orgId);
    try {
      await stripe.paymentMethods.detach(row.stripe_payment_method_id, undefined, { stripeAccount: account });
    } catch (err: any) {
      // Already detached or gone on Stripe: removing it here is still right.
      if (err?.code !== "resource_missing" && err?.code !== "payment_method_unexpected_state") throw err;
    }
  }
  await directus.request(updateItem("payment_methods", row.id, { status: "disabled" }));
  return { id: row.id, removed: true };
});
