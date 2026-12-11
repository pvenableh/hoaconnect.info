/**
 * GET /api/org/money/books-check?orgId= — the books check for one community
 * (docs/spec-payments-exact.md §9): each rule green, or the rows that break
 * it. The board's panel in Money › Reports. Admins and every board seat
 * (money:read), then the payments module. Read-only.
 *
 * One Directus request (readItemsBatch): the memberships (who may read) and
 * the rows `checkBooks` needs (booksReadSpecs, the same reads `pnpm
 * check:books` makes).
 */
import { booksReadSpecs, checkBooks, type BooksRows } from "#core/shared/money/books-check";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);

  const feeFields = paymentModeFieldsOn();
  const read = await readItemsBatch<string>({
    members: orgMembersSpec(orgId),
    ...booksReadSpecs(orgId, { feeFields }),
  });
  await requireMoneyReadFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");

  const rows: BooksRows = {
    charges: read.charges as any[],
    transactions: read.transactions as any[],
    allocations: read.allocations as any[],
    funds: read.funds as any[],
    expenses: read.expenses as any[],
    transfers: read.transfers as any[],
    members: read.people as any[],
  };
  const org = (read.org?.[0] ?? null) as { payments_test_mode?: boolean | null } | null;
  const result = checkBooks(rows, { mode: modeOfOrg(feeFields ? org : null, isStripeLiveMode()) });
  return { checkedAt: new Date().toISOString(), ...result };
});
