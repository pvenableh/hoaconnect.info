/**
 * The phone add-ons' rules that both the Stripe webhook and the toggle route
 * read (docs/spec-phone-line.md §11.3, §11.4). Pure; the registry itself is
 * core/shared/billing/addons.ts.
 */
import { hasAddon } from "../billing/addons";
import { HOLD_DAYS } from "./limits";

export const PHONE_ADDON_KEYS = ["phone_line", "phone_voice"] as const;
export type PhoneAddonKey = (typeof PHONE_ADDON_KEYS)[number];

/** Days a switched-off line keeps its number (`HOLD_DAYS`, limits.ts). */
export const PHONE_HOLD_DAYS = HOLD_DAYS;

/** The two phone keys of an `active_addons` map, as booleans. */
export function phoneAddonsOf(map: unknown): { phone_line: boolean; phone_voice: boolean } {
  return { phone_line: hasAddon(map, "phone_line"), phone_voice: hasAddon(map, "phone_voice") };
}

/**
 * The `active_addons` map the Stripe webhook writes: `reconciled` (built from
 * the subscription's items) with its phone keys decided by §11.4. Other
 * add-ons come through as reconciled.
 *
 * - A free community keeps the phone keys it had; a leftover subscription must not cut the line.
 * - A canceled status (deleted, canceled or unpaid) turns both off.
 * - A voice item without a line item turns both off.
 * - Anything else (`past_due` and trial included) is what the items say.
 */
export function phoneAddonsAfterReconcile(
  org: { is_free_account?: boolean | null; active_addons?: unknown } | null | undefined,
  orgStatus: string | null | undefined,
  reconciled: Record<string, boolean>
): Record<string, boolean> {
  const next: Record<string, boolean> = { ...reconciled };
  delete next.phone_line;
  delete next.phone_voice;

  let { phone_line: line, phone_voice: voice } = phoneAddonsOf(org?.is_free_account === true ? org?.active_addons : reconciled);
  if (org?.is_free_account !== true && (orgStatus === "canceled" || (voice && !line))) {
    line = false;
    voice = false;
  }
  if (line) next.phone_line = true;
  if (voice) next.phone_voice = true;
  return next;
}
