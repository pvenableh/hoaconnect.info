/**
 * The `financial_connections.account.*` webhook events
 * (docs/spec-bank-feed-stripe.md §6). They are platform events on a Stripe
 * account shared with Earnest and with pay-by-bank, so most accounts they name
 * were never linked here: the organization comes from our `bank_accounts` row,
 * never from the event's metadata, and an account with no row is ignored.
 *
 * Status events don't trust event order: the connection's accounts are read
 * again from Stripe and the rows follow what they say now.
 *
 *   - any account `disconnected`: its row is marked, and it leaves the sealed
 *     list so the others keep syncing;
 *   - no account left `active` (every one `disconnected`, `inactive` or
 *     gone): the connection is `failing` (the card offers Reconnect; a
 *     connection has no `disconnected` status, and its rows are kept). One
 *     inactive account among active ones leaves the row `active`, as the
 *     sync does (spec §5.2): it gives no rows and the others sync;
 *   - the accounts that are not `active` are kept in `settings.stopped` (their
 *     `fca_` ids), so the card can name them; one that is active again leaves it;
 *   - `deactivates_on` is the earliest date Stripe expects over the accounts.
 *
 * Nothing of Stripe's text, the cursor or a secret is logged or answered. A
 * Directus or Stripe failure here is thrown, so Stripe sends the event again;
 * a failed sync is not (`runSync` records it on the row, the cron catches up).
 */
import { readItems, updateItem, updateItems } from "@directus/sdk";
import { toAccountDraft } from "#core/shared/bank/plaid-map";
import { accountState, fcToPlaidAccount, stoppedOf, type FcAccount } from "#core/shared/bank/stripe-fc-map";
import { lastErrorOf } from "#core/shared/connections/records";
import { modeOfLivemode } from "#core/shared/billing/stripe-mode";
import { isSchemaMissing, runSync, SYNC_ROW_FIELDS, type SyncRow } from "#core/server/bank/sync";
import { providerFailureText } from "#core/server/connections/call";
import { sealedColumnsOf } from "#core/server/connections/admin";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import { fcCredentials, fcSealedOf, type FcSealed } from "#core/server/connections/stripe-fc";
import { readAccount } from "#core/server/connections/stripe-fc-platform";
import { ConnectionSecretsError, connectionKeysFromRuntime, openCredentials } from "#core/server/utils/connection-secrets";

export const BANK_FEED_EVENT_PREFIX = "financial_connections.account.";

const STATUS_EVENTS = ["upcoming_deactivation", "expected_deactivation_date_updated", "deactivated", "reactivated", "disconnected"];

export interface BankFeedEvent {
  readonly type: string;
  readonly livemode: boolean;
  readonly data: { readonly object: unknown };
}

export type BankFeedOutcome =
  | { readonly status: "done"; readonly organization: string }
  | { readonly status: "ignored"; readonly reason: string; readonly organization?: string };

interface AccountRow {
  id: string;
  external_id: string;
  status?: string | null;
  organization?: string | null;
  connection?: string | null;
}

type ConnectionRow = SyncRow & { deactivates_on?: string | null };

const ignored = (reason: string, organization?: string): BankFeedOutcome => ({ status: "ignored", reason, ...(organization ? { organization } : {}) });

export async function handleBankFeedEvent(event: BankFeedEvent): Promise<BankFeedOutcome> {
  const kind = event.type.slice(BANK_FEED_EVENT_PREFIX.length);
  if (kind !== "refreshed_transactions" && kind !== "refreshed_balance" && !STATUS_EVENTS.includes(kind)) return ignored("not_handled");
  const object = event.data.object as (FcAccount & { transaction_refresh?: { status?: string | null } | null }) | null;
  const fca = object?.id;
  if (typeof fca !== "string" || !fca.startsWith("fca_")) return ignored("unknown_account");

  const directus = getTypedDirectus();
  let account: AccountRow | undefined;
  try {
    [account] = (await directus.request(
      readItems("bank_accounts" as any, {
        filter: { external_id: { _eq: fca } },
        fields: ["id", "external_id", "status", "organization", "connection"],
        limit: 1,
      } as any),
    )) as unknown as AccountRow[];
  } catch (e) {
    if (isSchemaMissing(e)) return ignored("unknown_account");
    throw e;
  }
  const orgId = account?.organization;
  if (!account?.connection || !orgId) return ignored("unknown_account");

  const [row] = (await directus.request(
    readItems("hoa_connections" as any, {
      filter: { id: { _eq: account.connection }, organization: { _eq: orgId }, provider: { _eq: "stripe_fc" } },
      fields: [...SYNC_ROW_FIELDS, "deactivates_on"],
      limit: 1,
    } as any),
  )) as unknown as ConnectionRow[];
  if (!row) return ignored("unknown_account");

  const sealed = sealedOf(row, orgId);
  if (!sealed) return ignored("unreadable", orgId);
  if (modeOfLivemode(event.livemode) !== sealed.mode) return ignored("mode_mismatch", orgId);
  // Paused rows were dropped at Stripe; nothing here may turn one back on.
  if (row.status === "paused") return ignored("paused", orgId);

  const done: BankFeedOutcome = { status: "done", organization: orgId };
  if (kind === "refreshed_transactions") {
    if (object?.transaction_refresh?.status === "succeeded") await sync(row);
  } else if (kind === "refreshed_balance") {
    await storeBalance(account, fca, sealed);
  } else {
    const fresh = await applyState(row, orgId, sealed, fca);
    if (kind === "reactivated" && fresh.status === "active") await sync(fresh);
  }
  return done;
}

/** The row's sealed values; null when they no longer open. A server with no usable key throws. */
function sealedOf(row: ConnectionRow, orgId: string): FcSealed | null {
  const keys = connectionKeysFromRuntime();
  try {
    return fcSealedOf(openCredentials(String(row.secret ?? ""), orgId, keys));
  } catch (e) {
    if (e instanceof ConnectionSecretsError) return null;
    throw e;
  }
}

/** One sync under the lock. A held lock, or a bank failure already written on the row, is the cron's to catch up. */
async function sync(row: ConnectionRow): Promise<void> {
  try {
    await runSync(row);
  } catch (e) {
    const reason = (e as { data?: { reason?: unknown } })?.data?.reason;
    if (typeof reason !== "string") throw e;
    console.warn(`[bank] ${row.id}: webhook sync failed (${reason})`);
  }
}

async function storeBalance(account: AccountRow, fca: string, sealed: FcSealed): Promise<void> {
  const read = await readAccount({ account: fca, mode: sealed.mode });
  if (!read) return;
  const plaid = fcToPlaidAccount(read);
  if (!plaid.balance_as_of) return;
  const draft = toAccountDraft(plaid);
  await getTypedDirectus().request(
    updateItem(
      "bank_accounts" as any,
      account.id,
      { balance_current: draft.balance_current, balance_available: draft.balance_available, balance_at: plaid.balance_as_of } as any,
      { fields: ["id"] } as any,
    ),
  );
}

/** The connection and its accounts as Stripe has them now (module doc). Answers the row as written. */
async function applyState(row: ConnectionRow, orgId: string, sealed: FcSealed, fca: string): Promise<ConnectionRow> {
  const directus = getTypedDirectus();
  const ids = sealed.accounts.includes(fca) ? sealed.accounts : [...sealed.accounts, fca];
  const states: Array<{ id: string; state: string; deactivatesOn: string | null }> = [];
  for (const id of ids) {
    const read = await readAccount({ account: id, mode: sealed.mode });
    states.push({ id, ...(read ? accountState(read) : { state: "needs_relink", deactivatesOn: null }) });
  }

  const gone = states.filter((s) => s.state === "disconnected").map((s) => s.id);
  const kept = sealed.accounts.filter((id) => !gone.includes(id));
  if (gone.length) {
    const rows = (await directus.request(
      readItems("bank_accounts" as any, {
        filter: { organization: { _eq: orgId }, external_id: { _in: gone } },
        fields: ["id", "status"],
        limit: -1,
      } as any),
    )) as unknown as AccountRow[];
    const mark = rows.filter((r) => r.status !== "disconnected").map((r) => r.id);
    if (mark.length) await directus.request(updateItems("bank_accounts" as any, mark, { status: "disconnected" } as any, { fields: ["id"] } as any));
  }

  const broken = !states.some((s) => s.state === "active" && kept.includes(s.id));
  const deactivatesOn = states.map((s) => s.deactivatesOn).filter((d): d is string => !!d).sort()[0] ?? null;
  const patch: Record<string, unknown> = {};
  if ((row.deactivates_on ?? null) !== deactivatesOn) patch.deactivates_on = deactivatesOn;
  // An account dropped from the sealed list earlier is not read again: it stays stopped.
  const before = stoppedOf(row.settings);
  const stopped = [...before.filter((id) => !ids.includes(id)), ...states.filter((s) => s.state !== "active").map((s) => s.id)];
  if (stopped.length !== before.length || stopped.some((id) => !before.includes(id))) {
    patch.settings = { ...((row.settings as Record<string, unknown> | null) ?? {}), stopped };
  }
  if (broken && row.status !== "failing") {
    Object.assign(patch, { status: "failing", last_error: lastErrorOf(providerFailureText("provider_auth", "stripe_fc")) });
  } else if (!broken && row.status === "failing") {
    Object.assign(patch, { status: "active", last_error: null });
  }
  // Nothing in an emptied list would be left for Reconnect or a drop to name.
  if (kept.length && kept.length < sealed.accounts.length) {
    Object.assign(patch, sealedColumnsOf(orgId, fcCredentials({ ...sealed, accounts: kept }), []));
  }
  if (Object.keys(patch).length) {
    await directus.request(updateItem("hoa_connections" as any, row.id, patch as any, { fields: ["id"] } as any));
    clearConnectionCache([row.id]);
  }
  return { ...row, ...patch } as ConnectionRow;
}
