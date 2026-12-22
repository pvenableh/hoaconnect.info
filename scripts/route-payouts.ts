/**
 * Run one community's routed payouts by hand (docs/spec-fund-routing.md §4.7,
 * package 6.2b): the same code the daily cron runs
 * (core/server/utils/route-payouts.ts).
 *
 *   pnpm route:payouts --org <slug|id>            # dry run (default): reads Stripe and Directus, prints the plan, writes nothing
 *   pnpm route:payouts --org <slug|id> --apply    # sends today's payouts and stores them
 *
 * Keys: a test-mode community runs with STRIPE_SECRET_KEY_TEST and refuses a
 * live key. A live key is used only for a live-mode community whose
 * `fund_routing` is `routed`, and only with FUND_ROUTING_LIVE=1 (D-177,
 * Peter's stop). Idempotent: a second run the same day sends nothing twice
 * (one payout per account per day, Stripe's idempotency key = route_key).
 */
import Stripe from "stripe";
import { createDirectus, readItems, rest, staticToken } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { ROUTE_ORG_FIELDS, routeKeyRefusal, routeProblemWords, runRoutePayouts, sequentialRead, type RouteOrg } from "../core/server/utils/route-payouts";
import { postLedgerLogged } from "../core/server/utils/ledger-writer";
import { modeOfOrg } from "../core/shared/billing/stripe-mode";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const argOf = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const ONLY = argOf("--org");
const PLATFORM_LIVE = (() => {
  const mode = (process.env.STRIPE_MODE || "").toLowerCase();
  if (mode === "test") return false;
  if (mode === "live") return true;
  return process.env.NODE_ENV === "production";
})();

if (!ONLY) {
  console.error("--org <slug|id> is required.");
  process.exit(2);
}
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(2);
}
const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;

async function main() {
  const [org] = (await directus.request(
    readItems("hoa_organizations" as never, {
      filter: UUID.test(ONLY!) ? { id: { _eq: ONLY } } : { slug: { _eq: ONLY } },
      fields: [...ROUTE_ORG_FIELDS],
      limit: 1,
    } as never)
  )) as RouteOrg[];
  if (!org) {
    console.error(`No community "${ONLY}".`);
    process.exit(2);
  }
  if (org.fund_routing !== "routed") {
    console.error(`Refused: ${org.slug} does not have routed payouts on (fund_routing = ${org.fund_routing ?? "sweep"}).`);
    process.exit(1);
  }
  const mode = modeOfOrg(org, PLATFORM_LIVE);
  const key = mode === "live" ? process.env.STRIPE_SECRET_KEY_LIVE : process.env.STRIPE_SECRET_KEY_TEST;
  const refused = routeKeyRefusal({ mode, key, liveFlag: process.env.FUND_ROUTING_LIVE });
  if (refused) {
    console.error(`${refused} (${org.slug} is a ${mode}-mode community)`);
    process.exit(1);
  }
  const stripe = new Stripe(key!, { apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion });
  const read = sequentialRead(directus);
  const r = await runRoutePayouts({ directus, stripe, read, org, apply: APPLY });
  if (APPLY) await postLedgerLogged(directus as never, org.id);

  const names = await read({
    funds: { collection: "finance_funds", fields: ["id", "name"], filter: { organization: { _eq: org.id } }, limit: -1 },
    accounts: { collection: "payout_accounts", fields: ["id", "bank_name", "last4"], filter: { organization: { _eq: org.id } }, limit: -1 },
  });
  const fund = (id: string) => names.funds?.find((f) => f.id === id)?.name ?? id.slice(0, 8);
  const account = (id: string) => {
    const a = names.accounts?.find((x) => x.id === id);
    return a ? `${a.bank_name ?? "Account"} ••${a.last4 ?? "????"}` : id.slice(0, 8);
  };

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} · ${mode} mode · ${org.slug} (${org.stripe_connect_account_id}) · ${r.runDate}`);
  if (r.reason) console.log(`  ${r.reason}`);
  console.log(`  Available in Stripe: ${usd(r.availableCents)} · available_on filled: ${r.refreshed}${r.recovered ? ` · recovered from a stopped run: ${r.recovered}` : ""}`);
  for (const d of r.debits) console.log(`  Operating debit ${d.kind} ${usd(d.cents)} on ${d.date ?? "—"} (payment ${d.paymentId.slice(0, 8)})`);
  for (const s of r.sends) {
    const what = s.skipped ? `not sent (${s.skipped})` : s.error ? `REFUSED: ${s.error}` : s.payoutId ? `sent ${s.payoutId}` : "would send";
    console.log(`  → ${account(s.accountId)} ${usd(s.cents)}: ${what}`);
    for (const l of s.lines) console.log(`      ${fund(l.fundId)} ${usd(l.cents)}`);
  }
  if (!r.sends.length) console.log("  Nothing to send today.");
  for (const c of r.plan?.carried ?? []) console.log(`  Carried ${account(c.accountId)} ${usd(c.cents)} (${c.reason})`);
  for (const h of r.plan?.held ?? []) console.log(`  Held ${h.accountId ? account(h.accountId) : "default"} ${usd(h.cents)} (${h.reason})`);
  if (r.plan?.notOurs) console.log(`  Not ours to route: ${usd(r.plan.notOurs)}`);
  for (const p of r.problems) console.log(`  ! ${routeProblemWords(p as never, { fund, account })}`);
  console.log(APPLY ? `Run ${r.runKey ?? "—"}: ${r.status}` : "Dry run: nothing written, nothing sent.");
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
