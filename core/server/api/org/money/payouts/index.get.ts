/**
 * GET /api/org/money/payouts?orgId — the community's Stripe payouts, newest
 * arrival first, each with the bank row it is matched to or the rows it could
 * be (docs/spec-payments-desk.md §7.3). One batch.
 *
 * Who (§8): admins, board seats (`money:read`) and a manager with `billing`;
 * then the payments module. `canMatch` says who may confirm one.
 */
import { requireModule } from "#core/server/utils/addons";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { PAYOUT_FIELDS, payoutBankSpecs, payoutOut } from "#core/server/utils/payout-view";
import { bankOrgId, bankSpecs, bankViewerFrom, guardBank } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const read = (await guardBank(() =>
    readItemsBatch({
      ...bankSpecs(orgId),
      ...payoutBankSpecs(orgId),
      payouts: { collection: "stripe_payouts", fields: [...PAYOUT_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["-arrival_date", "-date_created"], limit: 100 },
    } as any),
  )) as Record<string, any[]>;
  const { access } = await bankViewerFrom(event, orgId, read);
  if (!access.canReadFeed && !access.canMatchDeposits) throw createError({ statusCode: 403, statusMessage: "Payouts are for the board and admins." });
  await requireModule(event, orgId, "payments");
  return { canMatch: access.canMatchDeposits, payouts: (read.payouts ?? []).map((p) => payoutOut(p, read)) };
});
