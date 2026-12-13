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
import { booksReadSpecs, booksRowsFrom, checkBooks } from "#core/shared/money/books-check";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { schemaMissing } from "#core/server/utils/quickbooks";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);

  const specs = { members: orgMembersSpec(orgId), ...booksReadSpecs(orgId) };
  const read = await readItemsBatch<string>(specs).catch((e) => {
    // Before the pay-link schema apply the collection is missing: rule 21 is not checked.
    if (!schemaMissing(e)) throw e;
    const { payLinks: _payLinks, ...rest } = specs;
    return readItemsBatch<string>(rest);
  });
  const members = read.members ?? [];
  await requireMoneyReadFrom(event, members, seatsOfMembers(members, orgId));
  await requireModule(event, orgId, "payments");

  const rows = booksRowsFrom(read);
  const org = (read.org?.[0] ?? null) as { payments_test_mode?: boolean | null } | null;
  const result = checkBooks(rows, { mode: modeOfOrg(org, isStripeLiveMode()) });
  return { checkedAt: new Date().toISOString(), ...result };
});
