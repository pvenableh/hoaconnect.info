/**
 * What the Setup › QuickBooks routes share (docs/spec-quickbooks-push.md §7,
 * §8). Everything answers 503 while QuickBooks writing is off.
 */
import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import type { QuickBooksAccess } from "#core/shared/quickbooks/access";
import type { AccountingAdapter, ConnectionAdapter } from "#core/shared/connections/categories";
import { CONNECTION_SECRET_FIELDS, withConnection, type SealedConnectionRow } from "#core/server/connections/call";
import { quickbooksPushOn } from "#core/server/utils/quickbooks";
import type { PushCtx, PushLinkRow } from "#core/server/quickbooks/push";
import { currentLink, quickbooksGate, quickbooksOrgId, readLinks, refId, refuseQuickbooks } from "#core/server/quickbooks/oauth";

export const PUSH_NOT_READY_TEXT = "Writing to QuickBooks is not set up on this server yet.";

export function refuseSetup(statusCode: 400 | 403 | 404 | 409 | 503, reason: string, text: string, data: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: text, message: text, data: { reason, ...data } });
}

export function requirePushOn(): void {
  if (!quickbooksPushOn()) refuseSetup(503, "quickbooks_push_not_ready", PUSH_NOT_READY_TEXT);
}

/** Flag, caller, then the community's live link. */
export async function pushGate(event: H3Event, rawOrgId: unknown, need: keyof QuickBooksAccess, doing: string) {
  requirePushOn();
  const orgId = await quickbooksOrgId(event, rawOrgId);
  const viewer = await quickbooksGate(event, orgId, need, doing);
  const link = currentLink(await readLinks(orgId));
  if (!link) refuseQuickbooks(409, "not_connected");
  return { orgId, viewer, link: link as Record<string, any> };
}

export async function fundsOf(orgId: string): Promise<Array<{ id: string; name: string; kind: string }>> {
  const rows = (await getTypedDirectus().request(
    readItems("finance_funds" as any, { filter: { organization: { _eq: orgId } }, fields: ["id", "name", "kind"], sort: ["name"], limit: -1 } as any)
  )) as Array<Record<string, any>>;
  return (rows ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? ""), kind: String(f.kind ?? "") }));
}

export async function pushCtxFor(orgId: string, link: Record<string, any>, patch: Partial<PushLinkRow> = {}): Promise<PushCtx> {
  const funds = await fundsOf(orgId);
  return {
    orgId,
    link: { ...(link as unknown as PushLinkRow), ...patch },
    operatingFundId: funds.find((f) => f.kind === "operating")?.id ?? "",
    fundNames: Object.fromEntries(funds.map((f) => [f.id, f.name])),
  };
}

/** Ask the connected company something. */
export async function withCompany<T>(orgId: string, link: Record<string, any>, fn: (a: AccountingAdapter) => Promise<T>): Promise<T> {
  const id = refId(link.connection);
  const rows = id
    ? ((await getTypedDirectus().request(
        readItems("hoa_connections" as any, { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...CONNECTION_SECRET_FIELDS], limit: 1 } as any)
      )) as unknown as SealedConnectionRow[])
    : [];
  if (!rows?.[0]) refuseQuickbooks(409, "not_connected");
  return withConnection(rows[0]!, async (a: ConnectionAdapter) => {
    if (a.category !== "accounting") throw new Error("not an accounting connection");
    return fn(a);
  });
}

/** Open holds and writes waiting on a person: the page's "3 things need you", and the all-communities list. */
export async function needsYou(linkId: string): Promise<number> {
  const [holds, rows] = await Promise.all(
    [
      ["quickbooks_holds", "open"],
      ["quickbooks_outbox", "needs_person"],
    ].map(([collection, status]) =>
      getTypedDirectus().request(readItems(collection as any, { filter: { link: { _eq: linkId }, status: { _eq: status } }, fields: ["id"], limit: -1 } as any))
    )
  );
  return ((holds ?? []) as unknown[]).length + ((rows ?? []) as unknown[]).length;
}
