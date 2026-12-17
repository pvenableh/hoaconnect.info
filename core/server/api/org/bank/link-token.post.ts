/**
 * POST /api/org/bank/link-token — { orgId, connectionId? } (docs/spec-bank-accounts.md §4;
 * docs/spec-bank-feed-stripe.md §7).
 *
 * What the page opens the bank's window with: `{ provider: "stripe_fc",
 * clientSecret, testMode }` (a Financial Connections Session for the
 * community's holder in its own Stripe mode), else `{ provider: "plaid", linkToken }` where only
 * Plaid's keys are set. With `connectionId` the row's provider decides: a new
 * Session for the same holder and mode, or a Link token in update mode. On the
 * demo community, or a server with neither: `{ demo: true }`, and the page
 * offers the sample bank instead. The client secret is never stored or logged.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module. 409
 * `bank_not_available` before the bank schema is applied.
 */
import { createLinkToken } from "#core/server/connections/plaid-platform";
import { plaidConfigFromRuntime } from "#core/server/connections/plaid";
import { createSession, ensureHolder } from "#core/server/connections/stripe-fc-platform";
import { stripeModeFor } from "#core/server/utils/stripe";
import {
  accessTokenOf, bankGate, bankOrgId, fcSealedOfRow, readSealedBankConnection, realBankFeedConfigured, refuseBank, requireBankSchema,
  stripeBankConfigured,
} from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canConnect", "Connecting a bank");
  await requireBankSchema(orgId);
  if (viewer.org?.is_demo || !realBankFeedConfigured()) return { demo: true };

  const connectionId = typeof raw?.connectionId === "string" ? raw.connectionId.trim() : "";
  const row = connectionId ? await readSealedBankConnection(orgId, connectionId) : null;
  if (connectionId && row?.provider !== "plaid" && row?.provider !== "stripe_fc") refuseBank(404, "not_found");

  const session = async (customer: string, mode: "test" | "live") => ({
    demo: false,
    provider: "stripe_fc",
    // Which publishable key the page loads Stripe.js with.
    testMode: mode === "test",
    clientSecret: (await createSession({ customer, mode })).clientSecret,
  });
  if (row?.provider === "stripe_fc") {
    const sealed = fcSealedOfRow(row);
    return session(sealed.customer, sealed.mode);
  }
  if (!row) {
    const mode = await stripeModeFor(orgId);
    if (stripeBankConfigured(mode)) return session(await ensureHolder(orgId, mode), mode);
  }
  if (!plaidConfigFromRuntime()) return { demo: true };
  const token = await createLinkToken({ orgId, accessToken: row ? accessTokenOf(row) : null });
  return { demo: false, provider: "plaid", linkToken: token.linkToken, expiration: token.expiration };
});
