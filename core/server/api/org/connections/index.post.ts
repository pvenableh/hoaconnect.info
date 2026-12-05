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
 * Who: admins. The category's add-on must be on (402 `addon_required`).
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
  const { viewer, rows, userId } = await readConnectionsAs(event, orgId, { connections: connectionsSpec(orgId) });
  requireSetsUpConnections(viewer, "Adding a connection");

  const provider = connectionProviderOf(raw?.provider);
  if (!provider) refuseConnection(400, "bad_provider");
  const entry = adapterEntryOf(provider);
  if (!entry) refuseConnection(400, "provider_unavailable");

  const served = PROVIDER_CATEGORIES[provider];
  const category = raw?.category == null && served.length === 1 ? served[0]! : connectionCategoryOf(raw?.category);
  if (!category || !providerServes(provider, category)) refuseConnection(400, "bad_category");

  await requireAddon(event, orgId, CONNECTION_ADDON_BY_CATEGORY[category]);

  const label = checkConnectionLabel(raw?.label);
  if ("reason" in label) refuseConnection(400, label.reason);

  if ((rows.connections ?? []).some((c) => c.provider === provider && c.category === category)) {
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
