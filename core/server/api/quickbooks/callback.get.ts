/**
 * GET /api/quickbooks/callback — Intuit's redirect after the sign-in
 * (docs/spec-quickbooks.md §4).
 *
 * Session required. The signed `state` must verify against the nonce cookie
 * (a state is good once, ten minutes, for one organization and the user who
 * asked) or the answer is 400 and nothing is exchanged. Then: the caller must
 * still be an admin of that community; the code is exchanged; CompanyInfo is
 * read; the tokens are sealed into a new `accounting` connection and its
 * `quickbooks_links` row is created. A link already live is frozen first (the
 * same company again re-seals its connection; a different one is a company
 * change: its row and secret go, the previous token is revoked, and the new
 * link's `cutover_date` is today). Redirects to Setup › QuickBooks with
 * `?connected=1` or `?error=<reason>`; the code, the tokens and Intuit's text
 * appear nowhere.
 */
import { deleteItem, readItems, updateItem } from "@directus/sdk";
import { tokensFrom } from "#core/shared/quickbooks/oauth";
import { verifyState } from "#core/shared/quickbooks/state";
import { createAs } from "#core/server/utils/create-as";
import { quickbooksPushOn, syncQuickbooksLeadFlag } from "#core/server/utils/quickbooks";
import { activeKeyOf, companyHolder, FREEZE_PUSH_PATCH } from "#core/server/quickbooks/connect";
import { CONNECTION_SECRET_FIELDS, failureReasonOf, type SealedConnectionRow } from "#core/server/connections/call";
import { sealedColumnsOf } from "#core/server/connections/admin";
import { quickbooksAdapter } from "#core/server/connections/quickbooks";
import { ConnectionSecretsError, connectionKeysFromRuntime, openCredentials } from "#core/server/utils/connection-secrets";
import {
  currentLink, exchangeCode, guardQuickbooks, LINK_FIELDS, qboCompanyChangedEntry, qboConnectedEntry, quickbooksConfigFromRuntime, quickbooksGate,
  readLinks, recordQuickbooksEntry, refId, revokeToken, stateKeyOf, takeNonceCookie, type QuickbooksConfig,
} from "#core/server/quickbooks/oauth";

const bad = (reason: string, statusCode = 400) => createError({ statusCode, statusMessage: "This QuickBooks sign-in can't be used. Start again from Setup.", data: { reason } });

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const sessionUser = String((session.user as { id?: unknown } | undefined)?.id ?? "");
  const query = getQuery(event);
  const cookieNonce = takeNonceCookie(event);

  const config = quickbooksConfigFromRuntime();
  if (!config) throw bad("not_configured", 503);
  const verified = verifyState(typeof query.state === "string" ? query.state : null, cookieNonce, stateKeyOf(config), new Date());
  if (!verified || !sessionUser || verified.userId !== sessionUser) throw bad("bad_state");
  const orgId = verified.orgId;

  const back = await returnTo(orgId);
  const fail = (reason: string) => sendRedirect(event, `${back}?error=${encodeURIComponent(reason)}`, 302);

  try {
    await quickbooksGate(event, orgId, "canConnect", "Connecting QuickBooks");
  } catch {
    return fail("forbidden");
  }
  if (typeof query.error === "string") return fail("access_denied");
  const code = typeof query.code === "string" ? query.code : "";
  const realmId = typeof query.realmId === "string" ? query.realmId.trim() : "";
  if (!code || !realmId || realmId.length > 32) return fail("missing_code");

  const pushOn = quickbooksPushOn();
  let links: Array<Record<string, any>>;
  try {
    links = await readLinks(orgId);
  } catch {
    return fail("quickbooks_not_available");
  }
  const previous = currentLink(links);

  // One company, one community (spec-quickbooks-push §7): told before the code is spent.
  const activeKey = activeKeyOf(config.environment, realmId, orgId);
  const linkedElsewhere = () => sendRedirect(event, `${back}?error=company_linked&realm=${encodeURIComponent(realmId)}`, 302);
  if (pushOn && (await companyHolder(activeKey, orgId))) return linkedElsewhere();
  // A granted manager may connect, never swap the community's company.
  if (pushOn && previous && previous.status !== "confirming" && (previous.realm_id !== realmId || previous.environment !== config.environment)) {
    try {
      await quickbooksGate(event, orgId, "canChangeCompany", "Changing the QuickBooks company");
    } catch {
      return fail("forbidden");
    }
  }

  // The code is single-use: nothing above this line spends it.
  const now = new Date();
  let tokens;
  try {
    tokens = tokensFrom(await exchangeCode(code, { config }), now, realmId);
  } catch (e) {
    console.warn(`[quickbooks] ${orgId}: code exchange failed (${failureReasonOf(e)}).`);
    return fail("exchange_failed");
  }

  let company: string;
  try {
    // The tokens are fresh: nothing is rotated, so nothing is saved.
    const adapter = quickbooksAdapter({ ...tokens }, { config, saveCredentials: async () => {} });
    company = (await adapter.companyInfo()).companyName;
  } catch (e) {
    console.warn(`[quickbooks] ${orgId}: company not readable (${failureReasonOf(e)}).`);
    await revokeQuietly(tokens.refreshToken, config);
    return fail("company_unreadable");
  }

  const sameCompany = !!previous && previous.realm_id === realmId && previous.environment === config.environment && !!refId(previous.connection);
  // A link still waiting for "is this your company?" was never in use: replacing it is no change of company.
  const companyChanged = !!previous && !sameCompany && previous.status !== "confirming";
  const sealed = sealedColumnsOf(orgId, { ...tokens }, []);
  const occurredAt = now.toISOString();

  try {
    if (sameCompany && previous) {
      // The same company again: new tokens into the same connection, the link carries on.
      const connectionId = refId(previous.connection)!;
      await getTypedDirectus().request(
        updateItem("hoa_connections" as any, connectionId, { ...sealed, status: "active", last_error: null, label: company } as any, { fields: ["id"] } as any)
      );
      await guardQuickbooks(() =>
        getTypedDirectus().request(
          updateItem("quickbooks_links" as any, previous.id, { company_name: company, last_error: null, status: previous.status === "failing" ? "live" : previous.status } as any, { fields: ["id"] } as any)
        )
      );
    } else {
      if (previous) await freezePrevious(orgId, previous, sessionUser, occurredAt, config);
      const connection = await createAs(
        "hoa_connections",
        { organization: orgId, category: "accounting", provider: "quickbooks", label: company.slice(0, 80), status: "active", ...sealed, settings: null, last_ok_at: occurredAt, last_error: null },
        sessionUser,
        { query: { fields: ["id"] } }
      );
      try {
        await guardQuickbooks(() =>
          createAs(
            "quickbooks_links",
            {
              organization: orgId,
              connection: connection.id,
              realm_id: realmId,
              company_name: company,
              environment: config.environment,
              mode: "quickbooks_leads",
              status: pushOn ? "confirming" : "backfilling",
              ...(pushOn ? { active_key: activeKey } : {}),
              cutover_date: companyChanged ? occurredAt.slice(0, 10) : null,
              connected_by: sessionUser,
              connected_at: occurredAt,
            },
            null,
            { query: { fields: [...LINK_FIELDS] } }
          )
        );
      } catch (e) {
        await getTypedDirectus().request(deleteItem("hoa_connections" as any, connection.id)).catch(() => {});
        throw e;
      }
    }
  } catch (e) {
    console.error(`[quickbooks] ${orgId}: connect not saved (${(e as { data?: { reason?: unknown } })?.data?.reason ?? "error"}).`);
    await revokeQuietly(tokens.refreshToken, config);
    // Another community took the company between the check and the write.
    if (pushOn && (await companyHolder(activeKey, orgId).catch(() => null))) return linkedElsewhere();
    return fail("not_saved");
  }

  await syncQuickbooksLeadFlag(orgId);
  // Nothing is connected until the company is confirmed; the ledger says so then.
  if (pushOn && !sameCompany) return sendRedirect(event, `${back}?connected=1`, 302);
  const actor = await ledgerActorFor(orgId, session.user as Record<string, any>);
  await recordQuickbooksEntry(
    companyChanged && previous
      ? qboCompanyChangedEntry({ organizationId: orgId, from: String(previous.company_name ?? "the previous company"), to: company, actor, occurredAt })
      : qboConnectedEntry({ organizationId: orgId, company, actor, occurredAt })
  );
  return sendRedirect(event, `${back}?connected=1`, 302);
});

/** Setup › QuickBooks of this community; the home page when its slug cannot be read. */
async function returnTo(orgId: string): Promise<string> {
  try {
    const rows = (await getTypedDirectus().request(readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["slug"], limit: 1 } as any))) as Array<{ slug?: string }>;
    const slug = rows[0]?.slug;
    if (slug) return `/${encodeURIComponent(slug)}/admin/settings/quickbooks`;
  } catch {
    // Fall through.
  }
  return "/";
}

async function revokeQuietly(refreshToken: string, config: QuickbooksConfig): Promise<void> {
  try {
    await revokeToken(refreshToken, { config });
  } catch (e) {
    console.warn(`[quickbooks] token not revoked (${failureReasonOf(e)}).`);
  }
}

/** Company change: revoke the previous company's token, drop its connection and secret, freeze its link (rows kept). */
async function freezePrevious(orgId: string, previous: Record<string, any>, userId: string, at: string, config: QuickbooksConfig): Promise<void> {
  const connectionId = refId(previous.connection);
  if (connectionId) {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_connections" as any, { filter: { id: { _eq: connectionId }, organization: { _eq: orgId } }, fields: [...CONNECTION_SECRET_FIELDS], limit: 1 } as any)
    )) as unknown as SealedConnectionRow[];
    const row = rows[0];
    if (row?.provider === "quickbooks") {
      try {
        const token = openCredentials(String(row.secret ?? ""), orgId, connectionKeysFromRuntime()).refreshToken;
        if (token) await revokeQuietly(token, config);
      } catch (e) {
        console.warn(`[quickbooks] ${row.id}: previous token not revoked (${e instanceof ConnectionSecretsError ? e.reason : "unreadable"}).`);
      }
    }
    await getTypedDirectus().request(deleteItem("hoa_connections" as any, connectionId));
  }
  await guardQuickbooks(() =>
    getTypedDirectus().request(
      updateItem("quickbooks_links" as any, previous.id, { status: "frozen", connection: null, disconnected_by: userId, disconnected_at: at, lease_owner: null, lease_until: null, ...(quickbooksPushOn() ? FREEZE_PUSH_PATCH : {}) } as any, { fields: ["id"] } as any)
    )
  );
}
