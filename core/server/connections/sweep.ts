/**
 * The connections' two nightly tasks (docs/spec-connections.md, "The
 * records"; Decided 4), run by GET /api/connections/sweep:
 *
 *   views   delete hoa_connection_views rows created before
 *           viewRetentionCutoff(now) (two years)
 *   paused  delete hoa_connections rows paused (status `paused`, last changed,
 *           `date_updated`) before pausedSecretCutoff(now) (90 days). The
 *           whole row goes: `secret` is required, so the credentials cannot be
 *           removed on their own. The view log keeps its rows (SET NULL).
 *
 *   runs    delete quickbooks_sync_runs rows started before
 *           syncRunRetentionCutoff(now) (one year; docs/spec-quickbooks.md
 *           §2). Before `pnpm create:quickbooks` is applied the collection
 *           does not exist: nothing is deleted and the other tasks still run.
 *
 * QuickBooks' mirror rows and its link do not hang off hoa_connections: the
 * link's `connection` is SET NULL (scripts/create-quickbooks.ts), so deleting
 * a paused accounting connection leaves the link (and every copied charge,
 * payment and allocation) in place, read-only.
 *
 * A live bank connection (Plaid, Stripe) is removed at the provider first
 * (Decided 5: it bills while the link is alive); a row whose removal fails is kept, and not
 * read again by this run. Deletes go by id in chunks, so one run's work is bounded; what is left is
 * taken the next night. A dry run reads and counts, deleting nothing.
 */
import { deleteItems, readItems } from "@directus/sdk";
import { pausedSecretCutoff, viewRetentionCutoff } from "#core/shared/connections/records";
import { dropBankItem, readBankItemRows } from "#core/server/utils/bank";

/** Ids read and deleted per round. */
export const SWEEP_CHUNK = 500;
/** Rounds per task per run (SWEEP_CHUNK × this rows at most). */
export const SWEEP_MAX_ROUNDS = 40;
/** QuickBooks sync runs are kept this long. */
export const SYNC_RUN_RETENTION_DAYS = 365;

export function syncRunRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - SYNC_RUN_RETENTION_DAYS * 86_400_000);
}

export interface ConnectionsSweep {
  dry: boolean;
  viewsCutoff: string;
  viewsDeleted: number;
  pausedCutoff: string;
  connectionsDeleted: number;
  runsCutoff: string;
  /** Null when the QuickBooks schema is not applied. */
  runsDeleted: number | null;
}

/** Directus's answer for a collection it does not have. */
const schemaMissing = (e: unknown): boolean => {
  const err = e as { errors?: Array<{ extensions?: { code?: string } }>; response?: { status?: number } } | null;
  return err?.errors?.[0]?.extensions?.code === "FORBIDDEN" || err?.response?.status === 403;
};

async function sweepCollection(collection: string, filter: Record<string, unknown>, dry: boolean): Promise<number> {
  const directus = getTypedDirectus();
  // Ids a bank removal failed for: kept, and left out of the later reads.
  const kept = new Set<string>();
  const read = async (limit: number) =>
    (
      ((await directus.request(
        readItems(collection as any, {
          filter: kept.size ? { _and: [filter, { id: { _nin: [...kept] } }] } : filter,
          fields: ["id"],
          sort: ["id"],
          limit,
        } as any)
      )) ?? []) as Array<{ id: string }>
    ).map((r) => r.id);
  if (dry) return (await read(SWEEP_CHUNK * SWEEP_MAX_ROUNDS)).length;
  let total = 0;
  for (let round = 0; round < SWEEP_MAX_ROUNDS; round++) {
    const read1 = await read(SWEEP_CHUNK);
    if (!read1.length) break;
    const ids = collection === "hoa_connections" ? await withoutFailedBankItems(read1, kept) : read1;
    if (ids.length) await directus.request(deleteItems(collection as any, ids));
    total += ids.length;
    if (read1.length < SWEEP_CHUNK) break;
  }
  return total;
}

/** `ids` less the bank connections whose link could not be removed (added to `kept`). */
async function withoutFailedBankItems(ids: string[], kept: Set<string>): Promise<string[]> {
  for (const row of await readBankItemRows(ids)) {
    try {
      await dropBankItem(row);
    } catch (e) {
      kept.add(row.id);
      console.error(`[connections-sweep] ${row.id}: bank link not removed; kept:`, (e as { data?: { reason?: string } })?.data?.reason ?? "error");
    }
  }
  return ids.filter((id) => !kept.has(id));
}

export async function sweepConnections(opts: { now?: Date; dry?: boolean } = {}): Promise<ConnectionsSweep> {
  const now = opts.now ?? new Date();
  const dry = opts.dry === true;
  const viewsCutoff = viewRetentionCutoff(now).toISOString();
  const pausedCutoff = pausedSecretCutoff(now).toISOString();
  const viewsDeleted = await sweepCollection("hoa_connection_views", { date_created: { _lt: viewsCutoff } }, dry);
  const connectionsDeleted = await sweepCollection(
    "hoa_connections",
    { _and: [{ status: { _eq: "paused" } }, { date_updated: { _lt: pausedCutoff } }] },
    dry
  );
  const runsCutoff = syncRunRetentionCutoff(now).toISOString();
  let runsDeleted: number | null;
  try {
    runsDeleted = await sweepCollection("quickbooks_sync_runs", { started_at: { _lt: runsCutoff } }, dry);
  } catch (e) {
    if (!schemaMissing(e)) throw e;
    runsDeleted = null;
  }
  return { dry, viewsCutoff, viewsDeleted, pausedCutoff, connectionsDeleted, runsCutoff, runsDeleted };
}
