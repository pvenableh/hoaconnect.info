/**
 * The reads and guards behind "Go live with payments" (package 5.4,
 * docs/spec-payments-onboarding.md §5.4): every step's facts and the caller's
 * standing in one batched read. The steps are pure
 * (`core/shared/home/payments-launch.ts`). Nothing here sends or invites
 * anyone.
 *
 * Guards: seeing it is admin or money:read (every board seat, so the Secretary
 * too); marking a step is admin or the Treasurer, undoing is admin or the
 * person who marked it. Then payments; the demo marks nothing.
 */
import type { H3Event } from "h3";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { capabilitiesFor } from "#core/shared/permissions";
import { paymentsLaunch, type PaymentsLaunch } from "#core/shared/home/payments-launch";
import { liveFieldsOf } from "./directus-graphql";
import { orgHatsFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";
import { outboundAllowList } from "./sendgrid";

const ORG_FIELDS = [
  "id", "name", "declared_units", "modules", "timezone", "is_demo", "connect_onboarding_status", "connect_payouts_enabled", "stripe_connect_account_id",
  "payments_test_mode", "books_start_date", "payments_launch", "late_fee_history", "collection_rules_preset", "state", "regime",
];

function launchSpecs(orgId: string) {
  const org = { organization: { _eq: orgId } };
  return {
    members: orgMembersSpec(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...ORG_FIELDS, ...liveFieldsOf("hoa_organizations", ["governing_law"])], limit: 1 },
    units: { collection: "hoa_units", filter: { ...org, status: { _eq: "active" } }, fields: ["id", "unit_number"], limit: -1 },
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id", "member_type", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "status"],
      limit: -1,
    },
    funds: { collection: "finance_funds", filter: org, fields: ["name", "kind", "status"], limit: -1 },
    schedules: {
      collection: "payment_schedules",
      filter: { ...org, status: { _eq: "active" } },
      fields: ["id", "member", "status", "start_date", "end_date", "cadence", "frequency", ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
      limit: -1,
    },
    balances: {
      collection: "opening_adjustments",
      filter: { ...org, kind: { _eq: "owner" }, status: { _in: ["proposed", "posted"] } },
      fields: ["status", "unit", "amount", "fees_amount", "posted_at"],
      limit: -1,
    },
    kits: { collection: "launch_kits", filter: { ...org, status: { _eq: "current" } }, fields: ["previewed_at", "no_code"], sort: ["-date_created"], limit: 1 },
    payments: {
      collection: "payment_transactions",
      filter: { _and: [org, { status: { _eq: "succeeded" } }, { _or: [{ method: { _null: true } }, { method: { _neq: "credit_memo" } }] }] },
      fields: ["received_on", "date_created"],
      limit: -1,
    },
  };
}

export interface PaymentsLaunchContext {
  orgId: string;
  today: string;
  timeZone: string;
  org: Record<string, any>;
  members: any[];
  read: Record<string, any[]>;
}

export async function readPaymentsLaunch(orgId: string, now: Date = new Date()): Promise<PaymentsLaunchContext> {
  const read = (await readItemsBatch(launchSpecs(orgId))) as Record<string, any[]>;
  const org = read.org?.[0] as Record<string, any> | undefined;
  if (!org?.id) throw createError({ statusCode: 404, message: "Community not found." });
  const timeZone = orgTimeZone(org);
  return { orgId, today: localIsoDate(timeZone, now), timeZone, org, members: read.members ?? [], read };
}

/** Who is asking, and what they may do with the marks. */
export async function launchViewer(event: H3Event, ctx: PaymentsLaunchContext) {
  const hats = await orgHatsFrom(event, ctx.members, seatsOfMembers(ctx.members, ctx.orgId));
  const caps = capabilitiesFor(hats.offices);
  return {
    userId: hats.userId,
    isAdmin: hats.isAdmin,
    canRead: hats.isAdmin || caps.includes("money:read"),
    canBill: hats.isAdmin || caps.includes("money:bill"),
  };
}
export type LaunchViewerRights = Awaited<ReturnType<typeof launchViewer>>;

const memberOfUser = (ctx: PaymentsLaunchContext, userId: string) => ctx.members.find((m) => String(m.user?.id ?? m.user ?? "") === userId);
export function launchPersonName(ctx: PaymentsLaunchContext, userId: string): string | null {
  const m = memberOfUser(ctx, userId);
  return m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || null : null;
}
export const launchPersonEmail = (ctx: PaymentsLaunchContext, userId: string): string | null => memberOfUser(ctx, userId)?.email ?? null;

/** The answer both routes give: the steps, and where email goes while private. */
export function paymentsLaunchAnswer(ctx: PaymentsLaunchContext, viewer: LaunchViewerRights): PaymentsLaunch & { private: boolean; privateTo: string[] | null } {
  const allow = outboundAllowList();
  const privateTo = allow ? [...allow] : null;
  const rows = ctx.read;
  return {
    ...paymentsLaunch(
      ctx.org,
      {
        units: (rows.units ?? []) as any[],
        links: (rows.links ?? []) as any[],
        funds: (rows.funds ?? []) as any[],
        schedules: (rows.schedules ?? []) as any[],
        balances: (rows.balances ?? []) as any[],
        kit: (rows.kits?.[0] ?? null) as any,
        payments: (rows.payments ?? []) as any[],
      },
      {
        today: ctx.today,
        timeZone: ctx.timeZone,
        privateTo,
        viewer: { userId: viewer.userId, isAdmin: viewer.isAdmin, canMark: viewer.canBill && !ctx.org.is_demo },
        nameOf: (id) => launchPersonName(ctx, id),
      },
    ),
    private: !!privateTo,
    privateTo,
  };
}
