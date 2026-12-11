// POST /api/ops/communities/:id/payments-mode — put a community's payments in
// Stripe test mode, or take them out. App Admin only (`billing.write`).
//
// Body: testMode (boolean), reason, requestId, confirmed.
//
// Sets `hoa_organizations.payments_test_mode` (docs/spec-payments-exact.md §7,
// package 1.10). This route is its only writer. A test community runs Stripe in
// test mode whatever the platform does: test keys, test connected account, test
// webhook events; its payments are written `livemode = false` and are never
// platform revenue.
//
// The wall (core/shared/billing/stripe-mode.ts `modeSwitchRefusal`):
//   - to test: refused while the community has any live payment;
//   - to live: refused while it has test payments (reset its test data first);
//   - either way, refused while it holds a connected account and the switch
//     changes the mode it runs in (the one account field stays single-mode, D-E).
// The public demo stays out of test mode: it keeps refusing payments (plan §10
// item 9).
//
// Until scripts/add-payment-fee-fields.ts is applied (PAYMENT_FEE_FIELDS=1) the
// field does not exist and the route answers 409 without reading it.
import { readItem, readItems, updateItem } from "@directus/sdk";
import { z } from "zod";
import { beginOpsAction, runOpsAction } from "#core/server/utils/ops-actions";
import { isStripeLiveMode, paymentModeFieldsOn } from "#core/server/utils/stripe";
import { MODE_SWITCH_MESSAGE, modeOfOrg, modeSwitchRefusal } from "#core/shared/billing/stripe-mode";

const schema = z.object({ testMode: z.boolean({ message: "Say whether payments should be in test mode." }) });

export default defineEventHandler(async (event) => {
  const { actor, body } = await beginOpsAction(event, schema);
  const id = getRouterParam(event, "id") ?? "";

  return runOpsAction<{ testMode: boolean; mode?: "test" | "live" }>({
    actor,
    action: body.testMode ? "payments_test_on" : "payments_test_off",
    targetId: id,
    body,
    perform: async () => {
      if (!paymentModeFieldsOn()) {
        throw createError({
          statusCode: 409,
          message: "Test mode isn't available yet: the payment fields script hasn't been applied.",
          data: { reason: "fields_not_applied" },
        });
      }
      const directus = getTypedDirectus();
      const org = (await directus
        .request(
          readItem("hoa_organizations", id, {
            fields: ["id", "name", "slug", "is_demo", "payments_test_mode", "stripe_connect_account_id"] as any,
          })
        )
        .catch(() => null)) as {
        id: string;
        name?: string | null;
        slug?: string | null;
        is_demo?: boolean | null;
        payments_test_mode?: boolean | null;
        stripe_connect_account_id?: string | null;
      } | null;
      if (!org) throw createError({ statusCode: 404, message: "Community not found" });
      const name = org.name || org.slug || org.id;

      if ((org.payments_test_mode === true) === body.testMode) {
        return { result: { testMode: body.testMode }, unchanged: true as const };
      }
      if (body.testMode && org.is_demo) {
        throw createError({
          statusCode: 409,
          message: "The public demo keeps refusing payments; it can't go into test mode.",
          data: { reason: "demo" },
        });
      }

      const platformLive = isStripeLiveMode();
      const from = modeOfOrg(org, platformLive);
      const to = modeOfOrg({ payments_test_mode: body.testMode }, platformLive);
      // One read: a payment of the mode the switch must not carry over.
      // To test, any live payment; to live, any test payment.
      const blocking = (await directus.request(
        readItems("payment_transactions", {
          filter: { organization: { _eq: org.id }, livemode: { _eq: to === "test" } },
          fields: ["id"],
          limit: 1,
        } as any)
      )) as unknown as { id: string }[];
      const refusal = modeSwitchRefusal({
        from,
        to,
        liveTransactions: to === "test" ? blocking.length : 0,
        testTransactions: to === "live" ? blocking.length : 0,
        hasConnectAccount: !!org.stripe_connect_account_id,
      });
      if (refusal) {
        throw createError({ statusCode: 409, message: MODE_SWITCH_MESSAGE[refusal], data: { reason: refusal } });
      }

      await directus.request(updateItem("hoa_organizations", org.id, { payments_test_mode: body.testMode } as any));
      return {
        result: { testMode: body.testMode, mode: to },
        audit: {
          summary: body.testMode
            ? `Put ${name}'s payments in Stripe test mode.`
            : `Took ${name}'s payments out of test mode; they run in ${to} mode.`,
          organization: org.id,
          organizationName: name,
          before: { payments_test_mode: org.payments_test_mode === true },
          after: { payments_test_mode: body.testMode },
        },
      };
    },
  });
});
