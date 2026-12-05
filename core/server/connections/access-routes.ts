/**
 * What the Building access routes share (docs/spec-connections.md, "Routes":
 * /api/org/security/access/*): the caller, the community's access connection
 * and the checks, in the order every route keeps:
 *
 *   1. who (404 to anyone who may not see door data: members learn nothing),
 *   2. the `security` module (404 `module_off`),
 *   3. the `connection_access` add-on (402),
 *   4. the provider, through the 30-second list cache for lists, through
 *      withConnection always (never photos from the cache),
 *   5. ONE view row, written before the answer (a failed write fails it).
 *
 * The connection: when a community has two access connections, the oldest
 * one that is not paused is read; with only paused ones, the oldest paused one
 * (withConnection answers 409 `connection_paused`); with none, 404
 * `no_connection`.
 */
import type { H3Event } from "h3";
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { requireAddon, requireModule } from "#core/server/utils/addons";
import { requireSeesConnectionData } from "#core/server/utils/security-access";
import type { AccessControlAdapter } from "#core/shared/connections/categories";
import type { ConnectionViewKind } from "#core/shared/connections/records";
import { connectionsOrgId, readConnectionsAs } from "./admin";
import { CONNECTION_SECRET_FIELDS, withConnection, type SealedConnectionRow } from "./call";
import { cachedList, type ListCacheKind } from "./list-cache";
import { logConnectionView } from "./views";

/** Every access connection of the community, oldest first, with the sealed secret (adapter path only). */
export function accessConnectionsSpec(orgId: string): BatchSpec {
  return {
    collection: "hoa_connections",
    filter: { organization: { _eq: orgId }, category: { _eq: "access_control" } },
    fields: CONNECTION_SECRET_FIELDS,
    sort: ["date_created", "id"],
    limit: -1,
  };
}

/** The connection a page reads: the oldest not paused, else the oldest. */
export function chooseAccessConnection(rows: readonly SealedConnectionRow[] | undefined): SealedConnectionRow | null {
  const all = rows ?? [];
  return all.find((r) => r.status !== "paused") ?? all[0] ?? null;
}

export const NO_ACCESS_CONNECTION_TEXT = "This community has no building access connection yet. An admin can add one in Setup › Connections.";

export interface AccessCaller {
  readonly orgId: string;
  readonly userId: string;
  readonly row: SealedConnectionRow;
}

/** Steps 1–3 and the connection, in one read. */
export async function readAccessAs(event: H3Event): Promise<AccessCaller> {
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows, userId } = await readConnectionsAs(event, orgId, { access: accessConnectionsSpec(orgId) });
  requireSeesConnectionData(viewer);
  await requireModule(event, orgId, "security");
  await requireAddon(event, orgId, "connection_access");
  const row = chooseAccessConnection(rows.access as SealedConnectionRow[] | undefined);
  if (!row) throw createError({ statusCode: 404, statusMessage: NO_ACCESS_CONNECTION_TEXT, data: { reason: "no_connection" } });
  return { orgId, userId, row };
}

/** What a page may know of the connection it is reading. */
export function accessConnectionOut(row: SealedConnectionRow): { id: string; label: string | null; provider: string | null } {
  return { id: row.id, label: (row as { label?: string | null }).label ?? null, provider: row.provider ?? null };
}

/**
 * A list through the cache. A paused connection is never answered from the
 * cache: it goes to withConnection, which refuses it.
 */
export function accessList<T>(
  caller: AccessCaller,
  kind: ListCacheKind,
  params: Record<string, unknown>,
  run: (adapter: AccessControlAdapter) => Promise<T>
): Promise<T> {
  const call = () => withConnection(caller.row, (a) => run(a as AccessControlAdapter));
  if (caller.row.status === "paused") return call();
  return cachedList({ orgId: caller.orgId, connectionId: caller.row.id, secret: caller.row.secret, kind, params }, call);
}

/** Step 5: the view row, before the answer. */
export function logAccessView(caller: AccessCaller, kind: ConnectionViewKind, subject?: string | null): Promise<void> {
  return logConnectionView({ orgId: caller.orgId, connectionId: caller.row.id, userId: caller.userId, kind, subject });
}
