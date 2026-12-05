/**
 * POST /api/org/bank/connections — { orgId, publicToken, clientKey,
 * institutionName? } or { orgId, demo: true, clientKey }
 * (docs/spec-bank-accounts.md §4, Decided 11).
 *
 * Exchanges the Link `public_token`, seals `{ accessToken, itemId }`, refuses
 * a duplicate Item (the new Item is removed at Plaid again: it would be
 * billed), creates the row (author in a second write), runs the first sync
 * inline and writes `bank_connected`. A replayed `clientKey` returns the
 * first answer, and exchanges nothing. The demo community, and a server with
 * no Plaid keys, connect the `demo` sample bank.
 *
 * A first sync that fails does not undo the connection: `syncError` carries
 * our reason code, and "Sync now" tries again.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { createAs } from "#core/server/utils/create-as";
import { exchangePublicToken } from "#core/server/connections/plaid-platform";
import { plaidAdapter, plaidConfigFromRuntime } from "#core/server/connections/plaid";
import { syncConnection } from "#core/server/bank/sync";
import { sealedColumnsOf } from "#core/server/connections/admin";
import {
  BANK_CONNECTION_FIELDS, accountOut, bankConnectionOut, bankGate, bankOrgId, buildBankConnectedEntry, guardBank, isDuplicateItem,
  readBankAccounts, readBankConnections, readSealedBankConnection, recordBankEntry, refuseBank, bankRefId,
} from "#core/server/utils/bank";

const CLIENT_KEY = /^[A-Za-z0-9_-]{8,80}$/;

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
    return { connection: bankConnectionOut(connection), accounts: accounts.map(accountOut), ...extra };
  };

  // A replayed key: the first answer, with nothing exchanged or written.
  const replay = existing.find((c) => (c.settings as { clientKey?: unknown } | null)?.clientKey === clientKey);
  if (replay) return answerFor(replay.id, { replayed: true });

  const config = plaidConfigFromRuntime();
  const isDemo = viewer.org?.is_demo === true;
  const wantsDemo = raw?.demo === true;
  if (isDemo && !wantsDemo) refuseBank(403, "demo_sample_only");
  if (wantsDemo && !isDemo && config) refuseBank(400, "demo_unavailable");

  const institutionName = typeof raw?.institutionName === "string" ? raw.institutionName.trim().slice(0, 80) : "";
  let label: string;
  let provider: "plaid" | "demo";
  let secret!: { secret: string; key_version: number; secret_hint: string | null };
  let itemId: string | null = null;
  let institution: string | null = null;
  let undo: (() => Promise<void>) | null = null;

  if (wantsDemo) {
    if (existing.some((c) => c.provider === "demo")) refuseBank(409, "duplicate_demo");
    provider = "demo";
    label = "Sample bank";
    secret = sealedColumnsOf(orgId, {}, []);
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
      const connected = await readBankAccounts(orgId, { status: { _neq: "disconnected" } });
      const byConnection = new Map(existing.map((c) => [c.id as string, (c.institution as string | null) ?? null]));
      const groups = new Map<string, string[]>();
      for (const a of connected) {
        const c = bankRefId(a.connection);
        if (c) groups.set(c, [...(groups.get(c) ?? []), a.mask ?? ""]);
      }
      const others = [...groups].map(([c, m]) => ({ institution: byConnection.get(c) ?? null, masks: m }));
      if (isDuplicateItem({ institution, masks }, others)) refuseBank(409, "duplicate_item");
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
    await undo?.();
    throw e;
  }

  let syncError: string | null = null;
  try {
    const row = await readSealedBankConnection(orgId, created.id);
    if (row) await syncConnection(row);
  } catch (e) {
    syncError = String((e as { data?: { reason?: unknown } })?.data?.reason ?? "error");
    console.warn(`[bank] ${created.id}: first sync failed (${syncError})`);
  }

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
