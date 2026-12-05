/**
 * Backfill order and change-detection choice (docs/spec-quickbooks.md §5).
 * Pure. The stored `backfill_cursor` is null when done; a fresh link is seeded
 * with `startCursor()`, so `nextBackfillQuery(null)` means "nothing left".
 */

export const BACKFILL_ORDER = ["CompanyInfo", "Class", "Item", "Customer", "Invoice", "CreditMemo", "Payment"] as const;
export type BackfillEntity = (typeof BACKFILL_ORDER)[number];

export const MAX_RESULTS = 1000;
/** CDC keeps 30 days; re-list when ours is older than 29. */
export const CDC_MAX_AGE_DAYS = 29;

export interface BackfillCursor {
  entity: BackfillEntity;
  /** 1-based, as in the query language. */
  startPosition: number;
}

/** Entities filtered by transaction date against the cutover. */
const DATED: ReadonlySet<BackfillEntity> = new Set(["Invoice", "CreditMemo", "Payment"]);
/** Entities whose inactive rows matter (history refers to them). */
const WITH_INACTIVE: ReadonlySet<BackfillEntity> = new Set(["Class", "Item", "Customer"]);

export function startCursor(): BackfillCursor {
  return { entity: BACKFILL_ORDER[0], startPosition: 1 };
}

export function nextBackfillQuery(
  cursor: BackfillCursor | null,
  cutover: string | null = null,
): { entity: BackfillEntity; query: string; startPosition: number } | null {
  if (!cursor) return null;
  const { entity, startPosition } = cursor;
  if (!BACKFILL_ORDER.includes(entity)) return null;
  let where = "";
  if (WITH_INACTIVE.has(entity)) where = " where Active IN (true, false)";
  else if (DATED.has(entity) && cutover) where = ` where TxnDate >= '${cutover.slice(0, 10)}'`;
  const order = entity === "CompanyInfo" ? "" : " order by Id";
  const query = `select * from ${entity}${where}${order} startposition ${startPosition} maxresults ${MAX_RESULTS}`;
  return { entity, query, startPosition };
}

/** The cursor after a page of `got` rows; null when the last entity is done. */
export function advance(cursor: BackfillCursor, got: number): BackfillCursor | null {
  const full = cursor.entity !== "CompanyInfo" && got >= MAX_RESULTS;
  if (full) return { entity: cursor.entity, startPosition: cursor.startPosition + got };
  const i = BACKFILL_ORDER.indexOf(cursor.entity);
  const next = BACKFILL_ORDER[i + 1];
  return next ? { entity: next, startPosition: 1 } : null;
}

export type ChangePlan = { kind: "cdc"; since: string } | { kind: "reconcile" };

export function changePlan(cdcSince: string | Date | null | undefined, now: Date): ChangePlan {
  if (!cdcSince) return { kind: "reconcile" };
  const since = cdcSince instanceof Date ? cdcSince : new Date(cdcSince);
  if (Number.isNaN(since.getTime())) return { kind: "reconcile" };
  const ageMs = now.getTime() - since.getTime();
  if (ageMs > CDC_MAX_AGE_DAYS * 86_400_000) return { kind: "reconcile" };
  return { kind: "cdc", since: since.toISOString() };
}
