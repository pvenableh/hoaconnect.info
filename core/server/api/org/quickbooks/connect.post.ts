/**
 * POST /api/org/quickbooks/connect — { orgId, provider: "quickbooks" | "demo" }
 * (docs/spec-quickbooks.md §4).
 *
 * QuickBooks: a signed `state` (organization, user, nonce, ten minutes) plus a
 * nonce cookie, and Intuit's authorize URL as `{ url }`; the callback does the
 * rest. 503 `not_configured` without the server's keys. The demo community
 * connects the sample company only (403 `demo_sample_only`).
 * Demo: the sample company, connection and link at once (400 `demo_unavailable`
 * on a real community of a server with production keys; 409 `already_connected`
 * while a link is live).
 *
 * Who: admins (`canConnect`), then the Track `quickbooks` module. 409
 * `quickbooks_not_available` before the schema is applied.
 */
import { deleteItem } from "@directus/sdk";
import { authorizeUrl } from "#core/shared/quickbooks/oauth";
import { signState, STATE_TTL_MS } from "#core/shared/quickbooks/state";
import { createAs } from "#core/server/utils/create-as";
import { quickbooksPushOn, syncQuickbooksLeadFlag } from "#core/server/utils/quickbooks";
import { activeKeyOf } from "#core/server/quickbooks/connect";
import { sealedColumnsOf } from "#core/server/connections/admin";
import { demoAccountingAdapter } from "#core/server/connections/demo";
import {
  currentLink, guardQuickbooks, LINK_FIELDS, linkOut, newNonce, qboConnectedEntry, quickbooksConfigFromRuntime, quickbooksGate, quickbooksOrgId,
  readLinks, recordQuickbooksEntry, refuseQuickbooks, requireQuickbooksConfig, setNonceCookie, stateKeyOf,
} from "#core/server/quickbooks/oauth";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await quickbooksOrgId(event, raw?.orgId);
  const viewer = await quickbooksGate(event, orgId, "canConnect", "Connecting QuickBooks");
  const provider = raw?.provider;
  if (provider !== "quickbooks" && provider !== "demo") refuseQuickbooks(400, "bad_provider");
  const links = await readLinks(orgId);
  const isDemoCommunity = viewer.org?.is_demo === true;

  if (provider === "quickbooks") {
    if (isDemoCommunity) refuseQuickbooks(403, "demo_sample_only");
    const config = requireQuickbooksConfig();
    const now = new Date();
    const nonce = newNonce();
    const state = signState({ orgId, userId: viewer.userId, nonce, exp: now.getTime() + STATE_TTL_MS }, stateKeyOf(config));
    setNonceCookie(event, nonce, STATE_TTL_MS / 1000);
    return { url: authorizeUrl({ clientId: config.clientId, redirectUri: config.redirectUri, state, env: config.environment }) };
  }

  // The sample company.
  const config = quickbooksConfigFromRuntime();
  if (!isDemoCommunity && config?.environment === "production") refuseQuickbooks(400, "demo_unavailable");
  if (currentLink(links)) refuseQuickbooks(409, "already_connected");
  const company = await demoAccountingAdapter().companyInfo();
  const now = new Date().toISOString();

  const connection = await createAs(
    "hoa_connections",
    {
      organization: orgId,
      category: "accounting",
      provider: "demo",
      label: company.companyName,
      status: "active",
      ...sealedColumnsOf(orgId, {}, []),
      settings: null,
      last_ok_at: null,
      last_error: null,
    },
    viewer.userId,
    { query: { fields: ["id"] } }
  );
  let link: Record<string, any>;
  try {
    link = await guardQuickbooks(() =>
      createAs(
        "quickbooks_links",
        {
          organization: orgId,
          connection: connection.id,
          realm_id: company.realmId,
          company_name: company.companyName,
          environment: "demo",
          mode: "quickbooks_leads",
          status: quickbooksPushOn() ? "confirming" : "backfilling",
          ...(quickbooksPushOn() ? { active_key: activeKeyOf("demo", company.realmId, orgId) } : {}),
          connected_by: viewer.userId,
          connected_at: now,
        },
        null,
        { query: { fields: [...LINK_FIELDS] } }
      )
    );
  } catch (e) {
    await getTypedDirectus().request(deleteItem("hoa_connections" as any, connection.id)).catch(() => {});
    throw e;
  }

  await syncQuickbooksLeadFlag(orgId);
  // With writing on, the company is confirmed first; the ledger says "connected" then.
  if (quickbooksPushOn()) return { link: linkOut(link), recorded: false };
  const session = await requireUserSession(event);
  const recorded = await recordQuickbooksEntry(
    qboConnectedEntry({
      organizationId: orgId,
      company: company.companyName,
      actor: await ledgerActorFor(orgId, session.user as Record<string, any>),
      occurredAt: now,
    })
  );
  return { link: linkOut(link), recorded };
});
