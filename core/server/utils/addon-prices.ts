/**
 * Each paid add-on's Stripe Price ids in the running mode (test or live), one
 * per billing interval, from runtimeConfig. Used by the add-on toggle
 * (api/org/storage/addon.post.ts) and the webhook's reconcile. `isStripeLiveMode`
 * is the auto-imported server util, as the webhook uses it.
 */
import type { AddonKey, AddonPriceIds } from "#core/shared/billing/addons";

export function addonPriceIds(): Record<AddonKey, AddonPriceIds> {
  const config = useRuntimeConfig() as Record<string, unknown>;
  const live = isStripeLiveMode();
  const id = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const pair = (name: string): AddonPriceIds => ({
    month: id(config[`stripeAddon${name}Price${live ? "Live" : "Test"}`]),
    year: id(config[`stripeAddon${name}PriceYearly${live ? "Live" : "Test"}`]),
  });
  return {
    extra_storage_100: pair("Storage"),
    connection_access: pair("ConnectionAccess"),
    connection_cameras: pair("ConnectionCameras"),
    phone_line: pair("PhoneLine"),
    phone_voice: pair("PhoneVoice"),
  };
}
