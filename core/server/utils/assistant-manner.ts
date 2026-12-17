/**
 * The person's own manner settings for a chat turn, read on the server from
 * their `app_prefs` (never taken from the request: a body could say anything).
 * Returns the prompt block, or null when both dials are at their defaults or
 * the read fails, so a failure leaves the turn exactly as it is today.
 *
 * The caller starts it early and awaits it late, so the one read overlaps the
 * turn's other reads instead of queueing behind them.
 */
import * as sdk from "@directus/sdk";
import { mannerBlock } from "#core/shared/ai/manner";
import { sanitizeAppPrefs } from "#core/shared/nav/app-prefs";

export async function readMannerBlock(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  try {
    const row = (await getTypedDirectus().request((sdk as any).readUser(userId, { fields: ["app_prefs"] }))) as { app_prefs?: unknown } | null;
    return mannerBlock(sanitizeAppPrefs(row?.app_prefs).assistant);
  } catch {
    return null;
  }
}
