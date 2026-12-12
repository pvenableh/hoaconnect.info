/**
 * Apple Pay and Google Pay on direct charges (docs/spec-payments-owner.md
 * §3.4): every host the pay sheet is served on is registered as a payment
 * method domain ON EACH CONNECTED ACCOUNT (`POST /v1/payment_method_domains`
 * with `Stripe-Account`). Idempotent: lists what the account has and creates
 * only the missing hosts.
 *
 * Called when `account.updated` first reports `charges_enabled`, when a
 * community verifies its custom domain (`domains/verify`), and by
 * `scripts/register-wallet-domains.ts` for accounts that already collect.
 */
import type Stripe from "stripe";

/** A host Stripe can register: no scheme, port or path; never localhost or an IP. */
export function walletHost(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  try {
    s = new URL(/^[a-z]+:\/\//.test(s) ? s : `https://${s}`).hostname;
  } catch {
    return null;
  }
  s = s.replace(/\.$/, "");
  if (!s.includes(".") || s === "localhost" || s.endsWith(".localhost") || /^[\d.]+$/.test(s) || s.includes(":")) return null;
  return s;
}

/** The hosts a community's pay sheet is served on: the app's own, and its verified custom domain. */
export function walletHostsFor(appUrl: string | null | undefined, org: { custom_domain?: string | null; domain_verified?: boolean | null }): string[] {
  const hosts = [walletHost(appUrl), org.domain_verified ? walletHost(org.custom_domain) : null].filter((h): h is string => !!h);
  return [...new Set(hosts)];
}

export interface WalletDomainsResult {
  accountId: string;
  /** Already on the account. */
  present: string[];
  /** Created now (or, in a dry run, to be created). */
  created: string[];
}

export async function registerWalletDomains(
  stripe: Stripe,
  accountId: string,
  hosts: string[],
  opts: { dryRun?: boolean } = {},
): Promise<WalletDomainsResult> {
  const connected = { stripeAccount: accountId };
  const wanted = [...new Set(hosts.map(walletHost).filter((h): h is string => !!h))];
  const have = new Set<string>();
  // An account holds a handful of domains; page through to be sure.
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.paymentMethodDomains.list({ limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) }, connected);
    for (const d of page.data) have.add(String(d.domain_name).toLowerCase());
    if (!page.has_more || !page.data.length) break;
    startingAfter = page.data[page.data.length - 1]!.id;
  }
  const present = wanted.filter((h) => have.has(h));
  const missing = wanted.filter((h) => !have.has(h));
  if (!opts.dryRun) {
    for (const domain of missing) {
      await stripe.paymentMethodDomains.create({ domain_name: domain, enabled: true }, { ...connected, idempotencyKey: `pmd:${accountId}:${domain}` });
    }
  }
  return { accountId, present, created: missing };
}

/**
 * The script runs in test mode only (§3.4): a live key, or anything that is
 * not plainly a test key, is refused before a call is made.
 */
export function testModeKeyOrRefuse(key: string | null | undefined, script = "register-wallet-domains"): string {
  const k = String(key ?? "").trim();
  if (!k) throw new Error("No Stripe test key (STRIPE_SECRET_KEY_TEST) is set.");
  if (/^(sk|rk)_live_/.test(k)) throw new Error(`Refused: this is a live Stripe key. ${script} runs in test mode only.`);
  if (!/^(sk|rk)_test_/.test(k)) throw new Error(`Refused: not a Stripe test key. ${script} runs in test mode only.`);
  return k;
}
