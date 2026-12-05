/**
 * POST /api/org/connections — { orgId|slug, provider, category?, label,
 * credentials, settings? }: a new connection (docs/spec-connections.md,
 * "Routes").
 *
 * The credentials are sealed before the write (connection-secrets.ts) and
 * never read back; the hint keeps their last four characters. The demo
 * provider takes no credentials and seals `{}` (the column is required).
 * `category` may be left out when the provider serves one. One connection per
 * community, provider and category (checked here: Directus cannot declare a
 * three-column unique). The author is set in a second write (create-as.ts).
 *
 * Plaid and bank feeds are not made here: the access token only comes from a
 * Link exchange (POST /api/org/bank/connections), so `plaid` answers 400
 * `provider_unavailable` and so does the `bank_feed` category. The one-per-
 * provider check leaves `plaid` out (one connection per bank login).
 *
 * Who: admins. The category's add-on must be on (402 `addon_required`).
 * QuickBooks (and the `accounting` category) is not made here either: its
 * credentials only come from Intuit's sign-in (an `oauth` adapter entry), so
 * it answers 400 `provider_unavailable` too.
 *
 * The demo community (a shared, public login) takes the demo provider only
 * (403 `demo_sample_only`): a visitor's real token would show their
 * building's door log to every other visitor.
 */
import { createAs } from "#core/server/utils/create-as";
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { requireAddon } from "#core/server/utils/addons";
import { CONNECTION_ADDON_BY_CATEGORY } from "#core/shared/billing/addons";
import {
  CONNECTION_PUBLIC_FIELDS,
  DEFAULT_CONNECTION_STATUS,
  PROVIDER_CATEGORIES,
  checkConnectionLabel,
  connectionCategoryOf,
  connectionProviderOf,
  providerServes,
} from "#core/shared/connections/records";
import {
  connectionOut,
  connectionsOrgId,
  connectionsSpec,
  credentialsOf,
  readConnectionsAs,
  refuseConnection,
  sealedColumnsOf,
  settingsOf,
} from "#core/server/connections/admin";
import { adapterEntryOf } from "#core/server/connections";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await connectionsOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, org, rows, userId } = await readConnectionsAs(event, orgId, { connections: connectionsSpec(orgId) });
  requireSetsUpConnections(viewer, "Adding a connection");

  const provider = connectionProviderOf(raw?.provider);
  if (!provider) refuseConnection(400, "bad_provider");
  if (org?.is_demo && provider !== "demo") refuseConnection(403, "demo_sample_only");
  const entry = adapterEntryOf(provider);
  if (!entry || entry.addable === false || entry.oauth || (provider as string) === "plaid") refuseConnection(400, "provider_unavailable");

  const served = PROVIDER_CATEGORIES[provider];
  const category = raw?.category == null && served.length === 1 ? served[0]! : connectionCategoryOf(raw?.category);
  if (!category || !providerServes(provider, category)) refuseConnection(400, "bad_category");
  // Accounting (QuickBooks) is made by its own connect route, with its link record.
  if (category === "bank_feed" || category === "accounting") refuseConnection(400, "provider_unavailable");

  const addonKey = CONNECTION_ADDON_BY_CATEGORY[category];
  if (addonKey) await requireAddon(event, orgId, addonKey);

  const label = checkConnectionLabel(raw?.label);
  if ("reason" in label) refuseConnection(400, label.reason);

  if ((provider as string) !== "plaid" && (rows.connections ?? []).some((c) => c.provider === provider && c.category === category)) {
    refuseConnection(409, "duplicate_provider");
  }

  const credentials = credentialsOf(raw?.credentials, entry.credentialFields);
  const settings = raw?.settings === undefined ? null : settingsOf(raw.settings);
  const sealed = sealedColumnsOf(orgId, credentials, entry.credentialFields);

  const created = await createAs(
    "hoa_connections",
    {
      organization: orgId,
      category,
      provider,
      label: label.value,
      status: DEFAULT_CONNECTION_STATUS,
      ...sealed,
      settings,
      last_ok_at: null,
      last_error: null,
    },
    userId,
    { query: { fields: [...CONNECTION_PUBLIC_FIELDS] } }
  );
  return { connection: connectionOut(created) };
});
