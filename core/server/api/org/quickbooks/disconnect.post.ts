/**
 * POST /api/org/quickbooks/disconnect — { orgId } (docs/spec-quickbooks.md §4,
 * Decided 10).
 *
 * Revokes the refresh token at Intuit (a failure is logged by reason and does
 * not stop the disconnect: the secret is dropped either way), deletes the
 * connection row and its sealed secret, freezes the link and writes
 * `quickbooks_disconnected`. Copied rows and the matching are kept, read-only.
 *
 * Who: admins (`canConnect`), then the Track `quickbooks` module. 409
 * `quickbooks_not_available` before the schema is applied; 404 `not_connected`
 * with no live link.
 */
import { deleteItem, readItems, updateItem } from "@directus/sdk";
import { quickbooksPushOn, syncQuickbooksLeadFlag } from "#core/server/utils/quickbooks";
import { FREEZE_PUSH_PATCH } from "#core/server/quickbooks/connect";
import { readOutbox } from "#core/server/quickbooks/push";
import { CONNECTION_SECRET_FIELDS, failureReasonOf, type SealedConnectionRow } from "#core/server/connections/call";
import { ConnectionSecretsError, connectionKeysFromRuntime, openCredentials } from "#core/server/utils/connection-secrets";
import {
  currentLink, guardQuickbooks, qboDisconnectedEntry, quickbooksConfigFromRuntime, quickbooksGate, quickbooksOrgId, readLinks, recordQuickbooksEntry,
  refId, refuseQuickbooks, revokeToken,
} from "#core/server/quickbooks/oauth";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await quickbooksOrgId(event, raw?.orgId);
  const viewer = await quickbooksGate(event, orgId, "canConnect", "Disconnecting QuickBooks");
  if (!viewer.access.canDisconnect) throw createError({ statusCode: 403, statusMessage: "Disconnecting QuickBooks is for admins." });
  const link = currentLink(await readLinks(orgId));
  if (!link) refuseQuickbooks(404, "not_connected");

  const connectionId = refId(link.connection);
  if (connectionId) {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_connections" as any, {
        filter: { id: { _eq: connectionId }, organization: { _eq: orgId } },
        fields: [...CONNECTION_SECRET_FIELDS],
        limit: 1,
      } as any)
    )) as unknown as SealedConnectionRow[];
    const row = rows[0];
    if (row?.provider === "quickbooks") await revokeAtIntuit(orgId, row);
    // The secret goes now, whatever Intuit said.
    await getTypedDirectus().request(deleteItem("hoa_connections" as any, connectionId));
  }

  const now = new Date().toISOString();
  // The lease is dropped with the freeze: a pass still running loses it, so it
  // writes no cursor and no status after this (it would set a frozen link live).
  await guardQuickbooks(() =>
    getTypedDirectus().request(
      updateItem("quickbooks_links" as any, link.id, { status: "frozen", connection: null, disconnected_by: viewer.userId, disconnected_at: now, lease_owner: null, lease_until: null, ...(quickbooksPushOn() ? FREEZE_PUSH_PATCH : {}) } as any, { fields: ["id"] } as any)
    )
  );

  await syncQuickbooksLeadFlag(orgId);
  const session = await requireUserSession(event);
  const recorded = await recordQuickbooksEntry(
    qboDisconnectedEntry({
      organizationId: orgId,
      company: String(link.company_name ?? "QuickBooks"),
      actor: await ledgerActorFor(orgId, session.user as Record<string, any>),
      occurredAt: now,
    })
  );
  // What will now never be written is said once (spec-quickbooks-push §8).
  const notWritten = quickbooksPushOn() ? (await readOutbox(link.id)).filter((r) => r.status !== "sent" && r.status !== "not_needed").length : 0;
  return { disconnected: link.id as string, recorded, ...(quickbooksPushOn() ? { notWritten } : {}) };
});

/** Revoke the sealed refresh token. Never throws: the reason is logged, the token is not. */
async function revokeAtIntuit(orgId: string, row: SealedConnectionRow): Promise<void> {
  const skip = (why: string) => console.warn(`[quickbooks] ${row.id}: not revoked (${why}); dropping the secret anyway.`);
  const config = quickbooksConfigFromRuntime();
  if (!config) return skip("not configured");
  let refreshToken: string | undefined;
  try {
    refreshToken = openCredentials(String(row.secret ?? ""), orgId, connectionKeysFromRuntime()).refreshToken;
  } catch (e) {
    return skip(e instanceof ConnectionSecretsError ? e.reason : "unreadable");
  }
  if (!refreshToken) return skip("no refresh token");
  try {
    await revokeToken(refreshToken, { config });
  } catch (e) {
    skip(failureReasonOf(e));
  }
}
