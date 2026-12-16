/**
 * GET /api/org/phone?orgId|slug  (docs/spec-phone-line.md §10.2)
 *
 * The community's `PhoneState`. Admins only (anyone else: 404). No add-on
 * needed, so an admin of a community that has not bought it still sees what
 * to buy. Refreshes the month's usage if it was last read over 10 minutes ago
 * (a failure is ignored).
 */
import { refreshUsage, type PhoneAccountRow } from "#core/server/utils/phone-account";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { phoneOrgId, phoneStateFromRows, phoneStateSpecs } from "#core/server/utils/phone-state";

export default defineEventHandler(async (event) => {
  const orgId = await phoneOrgId(getQuery(event));
  const { rows } = await requirePhoneAdmin(event, orgId, phoneStateSpecs(orgId));
  const line = rows.line?.[0];
  const account = rows.account?.[0] as PhoneAccountRow | undefined;
  if (account?.twilio_subaccount_sid && line?.state === "active") {
    const fresh = await refreshUsage(orgId, { account }).catch(() => account);
    if (fresh) rows.account = [fresh];
  }
  return phoneStateFromRows(orgId, rows);
});
