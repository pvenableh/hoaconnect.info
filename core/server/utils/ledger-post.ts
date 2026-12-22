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
