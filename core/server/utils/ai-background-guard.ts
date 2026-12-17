/**
 * May this community's background work run today, and how much is left?
 * (docs/plan-ai-companion.md §3.9, §8; the rule is core/shared/ai/background.ts.)
 *
 * Who pays: the PLATFORM. Background learning is never charged to the
 * community's wallet: nothing here or in ai-memory-learn.ts imports
 * ai-wallet.ts, so no ai_wallets row and no ai_transactions row is touched. The
 * spend is kept where the operator already reads AI turns, as `ai_activity`
 * rows with surface "background" and no `transaction`, in credits at the
 * platform's own cost (the batch's half price, no margin). The ceiling is those
 * rows' credits since midnight UTC: a request waiting in a batch counts at its
 * estimate (route "queued"), a collected one at its real usage (route "done");
 * a failed one counts nothing (the API does not bill an errored or expired
 * request). `recordAiActivity` is a best-effort, time-boxed, write-once
 * recorder; a ceiling needs a row that is certain to be there and can be
 * updated when the result lands, so these rows are written directly.
 *
 * Fails CLOSED: if the day's spend cannot be read, nothing runs. The ceiling
 * guards the platform's cost, and a read that fails must not mean "no limit".
 */
import { readItems } from "@directus/sdk";
import { getOrgChannelEnrollees } from "./channel-enrollment";
import {
  backgroundDailyCap,
  backgroundDayStart,
  capIsDefault,
  switchOff,
  verdictOf,
  type BackgroundVerdict,
} from "#core/shared/ai/background";

export const BACKGROUND_SURFACE = "background";
/** Rows that count against the day: waiting in a batch, or collected. */
export const COUNTED_ROUTES = ["queued", "done"] as const;

/** Active staff for the default ceiling: the community's admins and seated board members. */
export async function activeStaffCount(orgId: string): Promise<number> {
  return (await getOrgChannelEnrollees(getTypedDirectus(), orgId)).length;
}

/** Credits the platform has spent, or has reserved, on this community's background work since midnight UTC. */
export async function backgroundCreditsToday(orgId: string, now: Date): Promise<number> {
  const rows = (await getTypedDirectus().request(
    readItems("ai_activity" as any, {
      filter: {
        organization: { _eq: orgId },
        surface: { _eq: BACKGROUND_SURFACE },
        route: { _in: [...COUNTED_ROUTES] },
        date_created: { _gte: backgroundDayStart(now) },
      },
      fields: ["credits"],
      limit: -1,
    } as any),
  )) as Array<{ credits?: number | null }>;
  return (rows ?? []).reduce((sum, r) => sum + (Number(r?.credits) || 0), 0);
}

/**
 * The verdict for one community. `org` is its row as `readOrgsWithFeatures`
 * brings it, with BACKGROUND_ORG_FIELDS added to the fields. A switch that is
 * off answers before any read is made.
 */
export async function backgroundVerdictFor(org: Record<string, any>, now: Date = new Date()): Promise<BackgroundVerdict> {
  const off = switchOff(org);
  if (off) return verdictOf({ off, cap: 0, spentToday: 0 });
  const orgId = String(org.id);
  try {
    const staff = capIsDefault(org.ai_background_daily_cap) ? await activeStaffCount(orgId) : 0;
    const cap = backgroundDailyCap(org.ai_background_daily_cap, staff);
    // A ceiling of nothing needs no spend read.
    const spentToday = cap > 0 ? await backgroundCreditsToday(orgId, now) : 0;
    return verdictOf({ off: null, cap, spentToday });
  } catch (e: any) {
    console.warn(`[ai-background] the day's spend could not be read for ${orgId}; nothing runs:`, e?.message ?? e);
    return verdictOf({ off: "ceiling", cap: 0, spentToday: 0 });
  }
}
