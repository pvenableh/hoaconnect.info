/**
 * The Stripe half of connecting, reconnecting and forgetting a bank
 * (docs/spec-bank-feed-stripe.md §7). The routes have gated the caller.
 *
 * The accounts always come from the Session as Stripe answers it, never from
 * the client, and the Session's holder must be this community's. A new link's
 * mode is the community's (`stripeModeFor`); a reconnect keeps the row's.
 *
 * Reconnect: the new Session's accounts replace the sealed list. A new `fca_`
 * with the (mask, subtype) of an account on the row takes that account over,
 * and the cursor's `from` is the day after its newest posted row, so the new
 * link's history (new transaction ids for old rows) is not written twice. Its
 * pending rows can never post, so they are marked removed. Accounts not chosen
 * again become `disconnected`, and the old `fca_` ids are disconnected.
 */
import { updateItem, updateItems } from "@directus/sdk";
import { cursorText, parseCursor, type FcAccount } from "#core/shared/bank/stripe-fc-map";
import type { StripeMode } from "#core/shared/billing/stripe-mode";
import { removedData, syncLockHeld } from "#core/server/bank/sync";
import { sealedColumnsOf } from "#core/server/connections/admin";
import { clearConnectionCache } from "#core/server/connections/list-cache";
import { fcCredentials } from "#core/server/connections/stripe-fc";
import { disconnect, ensureHolder, sessionAccounts, subscribe } from "#core/server/connections/stripe-fc-platform";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { stripeModeFor } from "#core/server/utils/stripe";
import { disconnectAccounts, fcSealedOfRow, readBankAccounts, readSealedBankConnection, refuseBank, bankRefId } from "#core/server/utils/bank";

export interface FcConnect {
  readonly mode: StripeMode;
  readonly customer: string;
  readonly accounts: FcAccount[];
  readonly institution: string | null;
  /** Disconnects the Session's accounts again, for a connect that fails. */
  undo(): Promise<void>;
}

/** Disconnect each account; a failure is logged and the rest are still tried. */
async function dropFcAccounts(mode: StripeMode, ids: readonly string[]): Promise<void> {
  for (const account of ids) {
    await disconnect({ account, mode }).catch(() => console.warn("[bank] a Stripe account was not disconnected."));
  }
}

/** The ids worth subscribing: not those Stripe already reports `inactive` or `disconnected`. */
export const subscribable = (accounts: readonly FcAccount[]): string[] =>
  accounts.filter((a) => a.status !== "inactive" && a.status !== "disconnected").map((a) => a.id);

export async function subscribeFc(mode: StripeMode, ids: readonly string[]): Promise<void> {
  for (const account of ids) await subscribe({ account, mode });
}

async function chosenAccounts(sessionId: string, customer: string, mode: StripeMode) {
  const read = await sessionAccounts({ sessionId, customer, mode });
  if (!read.accounts.length) refuseBank(400, "no_accounts");
  return read;
}

export async function readFcConnect(orgId: string, sessionId: string): Promise<FcConnect> {
  const mode = await stripeModeFor(orgId);
  const customer = await ensureHolder(orgId, mode);
  const { accounts, institution } = await chosenAccounts(sessionId, customer, mode);
  return { mode, customer, accounts, institution, undo: () => dropFcAccounts(mode, accounts.map((a) => a.id)) };
}

/** 409 `duplicate_item`; the new accounts are disconnected, never one a connection already reads. */
export async function fcDuplicateOrDrop(
  orgId: string,
  fc: FcConnect,
  isDuplicate: (next: { institution: string | null; masks: (string | null)[] }) => Promise<boolean>,
): Promise<void> {
  const ids = fc.accounts.map((a) => a.id);
  const held = new Set(
    (await readBankAccounts(orgId, { status: { _neq: "disconnected" }, external_id: { _in: ids } })).map((a) => a.external_id as string),
  );
  const masks = fc.accounts.map((a) => a.last4 ?? null);
  if (!held.size && !(await isDuplicate({ institution: fc.institution, masks }))) return;
  await dropFcAccounts(fc.mode, ids.filter((id) => !held.has(id)));
  refuseBank(409, "duplicate_item");
}

const dayAfter = (date: string) => new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export async function reconnectFc(orgId: string, connectionId: string, sessionId: string, clientKey: string): Promise<void> {
  const row = await readSealedBankConnection(orgId, connectionId);
  if (!row || row.provider !== "stripe_fc") refuseBank(404, "not_found");
  // A run in progress would write its old cursor over the new one.
  if (syncLockHeld(row, new Date())) refuseBank(429, "sync_too_soon");
  const old = fcSealedOfRow(row);
  const { accounts, institution } = await chosenAccounts(sessionId, old.customer, old.mode);
  const ids = accounts.map((a) => a.id);
  const fresh = ids.filter((id) => !old.accounts.includes(id));
  if (row.institution && institution && row.institution !== institution) {
    await dropFcAccounts(old.mode, fresh);
    refuseBank(409, "wrong_bank");
  }

  // Which stored account each new id is: itself (a retry), else the same last four and kind.
  const mine = (await readBankAccounts(orgId)).filter((a) => bankRefId(a.connection) === connectionId);
  const taken = new Map<string, Record<string, any>>();
  for (const a of accounts) {
    if (old.accounts.includes(a.id)) continue;
    const match =
      mine.find((m) => m.external_id === a.id) ??
      mine.find((m) => !ids.includes(m.external_id) && ![...taken.values()].includes(m) && !!m.mask && m.mask === a.last4 && (m.subtype ?? null) === (a.subcategory ?? null));
    if (match) taken.set(a.id, match);
  }

  await subscribeFc(old.mode, subscribable(accounts));

  const specs: Record<string, ReadSpec> = {};
  [...taken.values()].forEach((m, i) => {
    const of = { organization: { _eq: orgId }, account: { _eq: m.id }, removed_at: { _null: true } };
    specs[`posted${i}`] = { collection: "bank_transactions", filter: { ...of, pending: { _eq: false } }, fields: ["date"], sort: ["-date"], limit: 1 } as ReadSpec;
    specs[`pending${i}`] = { collection: "bank_transactions", filter: { ...of, pending: { _eq: true } }, fields: ["id", "match_kind"], limit: -1 } as ReadSpec;
  });
  const read = (taken.size ? await readItemsBatch(specs) : {}) as Record<string, any[]>;

  const cursor = parseCursor(row.sync_cursor ?? null);
  const kept = <T>(of: Record<string, T>) => Object.fromEntries(Object.entries(of).filter(([id]) => ids.includes(id))) as Record<string, T>;
  const next = { ...cursor, refs: kept(cursor.refs), from: kept(cursor.from), run: null };
  const at = new Date().toISOString();
  const gone: Array<Record<string, unknown> & { id: string }> = [];
  [...taken.keys()].forEach((fca, i) => {
    const newest = read[`posted${i}`]?.[0]?.date;
    if (newest) next.from[fca] = dayAfter(String(newest));
    for (const r of read[`pending${i}`] ?? []) gone.push({ id: r.id, ...removedData(r, at) });
  });

  const directus = getTypedDirectus();
  for (const { id, ...data } of gone) await directus.request(updateItem("bank_transactions" as any, id, data as any, { fields: ["id"] } as any));
  // Accounts first: the sync must find each new id on its old row.
  for (const [fca, m] of taken) {
    await directus.request(updateItem("bank_accounts" as any, m.id, { external_id: fca } as any, { fields: ["id"] } as any));
  }
  const unchosen = mine.filter((m) => !ids.includes(m.external_id) && ![...taken.values()].includes(m)).map((m) => m.id as string);
  await disconnectAccounts(unchosen);
  const back = mine.filter((m) => ids.includes(m.external_id) && m.status === "disconnected").map((m) => m.id as string);
  if (back.length) await directus.request(updateItems("bank_accounts" as any, back, { status: "active" } as any, { fields: ["id"] } as any));

  const { secret, key_version, secret_hint } = sealedColumnsOf(orgId, fcCredentials({ mode: old.mode, customer: old.customer, accounts: ids }), []);
  await directus.request(
    updateItem(
      "hoa_connections" as any,
      connectionId,
      {
        secret, key_version, secret_hint,
        status: "active",
        settings: { ...(row.settings ?? {}), clientKey, stopped: [] },
        external_id: sessionId,
        institution: institution ?? row.institution ?? null,
        sync_cursor: cursorText(next),
        deactivates_on: null,
        last_error: null,
      } as any,
      { fields: ["id"] } as any,
    ),
  );
  clearConnectionCache([connectionId]);
  await dropFcAccounts(old.mode, old.accounts.filter((id) => !ids.includes(id)));
}

/**
 * Forgetting a row whose secret no longer opens: the accounts are the
 * platform's, so they are disconnected by id. The row's mode is unreadable, so
 * each mode's key is tried (an account is unknown to the other mode's).
 */
export async function forgetFcAccounts(externalIds: readonly unknown[]): Promise<void> {
  const ids = externalIds.filter((id): id is string => typeof id === "string" && id.startsWith("fca_"));
  for (const account of ids) {
    for (const mode of ["test", "live"] as const) await disconnect({ account, mode }).catch(() => {});
  }
}
