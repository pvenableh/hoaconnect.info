/**
 * Webhook guards (docs/spec-pay-link.md §7, package 3.5). Pure: the webhook,
 * its ledger and the tests share them.
 *
 * - `accountRefusal` (§7.2, D-120, D-121): a Connect event that names a
 *   community must come from that community's connected account, and a dues
 *   payment never arrives on the platform's own account.
 * - `claimDecision` (§7.1, D-118): what a second delivery of an event id does,
 *   from the ledger row the first one left.
 */

export type AccountRefusal = "account_mismatch" | "unknown_org" | "platform_dues";

/** How the webhook found the community an event is about. */
export type EventVia = "metadata" | "transaction" | "account" | "none";

export function accountRefusal(input: {
  /** `ev.account`: the connected account, null for the platform's own events. */
  eventAccount: string | null;
  via: EventVia;
  /** The community the object names (or the account names, for `via: account`). */
  orgId: string | null;
  /** That community's `stripe_connect_account_id`. */
  orgAccount: string | null;
  /** A payment_intent.* / charge.* (not a dispute) whose metadata has organization_id and kind !== 'ai_credits'. */
  duesObject: boolean;
}): AccountRefusal | null {
  const { eventAccount, via, orgId, orgAccount, duesObject } = input;
  if (!eventAccount) {
    // The platform's own events: a dues payment is never one (Decided 10).
    return duesObject ? "platform_dues" : null;
  }
  if (via === "metadata" || via === "transaction") {
    if (!orgId) return "unknown_org";
    return orgAccount && orgAccount === eventAccount ? null : "account_mismatch";
  }
  // Found by the account itself (payouts, account.updated, no metadata of ours).
  return null;
}

/** Is this event's object a dues payment (§7.2's `duesObject`)? */
export function isDuesObject(type: string, metadata: Record<string, unknown> | null | undefined): boolean {
  if (!(type.startsWith("payment_intent.") || type.startsWith("charge."))) return false;
  if (type.startsWith("charge.dispute.")) return false;
  const md = metadata ?? {};
  return typeof md.organization_id === "string" && md.organization_id.length > 0 && md.kind !== "ai_credits";
}

// ── The ledger's claim ─────────────────────────────────────────────────────

export type LedgerStatus = "processing" | "done" | "failed" | "refused" | "ignored";

/** A claim held longer than this is a crashed run, and the next delivery takes it over. */
export const STALE_CLAIM_MS = 5 * 60_000;

/** Rows older than this are pruned by the daily sweep (D-119). */
export const LEDGER_RETENTION_DAYS = 180;

export type ClaimDecision = "duplicate" | "in_flight" | "take_over";

/**
 * What a delivery does when its event id is already in the ledger: a
 * finished event (done, refused, ignored) is a duplicate; a claim younger
 * than five minutes is another delivery at work (409, Stripe retries); a
 * stale or failed one is taken over.
 */
export function claimDecision(row: { status?: string | null; received_at?: string | null }, now: Date): ClaimDecision {
  const status = String(row.status ?? "");
  if (status === "done" || status === "refused" || status === "ignored") return "duplicate";
  if (status === "processing") {
    const at = Date.parse(row.received_at ?? "");
    if (Number.isFinite(at) && now.getTime() - at < STALE_CLAIM_MS) return "in_flight";
  }
  return "take_over";
}

/** The ledger's `reason`: at most 500 characters. */
export const ledgerReason = (why: unknown): string => String(why ?? "").slice(0, 500);

/** The first day a row may be pruned before: `now` less the retention. */
export function pruneBefore(now: Date, days = LEDGER_RETENTION_DAYS): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

/** The object id the ledger stores (`pi_…`, `ch_…`, `dp_…`, `po_…`, `acct_…`). */
export function objectIdOf(object: unknown): string | null {
  const id = (object as { id?: unknown } | null)?.id;
  return typeof id === "string" && id ? id.slice(0, 255) : null;
}
