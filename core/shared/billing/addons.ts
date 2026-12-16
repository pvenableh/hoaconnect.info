/**
 * Paid add-on registry — optional recurring extras layered on top of a building's
 * flat band subscription (see core/shared/billing/bands.ts).
 *
 * An org's enabled add-ons are stored as a flat map on
 * `hoa_organizations.active_addons` (JSON), keyed by add-on id:
 *   { "extra_storage_100": true }
 *
 * Each add-on maps to a recurring Stripe Price; toggling it adds/removes a
 * subscription item on the org's existing band subscription. The Stripe Price id
 * is resolved server-side from runtimeConfig (per test/live mode), never here —
 * this module stays pure so both client and server can import it.
 */

import type { ConnectionCategory } from "../connections/records";

/** Bytes in one gigabyte (binary). */
export const GB = 1024 ** 3;

export interface AddonDef {
  /** Stable add-on id — the key in `active_addons` and Stripe item metadata. */
  key: string;
  name: string;
  /** Short marketing line, e.g. "+100 GB". */
  blurb: string;
  description: string;
  /** Recurring price in whole US dollars per month (display only). */
  monthlyPrice: number;
  /** Recurring price in whole US dollars per year, for a community billed yearly (display only). */
  yearlyPrice: number;
  /** Extra file storage this add-on grants, in bytes (0 = not a storage add-on). */
  storageBytes: number;
  /**
   * The connection category this add-on turns on (docs/spec-connections.md,
   * Decided 5: one add-on per category, so two door systems pay once). Null
   * for an add-on that is not a connection.
   */
  connectionCategory: ConnectionCategory | null;
}

export const ADDONS = {
  extra_storage_100: {
    key: "extra_storage_100",
    name: "Extra Storage",
    blurb: "+100 GB",
    description: "Adds 100 GB of file storage on top of your plan's allotment.",
    monthlyPrice: 10,
    yearlyPrice: 100,
    storageBytes: 100 * GB,
    connectionCategory: null,
  },
  connection_access: {
    key: "connection_access",
    name: "Building access",
    blurb: "Door activity",
    description: "Connect your door-access system: door activity, entry photos, people and doors for admins and whoever works Building access. Every view is logged.",
    monthlyPrice: 25,
    yearlyPrice: 250,
    storageBytes: 0,
    connectionCategory: "access_control",
  },
  connection_cameras: {
    key: "connection_cameras",
    name: "Cameras",
    blurb: "Camera snapshots",
    description: "Connect your cloud cameras: snapshots and a link to the vendor's live player for admins and whoever works Building access. Every view is logged.",
    monthlyPrice: 25,
    yearlyPrice: 250,
    storageBytes: 0,
    connectionCategory: "cameras",
  },
  phone_line: {
    key: "phone_line",
    name: "Phone line",
    blurb: "A local number with a menu for your board",
    description:
      "Your community gets its own local number. Callers pick who they need, and the call goes to that person's phone without showing their number. Unanswered calls leave a voicemail you can read.",
    monthlyPrice: 19,
    yearlyPrice: 190,
    storageBytes: 0,
    connectionCategory: null,
  },
  phone_voice: {
    key: "phone_voice",
    name: "Custom voice",
    blurb: "A natural voice for your phone line",
    description: "Your greeting and menu in a natural recorded voice you choose. Needs the Phone line.",
    monthlyPrice: 6,
    yearlyPrice: 60,
    storageBytes: 0,
    connectionCategory: null,
  },
} as const satisfies Record<string, AddonDef>;

export type AddonKey = keyof typeof ADDONS;

export const ADDON_LIST: AddonDef[] = Object.values(ADDONS);

/**
 * An add-on's Stripe Price ids, one per billing interval. Stripe won't mix
 * intervals on one subscription, so the add-on joins a band subscription at
 * the band's own interval.
 */
export type AddonPriceIds = Partial<Record<"month" | "year", string>>;

/** The add-on's price for a subscription billed every `interval` (undefined if none is set up). */
export function addonPriceForInterval(prices: AddonPriceIds, interval: string | null | undefined): string | undefined {
  return interval === "month" || interval === "year" ? prices[interval] : undefined;
}

interface PricedItem {
  price?: { id?: string | null; recurring?: { interval?: string | null } | null } | null;
}

/**
 * The interval a subscription bills on: its plan's item, i.e. the first item
 * that is not an add-on (an add-on always matches the plan anyway).
 */
export function subscriptionInterval(items: readonly PricedItem[], addonPriceIds: ReadonlySet<string>): string | null {
  const plan = items.find((it) => !addonPriceIds.has(it.price?.id ?? "")) ?? items[0];
  return plan?.price?.recurring?.interval ?? null;
}

/** The `active_addons` map for a subscription: an add-on is on when any of its prices is an item. */
export function activeAddonsFromPrices(
  itemPriceIds: Iterable<string | null | undefined>,
  priceByAddon: Record<string, AddonPriceIds>
): Record<string, boolean> {
  const ids = new Set([...itemPriceIds].filter(Boolean));
  const active: Record<string, boolean> = {};
  for (const [addon, prices] of Object.entries(priceByAddon)) {
    if (Object.values(prices).some((id) => id && ids.has(id))) active[addon] = true;
  }
  return active;
}

/** True if the org's `active_addons` map has this add-on enabled. */
export function hasAddon(
  activeAddons: unknown,
  key: AddonKey
): boolean {
  return !!(
    activeAddons &&
    typeof activeAddons === "object" &&
    (activeAddons as Record<string, unknown>)[key]
  );
}

/** Extra storage bytes granted by whatever storage add-ons are active. */
export function addonStorageBytes(activeAddons: unknown): number {
  let bytes = 0;
  for (const addon of ADDON_LIST) {
    if (addon.storageBytes && hasAddon(activeAddons, addon.key as AddonKey)) {
      bytes += addon.storageBytes;
    }
  }
  return bytes;
}

/**
 * The add-on that turns on a connection category (Decided 5). Partial:
 * `bank_feed` has no add-on, the Track finance level gates it
 * (docs/spec-bank-accounts.md, Decided 1).
 */
export const CONNECTION_ADDON_BY_CATEGORY: Readonly<Partial<Record<ConnectionCategory, AddonKey>>> = Object.freeze({
  access_control: "connection_access",
  cameras: "connection_cameras",
});

/** True for an add-on that is a connection category's. */
export function isConnectionAddon(key: unknown): key is "connection_access" | "connection_cameras" {
  return typeof key === "string" && key in ADDONS && ADDONS[key as AddonKey].connectionCategory !== null;
}

/** True for one of the two phone add-ons (docs/spec-phone-line.md §11.1). */
export function isPhoneAddon(key: unknown): key is "phone_line" | "phone_voice" {
  return key === "phone_line" || key === "phone_voice";
}

/** True for an add-on that grants storage. */
export function isStorageAddon(key: unknown): key is "extra_storage_100" {
  return typeof key === "string" && key in ADDONS && ADDONS[key as AddonKey].storageBytes > 0;
}

/**
 * The connection categories an `active_addons` change turned off: on before,
 * off after. Their connections are paused.
 */
export function connectionCategoriesTurnedOff(before: unknown, after: unknown): ConnectionCategory[] {
  return (Object.entries(CONNECTION_ADDON_BY_CATEGORY) as Array<[ConnectionCategory, AddonKey]>)
    .filter(([, key]) => hasAddon(before, key) && !hasAddon(after, key))
    .map(([category]) => category);
}
