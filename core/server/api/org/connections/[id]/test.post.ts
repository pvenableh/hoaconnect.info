/**
 * POST /api/org/connections/:id/test — { orgId|slug } (docs/spec-connections.md,
 * "Routes"): call the provider's `test()` through withConnection, which writes
 * `last_ok_at` or `last_error` (and `failing` after a 401 or 403).
 *
 * Answers 200 either way, `{ ok, reason?, message?, connection }`, so the page
 * shows the outcome beside the connection; a failure's message is our own
 * sentence, never the provider's. A paused connection can be tested and stays
 * paused. 503 when the server has no key.
 *
 * Who: admins, with the category's add-on on (402).
 */
import { readItems } from "@directus/sdk";
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { requireAddon } from "#core/server/utils/addons";
import { CONNECTION_ADDON_BY_CATEGORY } from "#core/shared/billing/addons";
import { CONNECTION_PUBLIC_FIELDS, connectionCategoryOf } from "#core/shared/connections/records";
import { connectionOut, connectionParam, connectionsOrgId, readConnectionsAs, refuseConnection, sealedConnectionSpec } from "#core/server/connections/admin";
import { ProviderFailure, withConnection, type SealedConnectionRow } from "#core/server/connections/call";
import { PROVIDER_FAILURE_REASONS } from "#core/shared/connections/categories";

export default defineEventHandler(async (event) => {
  const id = connectionParam(event);
  const raw = await readBody(event).catch(() => null);
  const orgId = await connectionsOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readConnectionsAs(event, orgId, { connection: sealedConnectionSpec(orgId, id) });
  requireSetsUpConnections(viewer, "Testing a connection");
  const row = rows.connection?.[0] as SealedConnectionRow | undefined;
  if (!row) refuseConnection(404, "not_found");
  const category = connectionCategoryOf(row.category);
  const addonKey = category ? CONNECTION_ADDON_BY_CATEGORY[category] : undefined;
  if (addonKey) await requireAddon(event, orgId, addonKey);

  let outcome: { ok: true } | { ok: false; reason: string; message: string };
  try {
    await withConnection(
      row,
      async (adapter) => {
        const result = await adapter.test();
        if ("reason" in result) throw new ProviderFailure(result.reason);
      },
      { allowPaused: true }
    );
    outcome = { ok: true };
  } catch (e: any) {
    const reason = e?.data?.reason;
    if (e?.statusCode !== 502 || !(PROVIDER_FAILURE_REASONS as readonly string[]).includes(reason)) throw e;
    outcome = { ok: false, reason, message: String(e.statusMessage ?? "") };
  }

  const after = ((await getTypedDirectus().request(
    readItems("hoa_connections" as any, { filter: { id: { _eq: id } }, fields: [...CONNECTION_PUBLIC_FIELDS], limit: 1 } as any)
  )) ?? []) as Record<string, unknown>[];
  return { ...outcome, connection: connectionOut(after[0] ?? (row as unknown as Record<string, unknown>)) };
});
