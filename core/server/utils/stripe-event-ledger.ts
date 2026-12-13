/**
 * The Stripe event ledger (docs/spec-pay-link.md §7.1, D-118, D-119):
 * `stripe_webhook_events`, one row per Stripe event id, unique on
 * `stripe_event_id`. The webhook claims an event before any handler runs, so
 * a second delivery of the same id is a no-op; handlers keep their own
 * guards for different events about the same object.
 *
 * Before the collection exists (`schemaMissing`), `claimEvent` answers
 * `{ ledger: false }` with one warning per process and the webhook runs as it
 * did before the ledger.
 */
import { createItem, deleteItem, deleteItems, readItems, updateItem } from "@directus/sdk";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { claimDecision, ledgerReason, objectIdOf, pruneBefore, type LedgerStatus } from "#core/shared/billing/webhook-guards";
import { schemaMissing } from "#core/server/utils/quickbooks";

const C = "stripe_webhook_events" as const;

/** The typed client's `request` (a test double needs only this). */
type DirectusLike = Pick<ReturnType<typeof getTypedDirectus>, "request">;

export interface LedgerEvent {
  id: string;
  type: string;
  account?: string | null;
  livemode?: boolean | null;
  data?: { object?: unknown } | null;
}

export type Claim =
  | { ledger: false }
  | { ledger: true; id: string; outcome: "claimed" | "duplicate" | "in_flight" };

let warnedMissing = false;
/** Forget the one-per-process warning (tests). */
export function resetEventLedgerWarning(): void {
  warnedMissing = false;
}

function missing(e: unknown): { ledger: false } {
  if (!warnedMissing) {
    warnedMissing = true;
    console.warn(`[stripe-ledger] ${C} is not readable (not applied yet?): webhooks run without the event ledger.`, (e as any)?.message ?? e);
  }
  return { ledger: false };
}

/**
 * Claim an event (§7.1 step 3). A new id is created `processing`. A known id
 * that finished is a `duplicate`; one held under five minutes is `in_flight`;
 * a stale or failed claim is taken over (`attempts + 1`) and answered
 * `claimed`. The takeover deletes the old row and creates a new one, so the
 * unique `stripe_event_id` lets only one of two simultaneous retries win; the
 * other answers `in_flight`.
 */
export async function claimEvent(directus: DirectusLike, ev: LedgerEvent, now: Date = new Date()): Promise<Claim> {
  const at = now.toISOString();
  const fresh = (attempts: number) => ({
    stripe_event_id: ev.id,
    type: String(ev.type ?? "").slice(0, 100),
    account: ev.account ?? null,
    livemode: ev.livemode === true,
    object_id: objectIdOf(ev.data?.object),
    status: "processing" as const,
    attempts,
    received_at: at,
  });
  try {
    const row = await directus.request(createItem(C, fresh(1)));
    return { ledger: true, id: String(row?.id ?? ""), outcome: "claimed" };
  } catch (e) {
    if (schemaMissing(e)) return missing(e);
    if (!isRecordNotUnique(e)) throw e;
  }

  let existing: { id: string; status?: string | null; received_at?: string | null; attempts?: number | null } | undefined;
  try {
    const rows = (await directus.request(
      readItems(C, {
        filter: { stripe_event_id: { _eq: ev.id } },
        fields: ["id", "status", "received_at", "attempts"],
        limit: 1,
      }),
    )) as any[];
    existing = rows?.[0];
  } catch (e) {
    if (schemaMissing(e)) return missing(e);
    throw e;
  }
  // Unique but unreadable: treat as in flight, and Stripe retries.
  if (!existing) return { ledger: true, id: "", outcome: "in_flight" };

  const decision = claimDecision(existing, now);
  if (decision === "duplicate") return { ledger: true, id: existing.id, outcome: "duplicate" };
  if (decision === "in_flight") return { ledger: true, id: existing.id, outcome: "in_flight" };
  const attempts = Number(existing.attempts ?? 1) + 1;

  // Take over: delete this row by its id, then create. A racer that read the
  // same row finds it gone, and its create meets the unique event id.
  let deleted = true;
  try {
    await directus.request(deleteItem(C, existing.id));
  } catch {
    deleted = !(await rowStillThere(directus, existing.id));
  }
  if (deleted) {
    try {
      const row = await directus.request(createItem(C, fresh(attempts)));
      return { ledger: true, id: String(row?.id ?? ""), outcome: "claimed" };
    } catch (e) {
      if (isRecordNotUnique(e)) return { ledger: true, id: "", outcome: "in_flight" };
      throw e;
    }
  }
  // The row can't be deleted (permissions): take it over in place, as before.
  await directus.request(
    updateItem(C, existing.id, {
      status: "processing",
      attempts,
      received_at: at,
      reason: null,
      finished_at: null,
    }),
  );
  return { ledger: true, id: existing.id, outcome: "claimed" };
}

async function rowStillThere(directus: DirectusLike, id: string): Promise<boolean> {
  try {
    const rows = (await directus.request(readItems(C, { filter: { id: { _eq: id } }, fields: ["id"], limit: 1 }))) as any[];
    return !!rows?.length;
  } catch {
    return true;
  }
}

/**
 * Settle a claimed event: `done`, `refused`, `ignored` or `failed`, with the
 * community the event named. Never throws: a row left `processing` is taken
 * over by the next delivery, and the handlers' own guards make that safe.
 */
export async function settleEvent(
  directus: DirectusLike,
  claim: Claim,
  patch: { status: Exclude<LedgerStatus, "processing">; reason?: unknown; details?: Record<string, unknown> | null; organization?: string | null },
  now: Date = new Date(),
): Promise<void> {
  if (!claim.ledger || !claim.id) return;
  try {
    await directus.request(
      updateItem(C, claim.id, {
        status: patch.status,
        reason: patch.reason == null ? null : ledgerReason(patch.reason),
        ...(patch.details !== undefined ? { details: patch.details } : {}),
        ...(patch.organization ? { organization: patch.organization } : {}),
        finished_at: now.toISOString(),
      }),
    );
  } catch (e: any) {
    console.error(`[stripe-ledger] could not mark ${claim.id} ${patch.status}:`, e?.message ?? e);
  }
}

/**
 * The daily prune (D-119): rows received more than 180 days ago, in one
 * batched delete. Answers whether it ran (false before the apply).
 */
export async function pruneEventLedger(directus: DirectusLike, now: Date = new Date()): Promise<{ ran: boolean; before: string }> {
  const before = pruneBefore(now);
  try {
    // `received_at` is a timestamp typed as a string, and the SDK only allows
    // `_lt` on number and date types: the query alone is cast.
    await directus.request(deleteItems(C, { filter: { received_at: { _lt: before } } } as never));
    return { ran: true, before };
  } catch (e) {
    if (schemaMissing(e)) return { ran: false, before };
    throw e;
  }
}
