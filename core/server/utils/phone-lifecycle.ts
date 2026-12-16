/**
 * What the phone add-ons do to the line when they turn on or off
 * (docs/spec-phone-line.md §11.2, §11.3). PH.4 made this seam with empty
 * bodies; PH.3 fills them. The toggle route and the Stripe webhook both go
 * through `applyPhoneAddonChange`, so the two paths cannot differ.
 *
 * Nothing here throws: a failure is logged and the 15-minute sweep retries.
 */
import { phoneAddonsOf } from "#core/shared/phone/addons";

/** Turn the line off: suspended first, then the sub-account. Filled by PH.3. */
export async function onPhoneLineOff(_orgId: string): Promise<void> {}

/** Turn the line on: reactivate a held number. Filled by PH.3. */
export async function onPhoneLineOn(_orgId: string): Promise<void> {}

/** Turn the custom voice on: render what changed. Filled by PH.3. */
export async function onPhoneVoiceOn(_orgId: string): Promise<void> {}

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
