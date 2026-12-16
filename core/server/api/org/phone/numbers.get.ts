/**
 * GET /api/org/phone/numbers?orgId|slug&areaCode  (docs/spec-phone-line.md §10.2, §10.3)
 *
 * Up to 20 local numbers for sale in an area code. Admin, then the
 * `phone_line` add-on. 20 searches a minute per community.
 */
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { rateLimit } from "#core/server/utils/rate-limit";
import { isPhoneConfigured, logTwilioFailure, searchNumbers } from "#core/server/utils/twilio-master";
import { BLOCKED_AREA_CODES, isDialableNumber } from "#core/shared/phone/numbers";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await phoneOrgId(query);
  await requirePhoneAdmin(event, orgId);
  await requireAddon(event, orgId, "phone_line");

  const areaCode = String(query.areaCode ?? "").trim();
  if (!/^[2-9]\d{2}$/.test(areaCode) || BLOCKED_AREA_CODES.has(areaCode)) throw phoneError(400, "Enter a three-digit area code.", "area_code");
  if (!rateLimit(`phone-numbers:${orgId}`, 20, 60_000)) throw phoneError(429, "Too many searches. Wait a minute and try again.", "rate_limited");
  if (!isPhoneConfigured()) throw phoneError(503, "Phone service isn't set up on this server yet.", "not_configured");

  try {
    const found = await searchNumbers(areaCode);
    return { numbers: found.filter((n) => isDialableNumber(n.number)).slice(0, 20).map((n) => ({ number: n.number, label: n.label, place: n.place })) };
  } catch (e: any) {
    if (e?.statusCode) throw e;
    logTwilioFailure("number search", e);
    throw phoneError(502, "We couldn't reach the phone company. Try again in a minute.", "provider");
  }
});
