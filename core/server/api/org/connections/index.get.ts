/**
 * GET /api/org/connections?orgId|slug — the community's connections, for
 * Setup › Connections (docs/spec-connections.md, "Routes").
 *
 * Each with its category, provider, label, status, hint, settings, last ok and
 * last error: never `secret` or `key_version`. With it, which connection
 * add-ons are on and the providers that can be added (with the credential
 * fields to ask for), so the page needs nothing else.
 *
 * Who: admins (active membership). Anyone who may neither see nor set up
 * connections gets 404; a `security` helper 403. Listing needs no add-on: an
 * admin sees paused connections and turns the add-on on from here. One
 * request: the rows ride with the role context. The demo community is offered
 * the demo provider only (index.post.ts refuses the others there). Bank feeds
 * (`bank_feed`) are not listed here: they have their own page and routes
 * (docs/spec-bank-accounts.md §4), so their rows and category are left out.
 */
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { addonOn } from "#core/server/utils/addons";
import { CONNECTION_ADDON_BY_CATEGORY } from "#core/shared/billing/addons";
import { CONNECTION_CATEGORIES, PROVIDER_CATEGORIES, PROVIDER_LABELS } from "#core/shared/connections/records";
import { connectionOut, connectionsOrgId, connectionsSpec, readConnectionsAs } from "#core/server/connections/admin";
import { adapterEntryOf, registeredProviders } from "#core/server/connections";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, org, rows } = await readConnectionsAs(event, orgId, { connections: connectionsSpec(orgId) });
  requireSetsUpConnections(viewer, "Setting up connections");

  return {
    connections: (rows.connections ?? []).filter((c) => c.category !== "bank_feed" && c.category !== "accounting").map(connectionOut),
    addons: Object.fromEntries(
      CONNECTION_CATEGORIES.filter((c) => c !== "bank_feed" && c !== "accounting").flatMap((c) => {
        const key = CONNECTION_ADDON_BY_CATEGORY[c];
        return key ? [[c, addonOn(org, key)]] : [];
      })
    ),
    providers: registeredProviders()
      .filter((provider) => !org?.is_demo || provider === "demo")
      .map((provider) => ({
      provider,
      label: PROVIDER_LABELS[provider],
      categories: PROVIDER_CATEGORIES[provider].filter((c) => c !== "bank_feed" && c !== "accounting"),
      credentialFields: (adapterEntryOf(provider)?.credentialFields ?? []).map((f) => ({ key: f.key, label: f.label })),
    })),
  };
});
