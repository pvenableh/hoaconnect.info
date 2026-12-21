/**
 * The bookkeeper's pack routes' one batched read (docs/spec-payments-desk.md
 * §20.3): payouts, deposits, their transactions and allocations, charges,
 * funds, members, units and bank accounts, with the QuickBooks lead and the
 * module gate row. The routes gate (role → module → lead) and build.
 */
import type { H3Event } from "h3";
import { storedDebitsOf } from "#core/shared/funds/route-read";
import { buildPack, packMonthOf, type Pack, type PackRows } from "#core/shared/money/bookkeeper-pack";
import { orgMembersSpec } from "./money-approvals";
import { readBatchWithOwners, refuseNotOurs } from "./quickbooks";
import type { Owner } from "#core/shared/quickbooks/owners";
import { requirePackReader, type PackReader } from "./bookkeeper-access";
import { readPastReports } from "./past-report";
import { comparedCsv, linesCsv } from "./past-report-files";

export const PACK_TX_FIELDS = [
  "id", "status", "method", "member", "unit", "amount", "convenience_fee", "platform_fee", "stripe_fee",
  "stripe_payment_intent_id", "stripe_charge_id", "stripe_payment_method", "reference", "received_on", "date_created",
  "deposit", "payout", "disputed", "unidentified", "assigned_at", "qbo_id", "available_on", "balance_transaction", "net_amount",
] as const;

export function packSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    members: orgMembersSpec(orgId),
    ...orgGateSpecs(orgId),
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "slug", "fund_routing_from", "timezone"], limit: 1 },
    payouts: {
      collection: "stripe_payouts",
      filter: org,
      fields: ["id", "stripe_payout_id", "amount", "status", "arrival_date", "destination_last4", "bank_account", "items", "items_read_at", "route_key", "route_lines", "date_created"],
      limit: -1,
    },
    deposits: { collection: "payment_deposits", filter: org, fields: ["id", "status", "deposit_date", "reference", "bank_account"], limit: -1 },
    transactions: { collection: "payment_transactions", filter: org, fields: [...PACK_TX_FIELDS], limit: -1 },
    allocations: {
      collection: "payment_allocations",
      filter: org,
      fields: ["id", "kind", "amount", "date", "transaction", "payment_request", "fund", "refund_ref"],
      limit: -1,
    },
    charges: { collection: "payment_requests", filter: org, fields: ["id", "title", "request_type", "unit"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "accounting_class"], limit: -1 },
    units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number"], limit: -1 },
    bankAccounts: { collection: "bank_accounts", filter: org, fields: ["id", "name", "mask"], limit: -1 },
    // Stripe's side of refunded and disputed payments, as the last route run read it (the Stripe account sheet).
    routeRun: { collection: "route_runs", fields: ["id", "plan"], filter: { ...org, status: { _neq: "dry" } }, sort: ["-date_created"], limit: 1 },
    pastYears: { collection: "past_years", filter: org, fields: ["id", "year"], limit: -1 },
  };
}

export const packRowsFrom = (read: Record<string, any[] | undefined>): PackRows => {
  const stored = storedDebitsOf(read.routeRun?.[0]?.plan);
  return {
    transactions: read.transactions ?? [],
    allocations: read.allocations ?? [],
    charges: read.charges ?? [],
    funds: read.funds ?? [],
    payouts: read.payouts ?? [],
    deposits: read.deposits ?? [],
    members: read.members ?? [],
    units: read.units ?? [],
    bankAccounts: read.bankAccounts ?? [],
    routedFrom: (read.org?.[0]?.fund_routing_from as string | null | undefined) ?? null,
    timeZone: (read.org?.[0]?.timezone as string | null | undefined) ?? null,
    stripeDebits: stored.debits,
    stripeRead: stored.read,
  };
};

export interface PackRead {
  orgId: string;
  month: string;
  read: Record<string, any[]>;
  lead: boolean;
  /** Who owns charges (spec-quickbooks-push.md §6). */
  chargeOwner: Owner;
}

/** The query's orgId and month (401 first, then 400) and the batch. */
export async function readPack(event: H3Event): Promise<PackRead> {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const month = packMonthOf(q.month);
  if (!month) throw createError({ statusCode: 400, message: "Pick a month (YYYY-MM)." });
  const { read, lead, owners } = await readBatchWithOwners(readItemsBatch, packSpecs(orgId), orgId);
  rememberOrgGate(event, orgId, read);
  return { orgId, month, read: read as Record<string, any[]>, lead, chargeOwner: owners.charge };
}

/** Role first (the reader), then the caller's module check, then QuickBooks (D-52: 409 while it leads). */
export async function packReaderOf(event: H3Event, r: PackRead): Promise<PackReader> {
  return requirePackReader(event, r.read.members ?? [], r.orgId);
}

export function packOf(r: PackRead): Pack {
  refuseNotOurs(r.chargeOwner, "charge");
  return buildPack(packRowsFrom(r.read), r.month);
}

/**
 * The worksheet's files for the pack (docs/spec-past-books.md §8.3, PB.9):
 * `past-<year>.csv` for every past year, and `past-<year>-compared.csv` where
 * old records were pasted. Two more reads, only when the org has past years.
 * A pack reader the worksheet's own gate refuses (no payments or funds module)
 * gets the pack without them.
 */
export async function pastPackFiles(event: H3Event, r: PackRead): Promise<Array<{ name: string; text: string }>> {
  if (!r.read.pastYears?.length) return [];
  let reports;
  try {
    reports = await readPastReports(event, r.orgId, { doing: "The bookkeeper's pack" });
  } catch (e: any) {
    if (e?.statusCode === 403) return [];
    throw e;
  }
  return reports.flatMap((d) => [
    { name: `past-${d.report.year}.csv`, text: linesCsv(d) },
    ...(d.report.compare ? [{ name: `past-${d.report.year}-compared.csv`, text: comparedCsv(d) }] : []),
  ]);
}
