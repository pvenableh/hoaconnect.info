// POST /api/ops/communities/:id/payments-reset — "Reset test data". App Admin only
// (`billing.write`). Returns a test community to its seeded state: charges,
// payments, allocations, saved (autopay) methods and deposits are deleted (in
// the seeded community also what walks leave: plans, links, opening balances,
// payouts), then the seeded charges, payment states and settings are written
// again (core/shared/test-community/seed.ts, the same code as
// scripts/seed-test-community.ts).
//
// Refuses any community that is not in test mode, and the public demo
// (spec-payments-exact §8; plan §10 item 9). Test data only: a community that
// ever held a live payment is refused too, whatever its flag says.
import { z } from "zod";
import { beginOpsAction, runOpsAction } from "#core/server/utils/ops-actions";
import { ensureTestCard, resetTestData } from "#core/shared/test-community/seed";
import { payLinkKeys } from "#core/shared/billing/pay-link-token";
import { getStripeForMode } from "#core/server/utils/stripe";

export default defineEventHandler(async (event) => {
  const { actor, body } = await beginOpsAction(event, z.object({}));
  const id = getRouterParam(event, "id") ?? "";

  return runOpsAction({
    actor,
    action: "payments_test_reset",
    targetId: id,
    body,
    perform: async () => {
      const config = useRuntimeConfig();
      const baseUrl = String(config.directus.url || "");
      const token = String(config.directus.staticToken || "");
      if (!baseUrl || !token) throw createError({ statusCode: 500, message: "Directus is not configured." });
      const ctx = { baseUrl, token, dry: false, log: () => {} };

      const get = async (path: string) => {
        const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw createError({ statusCode: 502, message: "Couldn't read the community." });
        return (await res.json())?.data;
      };
      const org = await get(`/items/hoa_organizations/${encodeURIComponent(id)}?fields=id,name,slug,is_demo,payments_test_mode,timezone`).catch(() => null);
      if (!org) throw createError({ statusCode: 404, message: "Community not found" });
      if (org.is_demo) {
        throw createError({ statusCode: 409, message: "The public demo keeps refusing payments; it has no test data to reset.", data: { reason: "demo" } });
      }
      if (org.payments_test_mode !== true) {
        throw createError({ statusCode: 409, message: "Only a community in test mode can be reset.", data: { reason: "not_test_mode" } });
      }
      const live = await get(`/items/payment_transactions?filter[organization][_eq]=${encodeURIComponent(id)}&filter[livemode][_eq]=true&fields=id&limit=1`);
      if (Array.isArray(live) && live.length) {
        throw createError({ statusCode: 409, message: "This community has a live payment on record; it can't be reset.", data: { reason: "live_payment" } });
      }

      const today = new Intl.DateTimeFormat("en-CA", { timeZone: org.timezone || "America/New_York" }).format(new Date());
      const result = await resetTestData(ctx, { id: org.id, slug: org.slug }, today, {
        payLinkKey: payLinkKeys(String(config.payLinkSecret || ""))[0] ?? null,
        // Test mode by name: this community is in test mode (checked above), whatever the platform is in.
        card: async (account, who) => {
          try {
            return await ensureTestCard(getStripeForMode("test"), account, who);
          } catch (e) {
            console.warn("[payments-reset] no test card, autopay left out:", (e as Error).message);
            return null;
          }
        },
      });
      const name = org.name || org.slug || org.id;
      const total = Object.values(result.cleared).reduce((a, b) => a + b, 0);
      return {
        result,
        audit: {
          summary: `Reset ${name}'s test data: ${total} rows cleared, ${result.charges} seeded charges written.`,
          organization: org.id,
          organizationName: name,
          before: result.cleared,
          after: { charges: result.charges, reseeded: result.reseeded },
        },
      };
    },
  });
});
