/**
 * Create the Stripe catalog for the connection and phone add-ons (docs/spec-connections.md,
 * Decided 5) and print the env lines the app reads them from
 * (STRIPE_PRICE_ADDON_CONNECTION_{ACCESS,CAMERAS}[_YEARLY]_{TEST,LIVE}).
 *
 * For each add-on with a `connectionCategory` in ADDONS it ensures:
 *   - one Product (found by metadata.addon_key)
 *   - a monthly recurring Price  (lookup_key hoa_addon_<key>_monthly)
 *   - a yearly recurring Price   (lookup_key hoa_addon_<key>_yearly)
 * at the amounts in ADDONS. Idempotent: existing prices with the lookup key and
 * the same amount are reused; an amount change creates a new price and moves
 * the lookup key to it (Stripe prices are immutable).
 *
 * Every product and price is tagged `metadata.app = "hoaconnect"`, as the band
 * catalog is (scripts/create-stripe-subscription-prices.ts). The script prints
 * which account it writes to before writing.
 *
 * Mode: defaults to TEST. `--mode=live` uses the live key (real catalog).
 * `--write-env` also writes the four lines for the mode into `.env`.
 *
 *   pnpm stripe:addon-prices                 # test mode, print only
 *   pnpm stripe:addon-prices --write-env     # test mode, update .env
 *   pnpm stripe:addon-prices --mode=live
 *
 * Optional STRIPE_EXPECT_ACCOUNT=acct_… refuses to write to any other account.
 */

import { readFileSync, writeFileSync } from "node:fs";
import Stripe from "stripe";
import { ADDON_LIST, isPhoneAddon } from "../core/shared/billing/addons";

const MODE = process.argv.includes("--mode=live") ? "live" : "test";
const WRITE_ENV = process.argv.includes("--write-env");
const STRIPE_KEY = MODE === "live" ? process.env.STRIPE_SECRET_KEY_LIVE : process.env.STRIPE_SECRET_KEY_TEST;

if (!STRIPE_KEY) {
  console.error(`❌ Missing Stripe ${MODE} secret key`);
  process.exit(1);
}

const stripe = new Stripe(STRIPE_KEY, {
  apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion,
  typescript: true,
});

const envName = (key: string, yearly: boolean) =>
  `STRIPE_PRICE_ADDON_${key.toUpperCase()}${yearly ? "_YEARLY" : ""}_${MODE.toUpperCase()}`;

async function ensureProduct(key: string, name: string, description: string): Promise<Stripe.Product> {
  const found = await stripe.products.search({ query: `metadata['addon_key']:'${key}' AND metadata['app']:'hoaconnect'` });
  const existing = found.data.find((p) => p.active);
  if (existing) {
    console.log(`   product ${existing.id} (existing)`);
    return existing;
  }
  const created = await stripe.products.create({
    name: `HOA Connect — ${name}`,
    description,
    metadata: { app: "hoaconnect", addon_key: key },
  });
  console.log(`   product ${created.id} (created)`);
  return created;
}

async function ensurePrice(product: Stripe.Product, key: string, interval: "month" | "year", dollars: number): Promise<Stripe.Price> {
  const lookup = `hoa_addon_${key}_${interval === "month" ? "monthly" : "yearly"}`;
  const cents = Math.round(dollars * 100);
  const found = await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 });
  const existing = found.data[0];
  if (existing && existing.unit_amount === cents && existing.recurring?.interval === interval) {
    console.log(`   ${interval}ly price ${existing.id} $${dollars} (existing)`);
    return existing;
  }
  const created = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: cents,
    recurring: { interval },
    lookup_key: lookup,
    transfer_lookup_key: true,
    metadata: { app: "hoaconnect", addon_key: key },
  });
  console.log(`   ${interval}ly price ${created.id} $${dollars} (created)`);
  return created;
}

async function main() {
  const account = await stripe.accounts.retrieve();
  console.log(`Stripe ${MODE} mode, account ${account.id} (${account.settings?.dashboard?.display_name ?? "unnamed"})`);
  const expect = process.env.STRIPE_EXPECT_ACCOUNT;
  if (expect && expect !== account.id) {
    console.error(`❌ Expected account ${expect}; refusing to write.`);
    process.exit(1);
  }

  const lines: Record<string, string> = {};
  for (const addon of ADDON_LIST.filter((a) => a.connectionCategory || isPhoneAddon(a.key))) {
    console.log(`\n${addon.key}`);
    const product = await ensureProduct(addon.key, addon.name, addon.description);
    const monthly = await ensurePrice(product, addon.key, "month", addon.monthlyPrice);
    const yearly = await ensurePrice(product, addon.key, "year", addon.yearlyPrice);
    lines[envName(addon.key, false)] = monthly.id;
    lines[envName(addon.key, true)] = yearly.id;
  }

  console.log("\nEnv lines:");
  for (const [k, v] of Object.entries(lines)) console.log(`${k}=${v}`);

  if (WRITE_ENV) {
    let env = readFileSync(".env", "utf8");
    for (const [k, v] of Object.entries(lines)) {
      const re = new RegExp(`^${k}=.*$`, "m");
      env = re.test(env) ? env.replace(re, `${k}=${v}`) : `${env.replace(/\n?$/, "\n")}${k}=${v}\n`;
    }
    writeFileSync(".env", env);
    console.log("\n.env updated.");
  }
}

main().catch((err) => {
  console.error("❌", err instanceof Error ? err.message : err);
  process.exit(1);
});
