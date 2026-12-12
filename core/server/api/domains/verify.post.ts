// POST /api/domains/verify  { organizationId }
// Checks the DNS TXT record the owner was asked to add. On success, flips
// domain_verified=true (which then lets Caddy issue a cert via /api/domains/ask
// and lets the custom-domain middleware route the host to this org).
import { readItem, updateItem } from "@directus/sdk";
import { resolveTxt } from "node:dns/promises";
import { verificationRecordName } from "../../utils/domains";
import { invalidateHostCache } from "../../utils/host-resolver";
import { getStripeFor } from "../../utils/stripe";
import { registerWalletDomains, walletHost } from "../../utils/wallet-domains";

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const { organizationId } = body || {};
  if (!organizationId) {
    throw createError({ statusCode: 400, message: "organizationId is required" });
  }

  const access = await checkAdminAccess(event, organizationId);
  if (!access.isAdmin) {
    throw createError({ statusCode: 403, message: "Admin access required" });
  }

  const directus = getTypedDirectus();
  const org = (await directus.request(
    readItem("hoa_organizations", organizationId, {
      fields: ["id", "custom_domain", "domain_config", "domain_verified", "stripe_connect_account_id", "connect_charges_enabled"],
    })
  )) as { custom_domain?: string | null; domain_config?: any; domain_verified?: boolean; stripe_connect_account_id?: string | null; connect_charges_enabled?: boolean | null };

  const domain = org?.custom_domain;
  const cfg = (org?.domain_config || {}) as any;
  const token = cfg?.verification_token;
  if (!domain || !token) {
    throw createError({ statusCode: 400, message: "No pending domain to verify. Connect a domain first." });
  }

  const recordName = verificationRecordName(domain);
  const expected = `hoaconnect-verify=${token}`;

  let found: boolean;
  let records: string[] = [];
  try {
    const txt = await resolveTxt(recordName); // string[][]
    records = txt.map((parts) => parts.join(""));
    found = records.some((r) => r.trim() === expected || r.includes(token));
  } catch {
    // ENOTFOUND / ENODATA → record not present yet
    found = false;
  }

  if (!found) {
    return {
      verified: false,
      message: "We couldn't find the verification record yet. DNS can take a few minutes to propagate.",
      expected: { name: recordName, type: "TXT", value: expected },
      seen: records,
    };
  }

  await directus.request(
    updateItem("hoa_organizations", organizationId, {
      domain_verified: true,
      domain_config: { ...cfg, status: "verified", verified_at: new Date().toISOString() } as any,
    })
  );

  // The domain starts serving now. Clear this instance's cached miss so the
  // owner's very next request resolves (other instances catch up within the TTL).
  invalidateHostCache(domain);

  // Apple Pay and Google Pay on the community's own domain (spec-payments-owner
  // §3.4): its pay sheet is served there now, so the host is registered on the
  // community's connected account. Best-effort: `scripts/register-wallet-domains.ts`
  // repeats it, and the domain is verified either way.
  const host = walletHost(domain);
  if (host && org.stripe_connect_account_id && org.connect_charges_enabled) {
    try {
      const { stripe } = await getStripeFor(organizationId);
      await registerWalletDomains(stripe, org.stripe_connect_account_id, [host]);
    } catch (err) {
      console.warn(`Wallet domain ${host} not registered on ${org.stripe_connect_account_id}:`, (err as Error).message);
    }
  }

  return { verified: true, domain };
});
