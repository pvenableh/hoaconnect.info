/**
 * The one batched read behind `GET` and `POST /api/org/money/autopay`: the
 * caller's own methods, charges, clearing payments and schedules, and the org's
 * fee and Connect fields, with the QuickBooks lead link inside it.
 */
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { featureIsOn } from "#core/shared/features/feature-state";
import { lateFeeFundFor, linePaused } from "#core/shared/billing/schedule-fund";
import { readBatchWithOwners } from "#core/server/utils/quickbooks";
import { PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { planRowOf } from "#core/shared/billing/payment-plan-run";

export interface AutopayReadOrg {
  id?: string;
  name?: string | null;
  is_demo?: boolean | null;
  state?: string | null;
  allocation_order?: string | null;
  stripe_connect_account_id?: string | null;
  connect_charges_enabled?: boolean | null;
  /** The finance level and toggles: a dues line funds-off has paused is not estimated. */
  modules?: unknown;
  convenience_fee_payer?: string | null;
  convenience_fee_bank_cents?: number | null;
  convenience_fee_card_bps?: number | null;
}

export interface AutopayReadMethod {
  id: string;
  type?: "card" | "us_bank_account" | null;
  last4?: string | null;
  brand?: string | null;
  is_autopay?: boolean | null;
  autopay_scope?: "dues" | "all" | null;
  autopay_ceiling?: number | string | null;
  autopay_authorized_at?: string | null;
  autopay_authorization_text?: string | null;
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
  date_created?: string | null;
  date_updated?: string | null;
}

const YEAR_MS = 365 * 86_400_000;

/** `who` also reads the member's name, for the authorization record. */
export async function readAutopay(orgId: string, memberId: string, opts: { who?: boolean } = {}) {
  const { read, lead, owners } = await readBatchWithOwners(
    readItemsBatch,
    {
      org: {
        collection: "hoa_organizations",
        filter: { id: { _eq: orgId } },
        fields: ["id", "name", "is_demo", "state", "allocation_order", "stripe_connect_account_id", "connect_charges_enabled", "convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps", "modules", "feature_locks", ...(paymentOptionsOn() ? ["payment_options"] : [])],
        limit: 1,
      },
      methods: {
        collection: "payment_methods",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "active" } },
        fields: ["id", "type", "last4", "brand", "is_autopay", "autopay_scope", "autopay_ceiling", "autopay_authorized_at", "autopay_authorization_text", "stripe_customer_id", "stripe_payment_method_id", "date_created", "date_updated"],
        limit: 50,
      },
      charges: {
        collection: "payment_requests",
        filter: { _and: [{ organization: { _eq: orgId } }, { member: { _eq: memberId } }, { status: { _neq: "draft" } }] },
        fields: ["id", "title", "member", "status", "request_type", "source", "source_id", "amount", "amount_remaining", "due_date", "date_created", "fund", "metadata"],
        sort: ["-date_created"],
        limit: 500,
      },
      pending: {
        collection: "payment_transactions",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "pending" } },
        fields: [...PENDING_TX_FIELDS],
        limit: 200,
      },
      schedules: {
        collection: "payment_schedules",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "active" } },
        fields: ["id", "title", "member", "amount", "frequency", "cadence", "start_date", "end_date", "last_generated_period", "status", "fund", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
        limit: 50,
      },
      ...(opts.who
        ? { who: { collection: "hoa_members", filter: { id: { _eq: memberId }, organization: { _eq: orgId } }, fields: ["first_name", "last_name", "email"], limit: 1 } }
        : {}),
      // Payment plans (7.1b): one on autopay carries its installments; one asked holds what it covers.
      plans: {
        collection: "payment_plans",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _in: ["asked", "active", "paid_off"] } },
        fields: ["id", "status", "autopay", "covered"],
        limit: -1,
      },
      operating: { collection: "finance_funds", filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } }, fields: ["id", "kind", "status", "date_created"], limit: -1 },
    },
    orgId,
  );
  const org = ((read.org ?? [])[0] ?? {}) as AutopayReadOrg;
  const charges = ((read.charges ?? []) as any[]).map((c) => ({ ...c, id: String(c.id), member: memberId }));
  const schedules = ((read.schedules ?? []) as any[]).map((s) => ({ ...s, member: memberId, amount: Number(s.amount) }));
  const operating = (read.operating ?? []) as Array<{ id: string; kind?: string | null; status?: string | null; date_created?: string | null }>;
  const who = (read.who ?? [])[0] as { first_name?: string | null; last_name?: string | null; email?: string | null } | undefined;
  return {
    lead,
    /** Who owns charges (spec-quickbooks-push.md §6): autopay runs only where it is the app. Flag off: the lead. */
    chargeOwner: owners.charge,
    memberName: [who?.first_name, who?.last_name].filter(Boolean).join(" ").trim() || who?.email || null,
    org,
    methods: (read.methods ?? []) as AutopayReadMethod[],
    charges,
    pending: (read.pending ?? []) as any[],
    plans: ((read.plans ?? []) as any[]).map(planRowOf),
    schedules,
    // What will bill next, for the estimate: a line funds-off has paused is left out.
    billingSchedules: schedules.filter((s) => !linePaused(operating, s.fund, featureIsOn({ modules: org.modules, feature_locks: (org as { feature_locks?: unknown }).feature_locks }, "funds"))),
    operatingFundId: lateFeeFundFor(operating),
  };
}

export type AutopayRead = Awaited<ReturnType<typeof readAutopay>>;

/**
 * May this member turn autopay on (spec-payments-owner §4.1, D-8)? A charge in
 * the last 12 months or a schedule naming them, in a community that takes
 * online payments, never the demo or while QuickBooks leads.
 */
export function autopayEligible(r: AutopayRead, now: Date = new Date()): boolean {
  if (r.lead || r.chargeOwner !== "app" || r.org.is_demo || !r.org.stripe_connect_account_id || !r.org.connect_charges_enabled) return false;
  if (r.schedules.length) return true;
  const since = new Date(now.getTime() - YEAR_MS).toISOString().slice(0, 10);
  return r.charges.some((c) => c.status !== "canceled" && String(c.due_date ?? c.date_created ?? "").slice(0, 10) >= since);
}
