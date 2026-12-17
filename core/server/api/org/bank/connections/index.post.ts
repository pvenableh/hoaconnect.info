/**
 * POST /api/org/bank/connections — { orgId, publicToken, clientKey,
 * institutionName? }, { orgId, sessionId, clientKey, connectionId? } or
 * { orgId, demo: true, clientKey }
 * (docs/spec-bank-accounts.md §4, Decided 11; spec-bank-feed-stripe §7).
 *
 * Exchanges the Link `public_token`, seals `{ accessToken, itemId }`, refuses
 * a duplicate Item (the new Item is removed at Plaid again: it would be
 * billed), creates the row (author in a second write), runs the first sync
 * inline and writes `bank_connected`. A replayed `clientKey` returns the
 * first answer, and exchanges nothing. The demo community, and a server with
 * no provider keys, connect the `demo` sample bank.
 *
 * Stripe: the accounts are read from the Session at Stripe, whose holder must
 * be this community's; they are sealed with the mode and subscribed. With
 * `connectionId` (Reconnect) the row is re-pointed instead of a second one
 * made (core/server/bank/stripe-connect.ts).
 *
 * A create that fails part way leaves no row and no live link: a row Directus
 * made before failing is deleted, and the link is removed at the provider.
 *
 * A first sync that fails does not undo the connection: `syncError` carries
 * our reason code, and "Sync now" tries again.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { createAs } from "#core/server/utils/create-as";
import { exchangePublicToken } from "#core/server/connections/plaid-platform";
import { plaidAdapter, plaidConfigFromRuntime } from "#core/server/connections/plaid";
import { deleteItem } from "@directus/sdk";
import { runSync } from "#core/server/bank/sync";
import { fcDuplicateOrDrop, readFcConnect, reconnectFc, subscribable, subscribeFc, type FcConnect } from "#core/server/bank/stripe-connect";
import { fcCredentials } from "#core/server/connections/stripe-fc";
import { sealedColumnsOf } from "#core/server/connections/admin";
import {
  BANK_CONNECTION_FIELDS, accountOut, bankConnectionOut, bankGate, bankOrgId, buildBankConnectedEntry, guardBank, isDuplicateItem,
  readBankAccounts, readBankConnections, readSealedBankConnection, realBankFeedConfigured, recordBankEntry, refuseBank, bankRefId,
} from "#core/server/utils/bank";

const CLIENT_KEY = /^[A-Za-z0-9_-]{8,80}$/;

/** The first sync, under the same lock and attempt floor as the cron: our reason code when it fails. */
async function firstSync(orgId: string, id: string): Promise<string | null> {
  try {
    const row = await readSealedBankConnection(orgId, id);
    if (row) await runSync(row);
    return null;
  } catch (e) {
    const reason = String((e as { data?: { reason?: unknown } })?.data?.reason ?? "error");
    console.warn(`[bank] ${id}: first sync failed (${reason})`);
    return reason;
  }
}

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canConnect", "Connecting a bank");

  const clientKey = typeof raw?.clientKey === "string" ? raw.clientKey.trim() : "";
  if (!CLIENT_KEY.test(clientKey)) refuseBank(400, "client_key_required");

  const existing = await readBankConnections(orgId);
  const answerFor = async (connectionId: string, extra: Record<string, unknown> = {}) => {
    const connection = (await readBankConnections(orgId)).find((c) => c.id === connectionId)!;
    const accounts = (await readBankAccounts(orgId)).filter((a) => bankRefId(a.connection) === connectionId);
    return { connection: bankConnectionOut(connection, accounts), accounts: accounts.map(accountOut), ...extra };
  };

  // A replayed key: the first answer, with nothing exchanged or written.
  const replay = existing.find((c) => (c.settings as { clientKey?: unknown } | null)?.clientKey === clientKey);
  if (replay) return answerFor(replay.id, { replayed: true });

  const config = plaidConfigFromRuntime();
  const sessionId = typeof raw?.sessionId === "string" ? raw.sessionId.trim() : "";
  const connectionId = typeof raw?.connectionId === "string" ? raw.connectionId.trim() : "";
  const isDemo = viewer.org?.is_demo === true;
  const wantsDemo = raw?.demo === true;
  if (isDemo && !wantsDemo) refuseBank(403, "demo_sample_only");
  if (wantsDemo && !isDemo && realBankFeedConfigured()) refuseBank(400, "demo_unavailable");

  const institutionName = typeof raw?.institutionName === "string" ? raw.institutionName.trim().slice(0, 80) : "";
  let label: string;
  let provider: "plaid" | "demo" | "stripe_fc";
  let secret!: { secret: string; key_version: number; secret_hint: string | null };
  let itemId: string | null = null;
  let institution: string | null = null;
  let undo: (() => Promise<void>) | null = null;

  /** Refuses a second link to accounts this community already has a feed for. */
  const isDuplicate = async (next: { institution: string | null; masks: (string | null)[] }) => {
    const connected = await readBankAccounts(orgId, { status: { _neq: "disconnected" } });
    const byConnection = new Map(existing.map((c) => [c.id as string, (c.institution as string | null) ?? null]));
    const groups = new Map<string, string[]>();
    for (const a of connected) {
      const c = bankRefId(a.connection);
      if (c) groups.set(c, [...(groups.get(c) ?? []), a.mask ?? ""]);
    }
    const others = [...groups].map(([c, m]) => ({ institution: byConnection.get(c) ?? null, masks: m }));
    return isDuplicateItem(next, others);
  };

  if (connectionId && !sessionId) refuseBank(400, "session_required");
  if (wantsDemo) {
    if (existing.some((c) => c.provider === "demo")) refuseBank(409, "duplicate_demo");
    provider = "demo";
    label = "Sample bank";
    secret = sealedColumnsOf(orgId, {}, []);
  } else if (sessionId) {
    if (connectionId) {
      await reconnectFc(orgId, connectionId, sessionId, clientKey);
      const syncError = await firstSync(orgId, connectionId);
      return { ...(await answerFor(connectionId)), ...(syncError ? { syncError } : {}) };
    }
    const fc: FcConnect = await readFcConnect(orgId, sessionId);
    await fcDuplicateOrDrop(orgId, fc, isDuplicate);
    provider = "stripe_fc";
    label = fc.institution?.slice(0, 80) || "Bank";
    itemId = sessionId;
    institution = fc.institution;
    undo = fc.undo;
    try {
      secret = sealedColumnsOf(orgId, fcCredentials({ mode: fc.mode, customer: fc.customer, accounts: fc.accounts.map((a) => a.id) }), []);
      // An account Stripe already reports closed is sealed (it may come back) but not subscribed.
      await subscribeFc(fc.mode, subscribable(fc.accounts));
    } catch (e) {
      await undo();
      throw e;
    }
  } else {
    const publicToken = typeof raw?.publicToken === "string" ? raw.publicToken.trim() : "";
    if (!publicToken || publicToken.length > 500) refuseBank(400, "public_token_required");
    provider = "plaid";
    label = institutionName || "Bank";
    const exchanged = await exchangePublicToken(publicToken);
    itemId = exchanged.itemId;
    institution = exchanged.institutionId;
    const adapter = plaidAdapter(exchanged.accessToken, { config: config! });
    // The new Item exists at Plaid now and is billed: any refusal below removes it again.
    undo = () => adapter.removeItem().catch(() => {});
    try {
      const masks = (await adapter.listAccounts()).map((a) => a.mask ?? null);
      if (await isDuplicate({ institution, masks })) refuseBank(409, "duplicate_item");
      secret = sealedColumnsOf(orgId, { accessToken: exchanged.accessToken, itemId: exchanged.itemId }, []);
    } catch (e) {
      await undo();
      throw e;
    }
  }

  let created: Record<string, any>;
  try {
    created = await guardBank(() =>
      createAs(
        "hoa_connections",
        {
          organization: orgId,
          category: "bank_feed",
          provider,
          label,
          status: "active",
          ...secret,
          settings: { clientKey },
          external_id: itemId,
          institution,
          sync_cursor: null,
          last_synced_at: null,
          last_ok_at: null,
          last_error: null,
        },
        viewer.userId,
        { query: { fields: [...BANK_CONNECTION_FIELDS] } }
      )
    );
  } catch (e) {
    // Directus may have made the row before it failed: it goes before the link does, or it is left with a dead one.
    try {
      const made = (await readBankConnections(orgId)).find((c) => (c.settings as { clientKey?: unknown } | null)?.clientKey === clientKey);
      if (made) await getTypedDirectus().request(deleteItem("hoa_connections" as any, made.id));
    } catch {
      console.error("[bank] a half-made connection may be left; Disconnect removes it.");
    }
    await undo?.();
    throw e;
  }

  const syncError = await firstSync(orgId, created.id);

  const answer = await answerFor(created.id);
  const recorded = await recordBankEntry(
    buildBankConnectedEntry({
      organizationId: orgId,
      institution: label,
      accounts: answer.accounts,
      actor: await ledgerActorFor(orgId, (await requireUserSession(event)).user as Record<string, any>),
      occurredAt: new Date().toISOString(),
    })
  );
  return { ...answer, recorded, ...(syncError ? { syncError } : {}) };
});
