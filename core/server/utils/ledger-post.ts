/**
 * The one call a money write site makes after its own write (docs/spec-fund-ledger.md §8):
 * post whatever the money rows now say to the fund ledger, in the same request.
 * A no-op unless FUND_LEDGER=1 and the community keeps a ledger.
 */
import { postLedger, type PostResult } from "./ledger-writer";

export async function postLedgerFor(orgId: string | null | undefined): Promise<PostResult | null> {
  if (process.env.FUND_LEDGER !== "1" || !orgId) return null;
  return postLedger(getTypedDirectus(), orgId);
}

/**
 * `postLedgerFor` for sites whose own money write must stand whatever the ledger does (a Stripe webhook, a cron,
 * a settings save): a failure is logged and the next post from any site, or `pnpm ledger:rebuild`, picks the row
 * up, since every post derives from the money rows (spec-fund-ledger §8). Never throws.
 */
export async function postLedgerSafely(orgId: string | null | undefined): Promise<PostResult | null> {
  try {
    return await postLedgerFor(orgId);
  } catch (e) {
    console.error(`[ledger] post failed for ${orgId}; the next post or a rebuild will catch up:`, e);
    return null;
  }
}
