/**
 * Turn a paid add-on on or off on a community's band subscription (see
 * core/shared/billing/addons.ts). Shared by the storage toggle
 * (api/org/storage/addon.post.ts) and the connections toggle
 * (api/org/connections/addon.post.ts); each route checks who may ask and which
 * add-ons it takes, then calls this.
 *
 * Enabling adds a subscription item for the add-on's recurring Stripe Price at
 * the subscription's own interval (Stripe won't mix monthly and yearly items),
 * prorated; disabling removes whichever of its prices is there. The org's
 * `active_addons` map is written at once; the Stripe webhook reconciles it
 * too, so the two never drift.
 *
 * A free (comped) community (`is_free_account`) has full access without paying:
 * its add-ons are switched on the org directly and Stripe is never touched, so
 * nothing is charged. (If such a community still has a running subscription,
 * the webhook rebuilds `active_addons` from that subscription's items on its
 * next event; the ops comp answer already warns that it is still billed.)
 *
 * Refused: a demo community (403), no price configured (503, before Stripe is
 * read), turning one on with no paid subscription (409).
 */
import { readItem, updateItem } from "@directus/sdk";
import { ADDONS, addonPriceForInterval, subscriptionInterval, type AddonKey } from "#core/shared/billing/addons";
import { getStripe } from "#core/server/utils/stripe";
import { addonPriceIds } from "#core/server/utils/addon-prices";

export interface AddonToggle {
  addon: AddonKey;
  enabled: boolean;
  /** `active_addons` before and after the write. */
  before: Record<string, boolean>;
  after: Record<string, boolean>;
}

const mapOf = (v: unknown): Record<string, boolean> => (v && typeof v === "object" ? { ...(v as Record<string, boolean>) } : {});

export async function toggleAddon(orgId: string, addon: AddonKey, enabled: boolean): Promise<AddonToggle> {
  const admin = getTypedDirectus();
  const org = (await admin.request(
    readItem("hoa_organizations", orgId, {
      fields: ["id", "is_demo", "is_free_account", "stripe_customer_id", "stripe_subscription_id", "active_addons"],
    })
  )) as any;

  if (org?.is_demo) {
    throw createError({ statusCode: 403, statusMessage: "Add-ons are disabled in the demo." });
  }

  if (org?.is_free_account === true) return writeAddon(admin, orgId, org, addon, enabled);
  // Nothing is billed without a subscription, so there is nothing to ask Stripe to stop.
  if (!enabled && !org?.stripe_subscription_id) return writeAddon(admin, orgId, org, addon, enabled);

  const allPrices = addonPriceIds();
  const prices = allPrices[addon];
  if (!prices.month && !prices.year) {
    throw createError({
      statusCode: 503,
      statusMessage: `No Stripe price configured for the ${ADDONS[addon].name} add-on.`,
    });
  }

  const subscriptionId = org?.stripe_subscription_id as string | undefined;
  if (!subscriptionId) {
    throw createError({
      statusCode: 409,
      statusMessage: "Add-ons require an active paid subscription.",
    });
  }

  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const mine = new Set(Object.values(prices).filter(Boolean) as string[]);
  const existing = subscription.items.data.find((it) => mine.has(it.price.id));

  if (enabled && !existing) {
    const everyAddonPrice = new Set(
      Object.values(allPrices).flatMap((p) => Object.values(p)).filter(Boolean) as string[]
    );
    const interval = subscriptionInterval(subscription.items.data, everyAddonPrice);
    const priceId = addonPriceForInterval(prices, interval);
    if (!priceId) {
      throw createError({
        statusCode: 503,
        statusMessage: `No Stripe price configured for the ${ADDONS[addon].name} add-on on a plan billed every ${interval ?? "unknown interval"}.`,
      });
    }
    await stripe.subscriptionItems.create({
      subscription: subscriptionId,
      price: priceId,
      quantity: 1,
      proration_behavior: "create_prorations",
      metadata: { addon },
    });
  } else if (!enabled && existing) {
    await stripe.subscriptionItems.del(existing.id, {
      proration_behavior: "create_prorations",
    });
  }

  // Reflect the change on the org immediately (webhook also reconciles).
  return writeAddon(admin, orgId, org, addon, enabled);
}

/** Write the add-on into the org's `active_addons` map and answer before and after. */
async function writeAddon(
  admin: ReturnType<typeof getTypedDirectus>,
  orgId: string,
  org: { active_addons?: unknown } | null,
  addon: AddonKey,
  enabled: boolean
): Promise<AddonToggle> {
  const before = mapOf(org?.active_addons);
  const after = { ...before };
  if (enabled) after[addon] = true;
  else delete after[addon];

  await admin.request(updateItem("hoa_organizations", orgId, { active_addons: after } as Record<string, unknown>));
  return { addon, enabled, before, after };
}
