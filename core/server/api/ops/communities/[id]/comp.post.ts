// POST /api/ops/communities/:id/comp — mark a community free (comp), or take
// that away. App Admin only (`billing.write`).
//
// Body: reason, requestId, confirmed, free = true | false.
//
// Sets `hoa_organizations.is_free_account`, which entitlement reads first: a
// free community has access whatever its status. Stripe is untouched, so a
// community that still has a running subscription keeps being charged until
// it's canceled; the answer says so (`stillBilled`). An agency-billed
// community's access comes from its billing account, so it isn't changed here.
import { readItem, updateItem } from "@directus/sdk";
import { z } from "zod";
import { beginOpsAction, loadOpsCommunityBilling, runOpsAction } from "#core/server/utils/ops-actions";
import { addonPriceIds } from "#core/server/utils/addon-prices";
import { applyPhoneAddonChange } from "#core/server/utils/phone-lifecycle";
import { getStripe } from "#core/server/utils/stripe";
import { activeAddonsFromPrices } from "#core/shared/billing/addons";
import { phoneAddonsAfterReconcile, phoneAddonsOf } from "#core/shared/phone/addons";

/**
 * A community that stops being free keeps its phone line only if it pays for
 * it: no Stripe event would come to say otherwise. The line is held as when an
 * admin turns it off, so the number is safe for 30 days. Throws when Stripe
 * cannot be read, before anything is written. Null when the phone line is off.
 */
async function phoneAfterFree(orgId: string, subscriptionId: string | null | undefined): Promise<{ before: unknown; after: Record<string, boolean> } | null> {
  const org = (await getTypedDirectus().request(readItem("hoa_organizations", orgId, { fields: ["active_addons"] as any }))) as any;
  const before = org?.active_addons ?? {};
  if (!phoneAddonsOf(before).phone_line && !phoneAddonsOf(before).phone_voice) return null;
  let paid: Record<string, boolean> = {};
  if (subscriptionId) {
    const sub = (await getStripe()
      .subscriptions.retrieve(subscriptionId)
      .catch((e: any) => {
        if (e?.code === "resource_missing") return null; // no such subscription: nothing is paid
        throw e;
      })) as any;
    if (CHARGING.has(sub?.status ?? "")) paid = activeAddonsFromPrices((sub.items?.data ?? []).map((i: any) => i.price?.id), addonPriceIds());
  }
  const phone = phoneAddonsAfterReconcile({ is_free_account: false }, "active", paid);
  const after = { ...(before as Record<string, boolean>) };
  for (const key of ["phone_line", "phone_voice"] as const) {
    if (phone[key]) after[key] = true;
    else delete after[key];
  }
  return { before, after };
}

const schema = z.object({ free: z.boolean({ message: "Say whether it should be free." }) });

/** Subscription statuses Stripe will still invoice. */
const CHARGING = new Set(["active", "trialing", "past_due", "unpaid", "incomplete"]);

export default defineEventHandler(async (event) => {
  const { actor, body } = await beginOpsAction(event, schema);
  const id = getRouterParam(event, "id") ?? "";

  return runOpsAction({
    actor,
    action: body.free ? "comp_on" : "comp_off",
    targetId: id,
    body,
    perform: async () => {
      const c = await loadOpsCommunityBilling(id);
      if (c.account) {
        throw createError({
          statusCode: 409,
          message: `${c.org.name} is billed through ${c.account.name}; its billing account decides access.`,
        });
      }
      // Asked of Stripe, not of the Directus status, which can say "trial" over a
      // canceled subscription. Unknown (null) when Stripe can't be read.
      let stillBilled: boolean | null = false;
      if (body.free && c.subscriptionId) {
        const sub = (await getStripe()
          .subscriptions.retrieve(c.subscriptionId)
          .catch(() => null)) as { status?: string } | null;
        stillBilled = sub ? CHARGING.has(sub.status ?? "") : null;
      }
      if (c.org.is_free_account === body.free) {
        return { result: { free: body.free, stillBilled }, unchanged: true as const };
      }

      const phone = body.free ? null : await phoneAfterFree(c.org.id, c.subscriptionId);
      await getTypedDirectus().request(
        updateItem("hoa_organizations", c.org.id, { is_free_account: body.free, ...(phone ? { active_addons: phone.after } : {}) } as any)
      );
      if (phone) await applyPhoneAddonChange(c.org.id, phone.before, phone.after);
      return {
        result: { free: body.free, stillBilled },
        audit: {
          summary: body.free
            ? `Marked ${c.org.name} free.${stillBilled ? " Its Stripe subscription is still running." : ""}`
            : `${c.org.name} is no longer free; its subscription status decides access again.`,
          organization: c.org.id,
          organizationName: c.org.name,
          stripe: { subscription: c.subscriptionId, customer: c.customerId },
          before: { is_free_account: c.org.is_free_account, subscription_status: c.org.subscription_status },
          after: { is_free_account: body.free, subscription_status: c.org.subscription_status },
        },
      };
    },
  });
});
