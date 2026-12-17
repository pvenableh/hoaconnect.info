/**
 * PATCH /api/org/connections/:id — { orgId|slug, label?, credentials?,
 * status?, settings? } (docs/spec-connections.md, "Routes").
 *
 *   label        rename
 *   credentials  replace (sealed before the write, a new hint); a `failing`
 *                connection goes back to `active` and its error is cleared
 *   status       `active` (resume) or `paused`; `failing` is the server's to set
 *   settings     the non-secret choices, or null
 *
 * Replacing credentials or pausing clears the connection's 30-second list
 * cache (./list-cache.ts).
 *
 * A Plaid connection is not paused or re-credentialed here (Decided 5: Plaid
 * bills each Item while the token is valid, and its token only comes from a
 * Link exchange): `paused` and `credentials` answer 400 `bad_status` /
 * `provider_unavailable`; disconnect it with DELETE /api/org/bank/connections/:id.
 * Renaming and settings stay.
 *
 * Who: admins. Resuming and replacing credentials need the category's add-on
 * (402); renaming, pausing and settings do not, so an admin can tidy up a
 * connection whose add-on is off.
 */
import { updateItem } from "@directus/sdk";
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { requireAddon } from "#core/server/utils/addons";
import { CONNECTION_ADDON_BY_CATEGORY } from "#core/shared/billing/addons";
import { CONNECTION_PUBLIC_FIELDS, checkConnectionLabel, connectionCategoryOf } from "#core/shared/connections/records";
import {
  connectionOut,
  connectionParam,
  connectionSpec,
  connectionsOrgId,
  credentialsOf,
  readConnectionsAs,
  refuseConnection,
  sealedColumnsOf,
  settingsOf,
} from "#core/server/connections/admin";
import { adapterEntryOf } from "#core/server/connections";
import { clearConnectionCache } from "#core/server/connections/list-cache";

export default defineEventHandler(async (event) => {
  const id = connectionParam(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await connectionsOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, org, rows } = await readConnectionsAs(event, orgId, { connection: connectionSpec(orgId, id) });
  requireSetsUpConnections(viewer, "Changing a connection");
  const row = rows.connection?.[0];
  if (!row) refuseConnection(404, "not_found");
  const category = connectionCategoryOf(row.category);
  if (row.provider === "plaid" || row.provider === "stripe_fc") {
    if (raw?.status === "paused") refuseConnection(400, "bad_status");
    if (raw?.credentials !== undefined) refuseConnection(400, "provider_unavailable");
  }

  const patch: Record<string, unknown> = {};
  let needsAddon = false;

  if (raw?.label !== undefined) {
    const label = checkConnectionLabel(raw.label);
    if ("reason" in label) refuseConnection(400, label.reason);
    patch.label = label.value;
  }

  if (raw?.status !== undefined) {
    if (raw.status !== "active" && raw.status !== "paused") refuseConnection(400, "bad_status");
    if (raw.status !== row.status) {
      patch.status = raw.status;
      if (raw.status === "active") needsAddon = true;
    }
  }

  if (raw?.settings !== undefined) patch.settings = settingsOf(raw.settings);

  if (raw?.credentials !== undefined) {
    // The demo community holds no real credentials (index.post.ts).
    if (org?.is_demo && row.provider !== "demo") refuseConnection(403, "demo_sample_only");
    const entry = adapterEntryOf(row.provider);
    if (!entry) refuseConnection(400, "provider_unavailable");
    Object.assign(patch, sealedColumnsOf(orgId, credentialsOf(raw.credentials, entry.credentialFields), entry.credentialFields));
    patch.last_error = null;
    if (row.status === "failing" && patch.status === undefined) patch.status = "active";
    needsAddon = true;
  }

  if (!Object.keys(patch).length) refuseConnection(400, "nothing_to_change");
  const addonKey = category ? CONNECTION_ADDON_BY_CATEGORY[category] : undefined;
  if (needsAddon && addonKey) await requireAddon(event, orgId, addonKey);

  const updated = await getTypedDirectus().request(
    updateItem("hoa_connections" as any, id, patch as any, { fields: [...CONNECTION_PUBLIC_FIELDS] } as any)
  );
  // New credentials or a pause: nothing read with the old state is reused.
  if (patch.secret !== undefined || patch.status === "paused") clearConnectionCache([id]);
  return { connection: connectionOut({ ...row, ...(updated as Record<string, unknown>) }) };
});
