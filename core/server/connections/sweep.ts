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
 * Deletes go by id in chunks, so one run's work is bounded; what is left is
 * taken the next night. A dry run reads and counts, deleting nothing.
 */
import { deleteItems, readItems } from "@directus/sdk";
import { pausedSecretCutoff, viewRetentionCutoff } from "#core/shared/connections/records";

/** Ids read and deleted per round. */
export const SWEEP_CHUNK = 500;
/** Rounds per task per run (SWEEP_CHUNK × this rows at most). */
export const SWEEP_MAX_ROUNDS = 40;

export interface ConnectionsSweep {
  dry: boolean;
  viewsCutoff: string;
  viewsDeleted: number;
  pausedCutoff: string;
  connectionsDeleted: number;
}

async function sweepCollection(collection: string, filter: Record<string, unknown>, dry: boolean): Promise<number> {
  const directus = getTypedDirectus();
  const read = async (limit: number) =>
    (((await directus.request(readItems(collection as any, { filter, fields: ["id"], sort: ["id"], limit } as any))) ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (dry) return (await read(SWEEP_CHUNK * SWEEP_MAX_ROUNDS)).length;
  let total = 0;
  for (let round = 0; round < SWEEP_MAX_ROUNDS; round++) {
    const ids = await read(SWEEP_CHUNK);
    if (!ids.length) break;
    await directus.request(deleteItems(collection as any, ids));
    total += ids.length;
    if (ids.length < SWEEP_CHUNK) break;
  }
  return total;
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
  return { dry, viewsCutoff, viewsDeleted, pausedCutoff, connectionsDeleted };
}
