/**
 * GET /api/org/money/payouts?orgId — the community's Stripe payouts, newest
 * arrival first, each with the bank row it is matched to or the rows it could
 * be (docs/spec-payments-desk.md §7.3). One batch.
 *
 * `held=1` (the Payouts tab) adds what Stripe holds (docs/spec-payout-clarity.md
 * §5.1), from the same batch: no Stripe call.
 *
 * Who (§8): admins, board seats (`money:read`) and a manager with `billing`;
 * then the payments module. `canMatch` says who may confirm one.
 */
import { ORG_GATE_FIELDS, ORG_GATE_KEY, requireModule } from "#core/server/utils/addons";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { PAYOUT_FIELDS, heldOut, heldSpecs, payoutBankSpecs, payoutOut } from "#core/server/utils/payout-view";
import { bankOrgId, bankSpecs, bankViewerFrom, guardBank } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await bankOrgId(event, query.orgId);
  const withHeld = query.held === "1";
  const specs: Record<string, any> = {
    ...bankSpecs(orgId),
    ...payoutBankSpecs(orgId),
    payouts: { collection: "stripe_payouts", fields: [...PAYOUT_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["-arrival_date", "-date_created"], limit: 100 },
  };
  if (withHeld) {
    Object.assign(specs, heldSpecs(orgId));
    // Every payout for the sum, and the community's time zone on the gate's own read.
    specs.payouts = { ...specs.payouts, fields: [...PAYOUT_FIELDS, "date_created"], limit: -1 };
    specs[ORG_GATE_KEY] = { ...specs[ORG_GATE_KEY], fields: [...ORG_GATE_FIELDS, "timezone"] };
  }
  const read = (await guardBank(() => readItemsBatch(specs as any))) as Record<string, any[]>;
  const { access } = await bankViewerFrom(event, orgId, read);
  if (!access.canReadFeed && !access.canMatchDeposits) throw createError({ statusCode: 403, statusMessage: "Payouts are for the board and admins." });
  await requireModule(event, orgId, "payments");
  return {
    canMatch: access.canMatchDeposits,
    payouts: (read.payouts ?? []).slice(0, 100).map((p) => payoutOut(p, read)),
    ...(withHeld ? { held: heldOut(read) } : {}),
  };
});
