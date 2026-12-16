/**
 * POST /api/org/phone/addon  { orgId|slug, addon: "phone_line" | "phone_voice", enabled }
 * (docs/spec-phone-line.md §10.2, §10.3, §11.3)
 *
 * Turns a phone add-on on or off on the band subscription; the Stripe work is
 * core/server/utils/addon-toggle.ts, as for storage and connections.
 *
 * - Admins only; everyone else, signed in or not, gets 404 "Not found".
 * - `phone_voice` on while the line is off: 409 `phone_line_required`, nothing charged.
 * - Turning either on while its service isn't set up on this server (Twilio for
 *   the line, ElevenLabs for the voice): 503 `not_configured`, nothing charged.
 *   Turning off always works.
 * - `phone_line` off removes the voice item first, then the line item. If the
 *   line item fails the error is answered and the voice stays off; trying again finishes.
 * - Afterwards `applyPhoneAddonChange` (phone-lifecycle.ts) suspends or
 *   restores the line. It never throws.
 *
 * Answers `{ addon, enabled, addons, held }`; `held` is the date a switched-off
 * line's number is released, or null.
 */
import { readItem, readItems } from "@directus/sdk";
import { resolveOrgId } from "#core/server/utils/org-id";
import { toggleAddon } from "#core/server/utils/addon-toggle";
import { applyPhoneAddonChange } from "#core/server/utils/phone-lifecycle";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { voiceConfigured } from "#core/server/utils/phone-voice";
import { isPhoneConfigured } from "#core/server/utils/twilio-master";
import { isPhoneAddon } from "#core/shared/billing/addons";
import { PHONE_HOLD_DAYS, phoneAddonsOf } from "#core/shared/phone/addons";

const refuse = (statusCode: number, statusMessage: string, reason?: string) =>
  createError({ statusCode, statusMessage, ...(reason ? { data: { reason } } : {}) });

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await resolveOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  if (!orgId) throw refuse(404, "Not found");

  // The role first: nobody who is not an active admin learns the feature exists.
  await requirePhoneAdmin(event, String(orgId));

  const addon = raw?.addon;
  if (!isPhoneAddon(addon)) throw refuse(400, "Unknown add-on", "unknown_addon");
  const enabled = raw?.enabled === true;

  const admin = getTypedDirectus();
  const org = (await admin.request(readItem("hoa_organizations", String(orgId), { fields: ["id", "is_demo", "active_addons"] }))) as any;

  // Demo communities are refused by toggleAddon (403), so the line check waits for them.
  if (addon === "phone_voice" && enabled && !org?.is_demo && !phoneAddonsOf(org?.active_addons).phone_line) {
    throw refuse(409, "Turn on the phone line first.", "phone_line_required");
  }
  // Nobody is billed for a service this server can't give them.
  if (enabled && !org?.is_demo) {
    if (!isPhoneConfigured()) throw refuse(503, "Phone service isn't set up on this server yet.", "not_configured");
    if (addon === "phone_voice" && !voiceConfigured()) {
      throw refuse(503, "Custom voices aren't set up on this server yet.", "not_configured");
    }
  }

  let before: Record<string, boolean>;
  let after: Record<string, boolean>;
  if (addon === "phone_line" && !enabled) {
    // The voice item goes first, then the line item.
    const first = phoneAddonsOf(org?.active_addons).phone_voice ? await toggleAddon(String(orgId), "phone_voice", false) : null;
    const last = await toggleAddon(String(orgId), "phone_line", false);
    before = first?.before ?? last.before;
    after = { ...last.after };
    delete after.phone_voice;
  } else {
    const change = await toggleAddon(String(orgId), addon, enabled);
    before = change.before;
    after = change.after;
  }

  await applyPhoneAddonChange(String(orgId), before, after);

  const addons = phoneAddonsOf(after);
  return { addon, enabled, addons, held: addons.phone_line ? null : await releaseOn(admin, String(orgId)) };
});

/** When a switched-off line's number goes back, or null (no number held, or unreadable). */
async function releaseOn(admin: ReturnType<typeof getTypedDirectus>, orgId: string): Promise<string | null> {
  try {
    const rows = (await admin.request(
      (readItems as any)("phone_accounts", { filter: { organization: { _eq: orgId } }, fields: ["suspended_at"], limit: 1 })
    )) as Array<{ suspended_at?: string | null }>;
    const at = rows?.[0]?.suspended_at ? Date.parse(rows[0].suspended_at) : NaN;
    return Number.isNaN(at) ? null : new Date(at + PHONE_HOLD_DAYS * 86_400_000).toISOString();
  } catch {
    return null;
  }
}
