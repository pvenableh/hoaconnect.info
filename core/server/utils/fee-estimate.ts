/**
 * The fee estimate's rows and answer (docs/spec-payout-clarity.md §7.1),
 * shared by `GET /api/org/money/fee-estimate` and a budget being started
 * (§7.2). The caller puts the specs in its own batch.
 */
import { COVERED_FEE_TX_FIELDS } from "#core/shared/reporting/covered-fees";
import {
  coveredOver,
  duesInstallments,
  feeEstimate,
  payMixOf,
  type FeeEstimate,
} from "#core/shared/billing/fee-estimate";
import { feeSettingsOf, type FeeSettings } from "#core/shared/billing/fee-settings";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { liveFieldsOf } from "./directus-graphql";
import { FEE_FIELDS } from "./pay-quote";

export function feeEstimateSpecs(orgId: string, today: string) {
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const org = { organization: { _eq: orgId } };
  return {
    estimateOrg: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["state", ...FEE_FIELDS], limit: 1 },
    estimateSchedules: {
      collection: "payment_schedules",
      filter: { ...org, status: { _eq: "active" } },
      fields: ["id", "status", "amount", "frequency", "cadence", "start_date", "end_date", "audience", "member", "amount_source", "split_method", "co_owner_split", "schedule_group", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
      limit: -1,
    },
    estimateUnits: { collection: "hoa_units", filter: { ...org, status: { _nin: ["inactive", "archived"] } }, fields: ["id", "dues_rate", "voting_weight"], limit: -1 },
    // Twelve months of payments, online and not.
    estimatePayments: {
      collection: "payment_transactions",
      filter: { ...org, status: { _in: ["succeeded", "refunded", "failed"] }, date_created: { _gte: yearAgo } },
      fields: [...COVERED_FEE_TX_FIELDS, "stripe_payment_method", "metadata"],
      limit: -1,
    },
    // Whether online payments go back a year or more (one row is enough).
    estimateFirst: {
      collection: "payment_transactions",
      filter: {
        ...org,
        _or: [{ method: { _null: true } }, { method: { _eq: "online" } }],
        status: { _in: ["succeeded", "refunded"] },
        stripe_payment_intent_id: { _starts_with: "pi_" },
        stripe_charge_id: { _nnull: true },
        date_created: { _lt: yearAgo },
      },
      fields: ["id"],
      limit: 1,
    },
  };
}

export function feeEstimateFrom(read: Record<string, any[]>, today: string): { estimate: FeeEstimate; fee: FeeSettings } {
  const org = (read.estimateOrg?.[0] ?? {}) as Record<string, unknown>;
  const fee = feeSettingsOf(org);
  const payments = read.estimatePayments ?? [];
  const { mix, assumed } = payMixOf(payments, fee);
  const installments = duesInstallments(
    (read.estimateSchedules ?? []) as any[],
    (read.estimateUnits ?? []).map((u: any) => ({
      id: String(u.id),
      duesRateCents: u.dues_rate == null || u.dues_rate === "" ? null : Math.round(Number(u.dues_rate) * 100),
      weight: u.voting_weight == null ? null : Number(u.voting_weight),
    })),
    today
  );
  const covered = read.estimateFirst?.length ? coveredOver(payments) : 0;
  const estimate = feeEstimate({
    fee,
    communityState: (org.state as string | null | undefined) ?? null,
    installments,
    mix,
    assumedMix: assumed,
    // Nothing covered in a year is not a year of history to go by.
    ...(covered > 0 ? { trailing: { coveredCents: covered, months: 12 } } : {}),
  });
  return { estimate, fee };
}
