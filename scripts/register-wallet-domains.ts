/**
 * Register the pay sheet's hosts for Apple Pay and Google Pay on each
 * community's connected Stripe account (docs/spec-payments-owner.md §3.4).
 * TEST MODE ONLY: it reads STRIPE_SECRET_KEY_TEST and refuses a live key.
 *
 *   pnpm exec dotenv -- tsx scripts/register-wallet-domains.ts            # dry run: what would be created
 *   pnpm exec dotenv -- tsx scripts/register-wallet-domains.ts --apply    # create the missing domains
 *   … --org <slug|id>                                                     # one community
 *
 * The hosts: the app's own (APP_URL, or WALLET_APP_HOST when the app is
 * served elsewhere) and the community's verified custom domain. localhost is
 * never registered. Only communities in test mode with an active connected
 * account are touched. Idempotent: present domains are left alone.
 */
import Stripe from "stripe";
import { createDirectus, readItems, rest, staticToken } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { registerWalletDomains, testModeKeyOrRefuse, walletHostsFor } from "../core/server/utils/wallet-domains";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const ONLY = (() => {
  const i = args.indexOf("--org");
  return i >= 0 ? args[i + 1] : undefined;
})();

let key: string;
try {
  key = testModeKeyOrRefuse(process.env.STRIPE_SECRET_KEY_TEST);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(2);
}
const stripe = new Stripe(key, { apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion });
const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const appUrl = process.env.WALLET_APP_HOST || process.env.APP_URL || "";

async function main() {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const orgs = (await directus.request(
    readItems("hoa_organizations" as never, {
      filter: {
        _and: [
          { stripe_connect_account_id: { _nnull: true } },
          { connect_charges_enabled: { _eq: true } },
          ...(ONLY ? [UUID.test(ONLY) ? { id: { _eq: ONLY } } : { slug: { _eq: ONLY } }] : []),
        ],
      },
      fields: ["id", "slug", "name", "stripe_connect_account_id", "payments_test_mode", "custom_domain", "domain_verified"],
      limit: -1,
    } as never),
  )) as Array<{ id: string; slug?: string; name?: string; stripe_connect_account_id: string; payments_test_mode?: boolean | null; custom_domain?: string | null; domain_verified?: boolean | null }>;

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} · test mode · app host ${appUrl || "(none)"}`);
  let failed = 0;
  for (const org of orgs) {
    if (org.payments_test_mode !== true) {
      console.log(`- ${org.slug ?? org.id}: not a test community, skipped`);
      continue;
    }
    const hosts = walletHostsFor(appUrl, org);
    if (!hosts.length) {
      console.log(`- ${org.slug ?? org.id} (${org.stripe_connect_account_id}): no registrable host (localhost is never registered)`);
      continue;
    }
    try {
      const r = await registerWalletDomains(stripe, org.stripe_connect_account_id, hosts, { dryRun: !APPLY });
      console.log(
        `- ${org.slug ?? org.id} (${r.accountId}): present [${r.present.join(", ") || "none"}]; ${APPLY ? "created" : "would create"} [${r.created.join(", ") || "none"}]`,
      );
      if (APPLY) {
        const list = await stripe.paymentMethodDomains.list({ limit: 100 }, { stripeAccount: r.accountId });
        for (const d of list.data.filter((x) => hosts.includes(x.domain_name))) {
          console.log(`    ${d.domain_name}: apple_pay ${d.apple_pay?.status ?? "?"}, google_pay ${d.google_pay?.status ?? "?"}`);
        }
      }
    } catch (e) {
      failed++;
      console.error(`- ${org.slug ?? org.id}: ${(e as Error).message}`);
    }
  }
  if (!orgs.length) console.log("No community with an active connected account.");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
