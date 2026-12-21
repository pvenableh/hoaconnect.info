/**
 * The guard rails of connecting with QuickBooks writing on
 * (docs/spec-quickbooks-push.md §7). Everything here is reached only while
 * `QUICKBOOKS_PUSH=1`: it names `active_key` and the status `confirming`.
 */
import { deleteItem, readItems, updateItem } from "@directus/sdk";
import { CONNECTION_SECRET_FIELDS, failureReasonOf, type SealedConnectionRow } from "#core/server/connections/call";
import { connectionKeysFromRuntime, openCredentials } from "#core/server/utils/connection-secrets";
import { quickbooksConfigFromRuntime, refId, revokeToken } from "#core/server/quickbooks/oauth";

/** `<environment>:<realm>`: one company per community. The sample company is per community. */
export const activeKeyOf = (environment: string, realmId: string, orgId: string): string =>
  environment === "demo" ? `demo:${orgId}` : `${environment}:${realmId}`;

/** How long a sign-in may wait for "Is this your company?". */
export const CONFIRM_WITHIN_MS = 24 * 3_600_000;

/** The other community already linked to this company, if any. */
export async function companyHolder(key: string, orgId: string): Promise<string | null> {
  const rows = (await getTypedDirectus().request(
    readItems("quickbooks_links" as any, { filter: { active_key: { _eq: key }, organization: { _neq: orgId } }, fields: ["organization"], limit: 1 } as any)
  )) as Array<{ organization?: unknown }>;
  return refId(rows?.[0]?.organization);
}

/** Revoke the link's token and drop its connection row and secret. Never throws for Intuit's sake. */
export async function dropConnection(orgId: string, link: Record<string, any>): Promise<void> {
  const connectionId = refId(link.connection);
  if (!connectionId) return;
  const rows = (await getTypedDirectus().request(
    readItems("hoa_connections" as any, { filter: { id: { _eq: connectionId }, organization: { _eq: orgId } }, fields: [...CONNECTION_SECRET_FIELDS], limit: 1 } as any)
  )) as unknown as SealedConnectionRow[];
  const row = rows?.[0];
  const config = quickbooksConfigFromRuntime();
  if (row?.provider === "quickbooks" && config) {
    try {
      const token = openCredentials(String(row.secret ?? ""), orgId, connectionKeysFromRuntime()).refreshToken;
      if (token) await revokeToken(token, { config });
    } catch (e) {
      console.warn(`[quickbooks] ${row.id}: not revoked (${failureReasonOf(e)}); dropping the secret anyway.`);
    }
  }
  await getTypedDirectus().request(deleteItem("hoa_connections" as any, connectionId));
}

/** "No, that isn't ours": token revoked, connection and link removed. Nothing was copied yet. */
export async function cancelConfirming(orgId: string, link: Record<string, any>): Promise<void> {
  await dropConnection(orgId, link);
  await getTypedDirectus().request(deleteItem("quickbooks_links" as any, link.id));
}

/** The cron's sweep: sign-ins nobody answered within a day. */
export async function sweepUnconfirmed(now: Date): Promise<number> {
  const rows = (await getTypedDirectus().request(
    readItems("quickbooks_links" as any, {
      filter: { status: { _eq: "confirming" }, connected_at: { _lt: new Date(now.getTime() - CONFIRM_WITHIN_MS).toISOString() } },
      fields: ["id", "organization", "connection"],
      limit: 20,
    } as any)
  )) as Array<Record<string, any>>;
  for (const link of rows ?? []) await cancelConfirming(String(refId(link.organization)), link);
  return (rows ?? []).length;
}

/** What a freeze adds with writing on: the company is free again, and nothing more is sent. */
export const FREEZE_PUSH_PATCH = Object.freeze({ active_key: null, push_state: "off" });

export async function releaseCompany(linkId: string): Promise<void> {
  await getTypedDirectus().request(updateItem("quickbooks_links" as any, linkId, { ...FREEZE_PUSH_PATCH } as any, { fields: ["id"] } as any));
}
