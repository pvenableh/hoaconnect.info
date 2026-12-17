/**
 * Turning a connection add-on off pauses that category's connections
 * (docs/spec-connections.md, "Paid add-on and the server check"): status
 * `paused`, credentials kept, so turning it back on within 90 days needs no
 * re-entry. The nightly sweep (./sweep.ts) deletes rows paused longer.
 *
 * Called by the connections toggle (api/org/connections/addon.post.ts) and by
 * the Stripe webhook when its reconcile turns an add-on off. Turning an add-on
 * back on does not resume anything: an admin resumes each connection (PATCH
 * status `active`), so nothing starts reading again unseen.
 *
 * A live bank connection (Plaid, Stripe) is the exception that cannot simply
 * wait (Decided 5): the provider bills while the link is alive, so pausing one
 * removes it there first. A row whose removal fails is left as it was (logged),
 * not paused: it would keep billing unseen.
 */
import { readItems, updateItems } from "@directus/sdk";
import { connectionCategoriesTurnedOff } from "#core/shared/billing/addons";
import type { ConnectionCategory } from "#core/shared/connections/records";
import { BANK_ITEM_PROVIDERS, dropBankItem, readBankItemRows } from "#core/server/utils/bank";
import { clearConnectionCache } from "./list-cache";

/** Pause every connection of `categories` in `orgId` that is not paused yet. Returns how many. */
export async function pauseConnections(orgId: string, categories: readonly ConnectionCategory[]): Promise<number> {
  if (!orgId || !categories.length) return 0;
  const directus = getTypedDirectus();
  const rows = ((await directus.request(
    readItems("hoa_connections" as any, {
      filter: { organization: { _eq: orgId }, category: { _in: [...categories] }, status: { _neq: "paused" } },
      fields: ["id", "provider"],
      limit: -1,
    } as any)
  )) ?? []) as Array<{ id: string; provider?: string | null }>;
  const failed = new Set<string>();
  for (const sealed of await readBankItemRows(rows.filter((r) => BANK_ITEM_PROVIDERS.includes(r.provider ?? "")).map((r) => r.id))) {
    try {
      await dropBankItem(sealed);
    } catch (e) {
      failed.add(sealed.id);
      console.error(`[connections] ${sealed.id}: bank link not removed; left as it was:`, (e as { data?: { reason?: string } })?.data?.reason ?? "error");
    }
  }
  const ids = rows.map((r) => r.id).filter((id) => id && !failed.has(id));
  if (!ids.length) return 0;
  await directus.request(updateItems("hoa_connections" as any, ids, { status: "paused" } as any, { fields: ["id"] } as any));
  clearConnectionCache(ids);
  return ids.length;
}

/** Pause what an `active_addons` change turned off. Never throws (the add-on change stands). */
export async function pauseConnectionsForAddonChange(orgId: string, before: unknown, after: unknown): Promise<number> {
  const off = connectionCategoriesTurnedOff(before, after);
  if (!off.length) return 0;
  try {
    return await pauseConnections(orgId, off);
  } catch (e) {
    console.error(`[connections] ${orgId}: pausing ${off.join(", ")} failed:`, (e as Error)?.message ?? e);
    return 0;
  }
}
