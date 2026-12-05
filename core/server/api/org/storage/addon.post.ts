/**
 * POST /api/org/storage/addon  { addon, enabled }   (admin only)
 *
 * Toggle a paid storage add-on (see core/shared/billing/addons.ts) on the org's
 * existing band subscription. Enabling adds a subscription item for the add-on's
 * recurring Stripe Price at the subscription's own interval (Stripe won't mix
 * monthly and yearly items: $10/month or $100/year), prorated; disabling
 * removes whichever of its prices is there. The org's
 * `active_addons` map is updated immediately; the Stripe webhook reconciles it
 * too, so the two never drift.
 *
 * Requires an active paid subscription — add-ons can't attach to a free/trial
 * org with no Stripe subscription. Blocked for demo orgs. The Stripe work is
 * core/server/utils/addon-toggle.ts, shared with the connections toggle.
 */

import {
  resolveStorageContext,
  assertAdmin,
  invalidateOrgStorage,
} from "#core/server/utils/org-storage";
import { isStorageAddon } from "#core/shared/billing/addons";
import { toggleAddon } from "#core/server/utils/addon-toggle";

export default defineEventHandler(async (event) => {
  const ctx = await resolveStorageContext(event);
  assertAdmin(ctx);

  const body = await readBody(event);
  const addon = body?.addon;
  const enabled = !!body?.enabled;
  // Storage add-ons only: a connection add-on has its own toggle
  // (api/org/connections/addon.post.ts), which also pauses its connections.
  if (!isStorageAddon(addon)) {
    throw createError({ statusCode: 400, statusMessage: "Unknown add-on" });
  }

  await toggleAddon(ctx.orgId, addon, enabled);
  invalidateOrgStorage(ctx.orgId);

  return { addon, enabled };
});
