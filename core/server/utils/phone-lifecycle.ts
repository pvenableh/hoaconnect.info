/**
 * What the phone add-ons do to the line when they turn on or off
 * (docs/spec-phone-line.md §11.2, §11.3). PH.4 made this seam with empty
 * bodies; PH.3 fills them. The toggle route and the Stripe webhook both go
 * through `applyPhoneAddonChange`, so the two paths cannot differ.
 *
 * Nothing here throws on a Twilio failure: it is logged and the 15-minute
 * sweep retries. A Directus failure throws, and `applyPhoneAddonChange` catches
 * and logs it, so the toggle and the Stripe webhook never fail on this.
 */
import { updateItem } from "@directus/sdk";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { phoneAddonsOf } from "#core/shared/phone/addons";
import { reactivateSubAccount, suspendSubAccount, logTwilioFailure } from "#core/server/utils/twilio-master";
import { renderLineVoice } from "#core/server/utils/phone-voice";

interface Held {
  line: { id: string; state: string; phone_number: string | null; twilio_number_sid: string | null } | null;
  account: { id: string; twilio_subaccount_sid: string | null; twilio_subaccount_status: string | null; suspended_at: string | null } | null;
}

/** The community's line and phone account in one batch. Throws if Directus fails. */
async function readHeld(orgId: string): Promise<Held> {
  const b = await readItemsBatch({
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "phone_number", "twilio_number_sid"], limit: 1 },
    account: {
      collection: "phone_accounts",
      filter: { organization: { _eq: orgId } },
      fields: ["id", "twilio_subaccount_sid", "twilio_subaccount_status", "suspended_at"],
      limit: 1,
    },
  });
  return { line: (b.line?.[0] as Held["line"]) ?? null, account: (b.account?.[0] as Held["account"]) ?? null };
}

const write = (collection: string, id: string, data: Record<string, unknown>) => getTypedDirectus().request((updateItem as any)(collection, id, data));

/**
 * Turn the line off: the line is marked `suspended` and the hold starts
 * (`phone_accounts.suspended_at`) BEFORE Twilio is asked, so our webhook stops
 * taking calls at once; then the sub-account is suspended. A Twilio failure is
 * logged, not thrown: the account's status stays behind and the 15-minute
 * sweep tries again. Nothing to do for a line with no number (released, still
 * being bought, or never made). Calls already in progress are not cut.
 */
export async function onPhoneLineOff(orgId: string): Promise<void> {
  const { line, account } = await readHeld(orgId);
  if (!line || !line.phone_number || (line.state !== "active" && line.state !== "suspended")) return;
  const now = new Date().toISOString();
  if (line.state === "active") await write("phone_lines", line.id, { state: "suspended", state_changed_at: now });
  if (account) {
    // A new hold starts now. A repeat on a line already held keeps its first start, so it cannot push the release back.
    if (line.state === "active" || !account.suspended_at) await write("phone_accounts", account.id, { suspended_at: now });
    if (account.twilio_subaccount_sid && account.twilio_subaccount_status !== "suspended") {
      try {
        await suspendSubAccount(orgId);
      } catch (e) {
        logTwilioFailure("suspend sub-account", e);
      }
    }
  }
}

/**
 * Turn the line on: a held number comes back. The sub-account is reactivated
 * first; only when that works is the line `active` and the hold cleared. If
 * Twilio fails the line stays `suspended` and the sweep tries again. A line
 * that was released or is still being bought is left as it is (the admin
 * picks a new number; settings and menu are still there).
 */
export async function onPhoneLineOn(orgId: string): Promise<void> {
  const { line, account } = await readHeld(orgId);
  if (!line || !line.phone_number || (line.state !== "suspended" && line.state !== "active")) return;
  if (account?.twilio_subaccount_sid && account.twilio_subaccount_status !== "active") {
    try {
      await reactivateSubAccount(orgId);
    } catch (e) {
      logTwilioFailure("reactivate sub-account", e);
      return;
    }
  }
  if (line.state === "suspended") await write("phone_lines", line.id, { state: "active", state_changed_at: new Date().toISOString() });
  if (account?.suspended_at) await write("phone_accounts", account.id, { suspended_at: null });
}

/** Turn the custom voice on: render the prompts that changed (spec §13.2). */
export async function onPhoneVoiceOn(orgId: string): Promise<void> {
  await renderLineVoice(orgId);
}

/** Compare two `active_addons` maps and call what changed. Never throws. */
export async function applyPhoneAddonChange(orgId: string, before: unknown, after: unknown): Promise<void> {
  const was = phoneAddonsOf(before);
  const now = phoneAddonsOf(after);
  const run = async (name: string, fn: (orgId: string) => Promise<void>) => {
    try {
      await fn(orgId);
    } catch (e: any) {
      console.error(`[phone-lifecycle] ${name} failed for ${orgId}:`, e?.message ?? e);
    }
  };
  if (was.phone_line && !now.phone_line) await run("onPhoneLineOff", onPhoneLineOff);
  else if (!was.phone_line && now.phone_line) await run("onPhoneLineOn", onPhoneLineOn);
  if (!was.phone_voice && now.phone_voice) await run("onPhoneVoiceOn", onPhoneVoiceOn);
}
