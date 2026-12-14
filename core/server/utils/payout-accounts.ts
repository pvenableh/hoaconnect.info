/**
 * Payout accounts, server side (docs/spec-fund-routing.md §4.1, §5, package
 * 6.2a): who may read and change them, the one read of what routed payouts
 * owe each account (fed to `planRoutes`, never re-derived), and keeping
 * `payout_accounts` rows in step with the Connect account's external accounts.
 *
 * `payout_accounts` and `route_runs` have no Directus policy: every read and
 * write is a route or the webhook on the app token, always filtered by org.
 *
 * Bank details never pass through here. The browser turns the routing and
 * account numbers into a `btok_…` with Stripe.js; we send Stripe only that
 * token and keep only what Stripe answers (last 4, bank name, status).
 */
import type { H3Event } from "h3";
import { createItem, readItems, updateItem } from "@directus/sdk";
import { requireMoneyBill } from "./money-access";
import { routeDay, type PlanRoutesInput, type RouteAlloc, type RoutePayment, type RouteSent } from "#core/shared/funds/routing";
import { payoutAccountFieldsOf, payoutAccountLabel, toCents, type StripeBankAccountLike } from "#core/shared/funds/payout-accounts";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";

export const PAYOUT_ACCOUNT_FIELDS = [
  "id", "organization", "stripe_external_account_id", "last4", "bank_name", "is_default", "status",
  "failure_message", "bank_account", "livemode", "created_by", "date_created", "removed_at",
] as const;

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));

export interface PayoutAccountsCaller {
  userId: string;
  isAdmin: boolean;
}

/**
 * The guards, in the spec's order (§1 rule 8): role → payments or funds
 * module → (writes) QuickBooks not leading → (writes) not the demo.
 * Read: an admin or the Treasurer (money:bill). Change: an admin only (§5).
 * Owners never.
 */
export async function guardPayoutAccounts(event: H3Event, orgId: string, opts: { write: boolean }): Promise<PayoutAccountsCaller> {
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const caller = await requireMoneyBill(event, orgId);
  if (opts.write && !caller.isAdmin) {
    throw createError({ statusCode: 403, message: "Only an admin can change where each fund's money goes." });
  }
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  if (opts.write) {
    await requireNoAccountingLead(orgId);
    if (await isDemoOrg(orgId)) throw createError({ statusCode: 403, message: "Bank accounts can't be changed in the demo." });
  }
  return caller;
}

/** The org fields every payout-account route reads. */
export const ORG_ROUTING_FIELDS = [
  "id", "name", "timezone", "stripe_connect_account_id", "payments_test_mode", "fund_routing", "fund_routing_from",
] as const;

/** Online payments counted since routing began (§4.2). Refunded ones stay: their refund rows count. */
const countedPaymentFilter = (orgId: string, from: string) => ({
  organization: { _eq: orgId },
  method: { _eq: "online" },
  status: { _in: ["succeeded", "refunded"] },
  date_created: { _gte: from },
});

/**
 * The batch specs for what routed payouts owe (§4.2), or none before routing
 * was ever on (`fund_routing_from` unset: Stripe's automatic payouts paid
 * everything, nothing is owed by routing).
 */
export function routeOwedSpecs(orgId: string, fundRoutingFrom: string | null | undefined): Record<string, any> {
  if (!fundRoutingFrom) return {};
  const from = String(fundRoutingFrom);
  return {
    routePayments: {
      collection: "payment_transactions",
      fields: ["id", "convenience_fee", "stripe_fee", "platform_fee", "available_on", "disputed", "date_updated"],
      filter: countedPaymentFilter(orgId, from),
      limit: -1,
    },
    routeAllocations: {
      collection: "payment_allocations",
      fields: ["id", "transaction", "fund", "kind", "amount", "date"],
      filter: { organization: { _eq: orgId }, transaction: countedPaymentFilter(orgId, from) },
      limit: -1,
    },
    routeSent: {
      collection: "stripe_payouts",
      fields: ["id", "payout_account", "route_lines", "status", "date_created"],
      filter: { organization: { _eq: orgId }, route_key: { _nnull: true }, date_created: { _gte: from } },
      limit: -1,
    },
  };
}

/**
 * `planRoutes`' input from the rows `routeOwedSpecs` read, for "what is owed"
 * (`availableCents: Infinity`). Null before routing was ever on.
 *
 * A lost dispute (`disputed: lost`) is a return (§4.2): one negative row per
 * fund the payment had, dated when the dispute was lost. Dispute fees and
 * other balance debits are the daily job's to add (6.2b); they settle in
 * Operating and never change what a non-default account is owed.
 */
export function routeOwedInput(input: {
  org: { timezone?: string | null; fund_routing_from?: string | null };
  funds: readonly any[];
  accounts: readonly any[];
  read: Record<string, any[] | undefined>;
  now?: Date;
}): PlanRoutesInput | null {
  if (!input.org.fund_routing_from) return null;
  const operatingFundId = operatingFundOf(input.funds as FundRow[]);
  if (!operatingFundId) return null;
  const payments: RoutePayment[] = (input.read.routePayments ?? []).map((p) => ({
    id: String(p.id),
    availableOn: p.available_on ? String(p.available_on).slice(0, 10) : null,
    convenienceFeeCents: toCents(p.convenience_fee),
    stripeFeeCents: toCents(p.stripe_fee),
    platformFeeCents: toCents(p.platform_fee),
  }));
  const lost = new Map((input.read.routePayments ?? []).filter((p) => p.disputed === "lost").map((p) => [String(p.id), String(p.date_updated ?? "").slice(0, 10) || null]));
  const allocations: RouteAlloc[] = [];
  for (const a of input.read.routeAllocations ?? []) {
    const paymentId = idOf(a.transaction) ?? "";
    const row: RouteAlloc = { paymentId, fundId: idOf(a.fund), kind: String(a.kind), cents: toCents(a.amount), date: a.date ? String(a.date).slice(0, 10) : null };
    allocations.push(row);
    if (lost.has(paymentId) && (row.kind === "payment" || row.kind === "credit")) {
      allocations.push({ ...row, kind: "return", cents: -row.cents, date: lost.get(paymentId) ?? null });
    }
  }
  const sent: RouteSent[] = (input.read.routeSent ?? [])
    .filter((s) => idOf(s.payout_account))
    .map((s) => ({
      accountId: idOf(s.payout_account)!,
      status: s.status ?? null,
      lines: (Array.isArray(s.route_lines) ? s.route_lines : []).map((l: any) => ({ fundId: String(l.fund ?? l.fundId ?? ""), cents: Math.trunc(Number(l.cents) || 0) })),
    }));
  return {
    operatingFundId,
    funds: input.funds.map((f) => ({ id: String(f.id), kind: f.kind, status: f.status, payoutAccountId: idOf(f.payout_account) })),
    accounts: input.accounts.map((a) => ({ id: String(a.id), isDefault: a.is_default === true, status: a.status ?? "pending" })),
    payments,
    allocations,
    sent,
    availableCents: Number.POSITIVE_INFINITY,
    today: routeDay(input.org, input.now ?? new Date()),
  };
}

type DirectusLike = { request: (cmd: any) => Promise<any> };

/**
 * Keep one `payout_accounts` row in step with a Stripe bank account: create
 * it the first time (an account added in Stripe or at onboarding is adopted),
 * else update status, last 4, bank name and the default flag. When it is the
 * default, every other row of the community stops being. A removed row stays
 * removed. Returns the row's id, or null for a non-USD or non-bank account.
 */
export async function upsertPayoutAccount(
  directus: DirectusLike,
  orgId: string,
  ba: StripeBankAccountLike,
  opts: { livemode: boolean; createdBy?: string | null; bankAccountId?: string | null } = { livemode: false }
): Promise<{ id: string; created: boolean } | null> {
  const fields = payoutAccountFieldsOf(ba);
  const existing = ((await directus.request(
    readItems("payout_accounts" as never, {
      filter: { organization: { _eq: orgId } } as never,
      fields: ["id", "stripe_external_account_id", "status", "is_default", "last4", "bank_name", "failure_message"] as never,
      limit: -1,
    })
  )) ?? []) as any[];
  const mine = existing.find((r) => r.stripe_external_account_id === ba.id);
  let id: string;
  let created = false;
  if (!mine) {
    const row = (await directus.request(
      createItem("payout_accounts" as never, {
        organization: orgId,
        ...fields,
        livemode: opts.livemode,
        created_by: opts.createdBy ?? null,
        bank_account: opts.bankAccountId ?? null,
      } as never, { fields: ["id"] } as never)
    )) as any;
    id = String(row?.id);
    created = true;
  } else {
    id = String(mine.id);
    if (mine.status !== "removed") {
      const patch: Record<string, unknown> = {};
      for (const k of ["last4", "bank_name", "is_default", "status", "failure_message"] as const) {
        if ((mine[k] ?? null) !== (fields[k] ?? null)) patch[k] = fields[k];
      }
      if (Object.keys(patch).length) await directus.request(updateItem("payout_accounts" as never, id as never, patch as never));
    }
  }
  if (fields.is_default) {
    for (const other of existing) {
      if (other.stripe_external_account_id !== ba.id && other.is_default) {
        await directus.request(updateItem("payout_accounts" as never, other.id as never, { is_default: false } as never));
      }
    }
  }
  return { id, created };
}

/** Mark a row removed (Stripe deleted the account, or the board removed it). */
export async function markPayoutAccountRemoved(directus: DirectusLike, id: string, now = new Date()): Promise<void> {
  await directus.request(
    updateItem("payout_accounts" as never, id as never, { status: "removed", is_default: false, removed_at: now.toISOString() } as never)
  );
}

export interface PayoutContext {
  org: Record<string, any>;
  funds: any[];
  accounts: any[];
  /** What routed payouts owe each account (`planRoutes`), or null before routing was ever on. */
  input: PlanRoutesInput | null;
}

/**
 * The org row, its funds (with `payout_account`), its payout accounts and
 * what routed payouts owe: the org first (its `fund_routing_from` decides the
 * rest), then one batch.
 */
export async function readPayoutContext(orgId: string): Promise<PayoutContext> {
  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: [...ORG_ROUTING_FIELDS] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  const read = (await readItemsBatch({
    funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "payout_account"], filter: { organization: { _eq: orgId } }, limit: -1 },
    accounts: { collection: "payout_accounts", fields: [...PAYOUT_ACCOUNT_FIELDS], filter: { organization: { _eq: orgId } }, limit: -1 },
    ...routeOwedSpecs(orgId, org.fund_routing_from ?? null),
  } as any)) as Record<string, any[]>;
  const funds = read.funds ?? [];
  const accounts = read.accounts ?? [];
  return { org, funds, accounts, input: routeOwedInput({ org, funds, accounts, read }) };
}

/** `payoutAccountLabel` with the linked feed account's name, when the row carries it. */
export const payoutRowLabel = (a: any): string => payoutAccountLabel(a, null);
