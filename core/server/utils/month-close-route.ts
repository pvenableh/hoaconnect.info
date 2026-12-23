/**
 * What every month-close route does first (docs/spec-month-close.md §3; package C.2):
 * a signed-in member, the community's close context read with the app's client,
 * 404 when the community keeps no ledger. Refusals become 4xx with their plain message.
 */
import type { H3Event } from "h3";
import { isUuid } from "#core/shared/uuid";
import { CloseRefusal, loadCloseContext, type CloseContext } from "./month-close";

export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function requireCloseContext(event: H3Event, orgId: string): Promise<CloseContext> {
  const session = await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  if (!isUuid(orgId)) throw createError({ statusCode: 400, message: "That community id is not valid." });
  const userId = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  // The same finance-module check the statements route makes (R.1): a community with every money toggle off keeps no books screens.
  await requireAnyModule(event, orgId, ["payments", "expenses", "receivables"]);
  const ctx = await loadCloseContext(getTypedDirectus(), orgId, userId, { pmRoleId: (useRuntimeConfig().public as Record<string, any>).directusRolePropertyManager ?? null });
  if (!ctx) throw createError({ statusCode: 404, message: "This community does not keep its books here." });
  return ctx;
}

/** Turn a close refusal into the HTTP error the screens show; rethrow anything else. */
export function closeRefusalToHttp(e: unknown): never {
  if (e instanceof CloseRefusal) {
    throw createError({ statusCode: e.statusCode, message: e.message, data: (e as { warning?: boolean }).warning ? { warning: true } : undefined });
  }
  throw e;
}
