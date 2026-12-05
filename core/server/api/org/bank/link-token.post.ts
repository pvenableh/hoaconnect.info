/**
 * POST /api/org/bank/link-token — { orgId, connectionId? } (docs/spec-bank-accounts.md §4).
 *
 * A Plaid Link token for connecting a bank (products `transactions`, 730 days)
 * or, with `connectionId`, for re-linking it in update mode. On the demo
 * community, or when this server has no Plaid keys: `{ demo: true }`, and the
 * page offers the sample bank instead.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module. 409
 * `bank_not_available` before the bank schema is applied.
 */
import { createLinkToken } from "#core/server/connections/plaid-platform";
import { plaidConfigFromRuntime } from "#core/server/connections/plaid";
import { accessTokenOf, bankGate, bankOrgId, readSealedBankConnection, refuseBank, requireBankSchema } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canConnect", "Connecting a bank");
  await requireBankSchema(orgId);
  if (viewer.org?.is_demo || !plaidConfigFromRuntime()) return { demo: true };

  let accessToken: string | null = null;
  const connectionId = typeof raw?.connectionId === "string" ? raw.connectionId.trim() : "";
  if (connectionId) {
    const row = await readSealedBankConnection(orgId, connectionId);
    if (!row || row.provider !== "plaid") refuseBank(404, "not_found");
    accessToken = accessTokenOf(row);
  }
  const token = await createLinkToken({ orgId, accessToken });
  return { demo: false, linkToken: token.linkToken, expiration: token.expiration };
});
