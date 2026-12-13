/**
 * GET /p/[code] — the short link typed from paper (docs/spec-pay-link.md
 * §2.3, D-102). Rate-limited (10 a minute per IP), then the code is
 * normalised (a wrong length is refused with no read), hashed, and looked up
 * in one read. It only ever redirects on this origin (S14):
 *
 *   a live row     → /pay/<token>, signed from the row
 *   unknown/revoked → /pay/invalid
 *   expired        → /pay/expired?l=<a resend handle, 15 minutes>
 *   too many tries → /pay/invalid?wait=1
 *
 * Logs name the row id, never the code.
 */
import {
  RESEND_HANDLE_TTL_S,
  RESEND_HANDLE_VERSION,
  normalizePayCode,
  payCodeHash,
  signPayToken,
} from "#core/shared/billing/pay-link-token";
import { codeLookupRefused, payLinkKeysFromConfig, setPayLinkHeaders, spendPayLinkBudget, logPayLink } from "#core/server/utils/pay-links";
import { schemaMissing } from "#core/server/utils/quickbooks";

const PAY_CODE_LIMIT = { max: 10, windowMs: 60_000 } as const;

export default defineEventHandler(async (event) => {
  setPayLinkHeaders(event);
  const ip = clientIp(event);
  const log = { route: "code", ip } as { route: string; ip: string; linkId?: string };
  const go = (path: string, outcome: string, reason?: string) => {
    logPayLink(log, outcome, reason);
    return sendRedirect(event, path, 302);
  };

  if (codeLookupRefused(ip) || !rateLimit(`paylink-code:${ip}`, PAY_CODE_LIMIT.max, PAY_CODE_LIMIT.windowMs)) return go("/pay/invalid?wait=1", "refused", "rate_limited");
  const keys = payLinkKeysFromConfig();
  if (!keys.length) return go("/pay/invalid", "refused", "links_off_platform");
  const code = normalizePayCode(getRouterParam(event, "code"));
  if (!code) {
    spendPayLinkBudget(ip);
    return go("/pay/invalid", "refused", "malformed");
  }

  let row: { id: string; expires_at?: string | null; revoked_at?: string | null } | undefined;
  try {
    const read = await readItemsBatch({
      link: {
        collection: "pay_links",
        // One hash per key: a code printed before a rotation still finds its row while PREVIOUS is set.
        filter: { code_hash: { _in: keys.map((k) => payCodeHash(code, k)) } },
        fields: ["id", "expires_at", "revoked_at"],
        limit: 1,
      },
    });
    row = (read.link ?? [])[0] as typeof row;
  } catch (e) {
    if (schemaMissing(e)) return go("/pay/invalid", "refused", "schema_missing");
    throw e;
  }
  if (!row || row.revoked_at) {
    spendPayLinkBudget(ip);
    if (row) log.linkId = row.id;
    return go("/pay/invalid", "refused", row ? "revoked" : "unknown");
  }
  log.linkId = row.id;
  const exp = Math.floor(new Date(String(row.expires_at)).getTime() / 1000);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(exp)) return go("/pay/invalid", "refused", "malformed_expiry");
  if (now >= exp) {
    const handle = signPayToken({ linkId: row.id, exp: now + RESEND_HANDLE_TTL_S }, keys[0]!, RESEND_HANDLE_VERSION);
    return go(`/pay/expired?l=${handle}`, "refused", "expired");
  }
  return go(`/pay/${signPayToken({ linkId: row.id, exp }, keys[0]!)}`, "redirected");
});
