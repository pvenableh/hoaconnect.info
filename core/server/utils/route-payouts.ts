/**
 * The daily routed-payouts job (docs/spec-fund-routing.md §4.7, package 6.2b):
 * one manual Stripe payout per payout account per day, for exactly what that
 * account's funds are owed, never more than the connected account's
 * `available` balance, restricted funds first (`planRoutes`).
 *
 * Used by the cron route (core/server/api/money/route-payouts/run.ts) and by
 * `scripts/route-payouts.ts`, so no Nuxt auto-imports: the Directus client,
 * the Stripe client and the batched read are passed in.
 *
 * Per community with `fund_routing = routed`:
 *  1. One batched read (`routeReadSpecs`): funds, payout accounts, counted
 *     payments and their allocations since `fund_routing_from`, routed
 *     payouts, done transfers, today's runs and the last run.
 *  2. A run left `planned` (it stopped while sending) is recovered first:
 *     Stripe's payouts since it are matched by `metadata.route_key` and stored.
 *  3. `available_on` is filled for counted payments that have none (one
 *     paged `balance_transactions` list on the connected account since the
 *     oldest gap, `source` → `stripe_charge_id`).
 *  4. Operating's debits that only Stripe knows (dispute withdrawals and
 *     fees, an ACH return's fee, the application fee given back) are read per
 *     refunded, returned or disputed payment (`readStripeDebits`).
 *  5. `balance` (one call), then `planRoutes`.
 *  6. The `route_runs` row is written (plan, debits, problems) BEFORE sending.
 *  7. Per route: `payouts.create` under the idempotency key `route_key`
 *     (`route:<org>:<day>:<account>`), then the `stripe_payouts` row at once
 *     with `automatic: false`, `payout_account`, `route_key`, `route_lines`.
 *     An account already paid today is not paid again (one payout per account
 *     per day): what it is owed waits for tomorrow.
 *
 * A dry run reads Stripe and Directus and writes nothing, here or at Stripe.
 */
import type Stripe from "stripe";
import { createItem, readItems, updateItem } from "@directus/sdk";
import { planRoutes, routeKey, type PlannedRoute, type RoutePlan, type RouteProblem } from "../../shared/funds/routing";
import {
  ROUTE_PAYMENT_STATUSES,
  duesTakenBackCents,
  feeKnown,
  paymentsNeedingStripe,
  refId,
  routeLinesOf,
  routeRead,
  storedDebitsOf,
  type PaymentDebit,
  type RouteAllocRow,
  type RoutePaymentRow,
  type RouteRead,
} from "../../shared/funds/route-read";
import { localIsoDate, orgTimeZone } from "../../shared/org-timezone";
import { payoutFieldsOf, type PayoutLike } from "../../shared/billing/payout-items";
import { stripeCostOf, utcDayOfUnix } from "../../shared/billing/fee-booking";
import { countsAsHeld, stripeBefore, type HeldTransaction, type StripeBefore } from "../../shared/billing/stripe-held";
import type { StripeMode } from "../../shared/billing/stripe-mode";

type Client = { request: (op: any) => Promise<any> };
export type ReadBatch = (specs: Record<string, any>) => Promise<Record<string, any[]>>;

/** `readItemsBatch`'s answer from plain readItems, for the script (one read at a time). */
export function sequentialRead(directus: Client): ReadBatch {
  return async (specs) => {
    const out: Record<string, any[]> = {};
    for (const [key, s] of Object.entries(specs)) {
      out[key] = ((await directus.request(
        readItems(s.collection as never, { fields: s.fields, filter: s.filter, limit: s.limit ?? -1, ...(s.sort ? { sort: s.sort } : {}) } as never)
      )) ?? []) as any[];
    }
    return out;
  };
}

export const ROUTE_ORG_FIELDS = [
  "id", "name", "slug", "timezone", "stripe_connect_account_id", "payments_test_mode", "fund_routing", "fund_routing_from",
] as const;

export const ROUTE_PAYMENT_FIELDS = [
  "id", "status", "amount", "net_amount", "convenience_fee", "fee_refunded", "stripe_fee", "platform_fee", "available_on",
  "balance_transaction", "stripe_charge_id", "disputed", "date_created",
] as const;

/** The payments §4.2 counts, as a Directus filter (the read keeps a `failed` one only if it had booked money). */
export const countedPaymentFilter = (orgId: string, from: string) => ({
  organization: { _eq: orgId },
  // Online payments are stored with no method (the webhook never sets one) or "online".
  _or: [{ method: { _null: true } }, { method: { _eq: "online" } }],
  status: { _in: [...ROUTE_PAYMENT_STATUSES] },
  date_created: { _gte: from },
});

/**
 * The batch specs for what routed payouts owe (§4.2), or none before routing
 * was ever on (`fund_routing_from` unset). `runDate` adds today's runs (the
 * job's run number).
 */
export function routeReadSpecs(orgId: string, fundRoutingFrom: string | null | undefined, opts: { runDate?: string } = {}): Record<string, any> {
  if (!fundRoutingFrom) return {};
  const from = String(fundRoutingFrom);
  const org = { organization: { _eq: orgId } };
  return {
    routePayments: { collection: "payment_transactions", fields: [...ROUTE_PAYMENT_FIELDS], filter: countedPaymentFilter(orgId, from), limit: -1 },
    routeAllocations: {
      collection: "payment_allocations",
      fields: ["id", "transaction", "fund", "kind", "amount", "date", "refund_ref"],
      filter: { ...org, transaction: countedPaymentFilter(orgId, from) },
      limit: -1,
    },
    routeSent: {
      collection: "stripe_payouts",
      fields: ["id", "stripe_payout_id", "payout_account", "route_key", "route_lines", "status", "amount", "date_created"],
      filter: { ...org, route_key: { _nnull: true } },
      limit: -1,
    },
    routeTransfers: {
      collection: "fund_transfers",
      fields: ["id", "from_fund", "to_fund", "amount", "status", "kind", "date"],
      filter: { ...org, status: { _eq: "done" } },
      limit: -1,
    },
    routeLastRun: {
      collection: "route_runs",
      fields: ["id", "run_date", "run_key", "status", "plan", "date_created"],
      filter: { ...org, status: { _neq: "dry" } },
      sort: ["-date_created"],
      limit: 1,
    },
    ...(opts.runDate
      ? {
          routeRunsToday: { collection: "route_runs", fields: ["id", "run_key", "status", "plan", "date_created"], filter: { ...org, run_date: { _eq: opts.runDate } }, limit: -1 },
          routeOpenRuns: { collection: "route_runs", fields: ["id", "run_key", "run_date", "status", "plan", "date_created"], filter: { ...org, status: { _eq: "planned" } }, limit: -1 },
        }
      : {}),
  };
}

/**
 * What routed payouts owe, from `routeReadSpecs`' rows, with the last run's
 * stored Stripe debits (the map screen and the operator switch: no Stripe call).
 */
export function routeReadFrom(input: {
  org: { timezone?: string | null; fund_routing_from?: string | null };
  funds: readonly any[];
  accounts: readonly any[];
  read: Record<string, any[] | undefined>;
  now?: Date;
  stripe?: { debits: PaymentDebit[]; read: Set<string> };
}): RouteRead | null {
  const stored = input.stripe ?? storedDebitsOf(input.read.routeLastRun?.[0]?.plan);
  return routeRead({
    org: input.org,
    funds: input.funds,
    accounts: input.accounts,
    payments: (input.read.routePayments ?? []) as RoutePaymentRow[],
    allocations: (input.read.routeAllocations ?? []) as RouteAllocRow[],
    sent: input.read.routeSent ?? [],
    transfers: input.read.routeTransfers ?? [],
    stripeDebits: stored.debits,
    stripeRead: stored.read,
    now: input.now,
  });
}

// ── Keys ───────────────────────────────────────────────────────────────────

/**
 * Why a Stripe key may not run routed payouts for a community, or null. A live
 * key only for a live-mode community, and only with `FUND_ROUTING_LIVE=1`
 * (D-177, Peter's stop); a test-mode community only with a test key.
 */
export function routeKeyRefusal(input: { mode: StripeMode; key: string | null | undefined; liveFlag: string | null | undefined }): string | null {
  const k = String(input.key ?? "").trim();
  if (!k) return `No Stripe ${input.mode} key is set.`;
  const live = /^(sk|rk)_live_/.test(k);
  const test = /^(sk|rk)_test_/.test(k);
  if (!live && !test) return "Refused: not a Stripe secret key.";
  if (input.mode === "test" && live) return "Refused: a live Stripe key for a test-mode community.";
  if (input.mode === "live") {
    if (test) return "Refused: a test Stripe key for a live-mode community.";
    if (input.liveFlag !== "1") return "Refused: routed payouts in live mode need FUND_ROUTING_LIVE=1 (Peter's stop).";
  }
  return null;
}

// ── Stripe reads ───────────────────────────────────────────────────────────

const dayOfUnix = (tz: string, seconds: number | null | undefined): string | null =>
  seconds ? localIsoDate(tz, new Date(seconds * 1000)) : null;
/**
 * `available_on` for counted payments that have none: one paged list of the
 * connected account's balance transactions since the oldest gap. Returns
 * payment id → day, and
 * puts each one's balance transaction id in `ids`.
 */
export async function readAvailableOn(stripe: Stripe, account: string, payments: readonly RoutePaymentRow[], fees?: Map<string, number>, ids?: Map<string, string>): Promise<Map<string, string>> {
  // A payment whose Stripe fee is unread is a gap too: the same balance transaction carries the fee.
  const gaps = payments.filter((p) => (!p.available_on || !feeKnown(p)) && p.stripe_charge_id);
  const out = new Map<string, string>();
  if (!gaps.length) return out;
  const feeGaps = new Set(gaps.filter((p) => !feeKnown(p)).map((p) => String(p.id)));
  const byCharge = new Map(gaps.map((p) => [String(p.stripe_charge_id), String(p.id)]));
  const oldest = gaps.map((p) => Date.parse(String(p.date_created ?? ""))).filter(Number.isFinite).sort((a, b) => a - b)[0];
  const gte = oldest ? Math.floor(oldest / 1000) - 86_400 : undefined;
  let after: string | undefined;
  for (let page = 0; page < 50; page++) {
    const res = await stripe.balanceTransactions.list(
      { limit: 100, ...(gte ? { created: { gte } } : {}), ...(after ? { starting_after: after } : {}) },
      { stripeAccount: account }
    );
    for (const bt of res.data) {
      const src = typeof bt.source === "string" ? bt.source : (bt.source as { id?: string } | null)?.id;
      const id = src ? byCharge.get(src) : undefined;
      const d = utcDayOfUnix(bt.available_on);
      if (id && d && (bt.type === "charge" || bt.type === "payment")) {
        out.set(id, d);
        ids?.set(id, bt.id);
        if (fees && feeGaps.has(id)) fees.set(id, stripeCostOf(bt));
      }
    }
    if (!res.has_more || !res.data.length || out.size === byCharge.size) break;
    after = res.data[res.data.length - 1]!.id;
  }
  return out;
}

/**
 * Operating's debit for one payment that Stripe knows and our ledger does not
 * (§4.3): what left the balance for it after the charge (refunds, less the
 * application fee given back; each dispute balance transaction's amount and
 * fee) less the dues our `refund` rows already took from its funds. A lost
 * dispute is then just its fee; an open one, the whole withdrawal; a refund,
 * the owner's fee given back less the application fee returned.
 */
export function stripeDebitFor(input: {
  paymentId: string;
  refunds: ReadonlyArray<{ amount: number; status?: string | null; created?: number | null }>;
  disputeTxns: ReadonlyArray<{ amount: number; fee: number; created?: number | null }>;
  appFeeRefundedCents: number;
  duesBackCents: number;
  timeZone: string;
}): PaymentDebit | null {
  const refunds = input.refunds.filter((r) => r.status !== "failed" && r.status !== "canceled");
  const out =
    refunds.reduce((s, r) => s + Math.trunc(r.amount), 0) -
    Math.trunc(input.appFeeRefundedCents) +
    input.disputeTxns.reduce((s, t) => s + Math.trunc(t.fee) - Math.trunc(t.amount), 0);
  const cents = out - input.duesBackCents;
  if (cents === 0) return null;
  const last = Math.max(0, ...refunds.map((r) => r.created ?? 0), ...input.disputeTxns.map((t) => t.created ?? 0));
  return {
    paymentId: input.paymentId,
    kind: input.disputeTxns.length ? "dispute_fee" : "adjustment",
    cents,
    date: dayOfUnix(input.timeZone, last || null),
  };
}

/**
 * Read Stripe's side of each refunded, returned or disputed payment and turn
 * it into Operating's debits. A payment whose read failed is named in
 * `failed`; the job then sends nothing to Operating's account that day.
 */
export async function readStripeDebits(
  stripe: Stripe,
  account: string,
  payments: readonly RoutePaymentRow[],
  allocsByPayment: ReadonlyMap<string, readonly RouteAllocRow[]>,
  timeZone: string
): Promise<{ debits: PaymentDebit[]; read: Set<string>; failed: string[] }> {
  const debits: PaymentDebit[] = [];
  const read = new Set<string>();
  const failed: string[] = [];
  for (const p of paymentsNeedingStripe(payments, allocsByPayment)) {
    const chargeId = String(p.stripe_charge_id);
    try {
      const charge = (await stripe.charges.retrieve(chargeId, { expand: ["refunds"] }, { stripeAccount: account })) as Stripe.Charge;
      const refunds = ((charge.refunds as Stripe.ApiList<Stripe.Refund> | undefined)?.data ?? []).map((r) => ({ amount: r.amount, status: r.status, created: r.created }));
      let appFeeRefunded = 0;
      const feeId = refId(charge.application_fee);
      if (feeId && (charge.amount_refunded ?? 0) > 0) {
        const fee = await stripe.applicationFees.retrieve(feeId);
        appFeeRefunded = fee.amount_refunded ?? 0;
      }
      const disputeTxns: Array<{ amount: number; fee: number; created?: number | null }> = [];
      if (charge.disputed || (p.disputed && p.disputed !== "none")) {
        const list = await stripe.disputes.list({ charge: chargeId, limit: 100 }, { stripeAccount: account });
        for (const d of list.data) {
          for (const bt of d.balance_transactions ?? []) disputeTxns.push({ amount: bt.amount, fee: bt.fee, created: bt.created });
        }
      }
      const d = stripeDebitFor({
        paymentId: String(p.id),
        refunds,
        disputeTxns,
        appFeeRefundedCents: appFeeRefunded,
        duesBackCents: duesTakenBackCents(allocsByPayment.get(String(p.id)) ?? []),
        timeZone,
      });
      if (d) debits.push(d);
      read.add(String(p.id));
    } catch (e) {
      console.warn(`[route-payouts] could not read ${chargeId} on ${account}:`, (e as Error).message);
      failed.push(String(p.id));
    }
  }
  return { debits, read, failed };
}

/** The connected account's USD balance, in cents: `available` and `pending`, each summed (either may be negative). */
export async function readBalanceCents(stripe: Stripe, account: string): Promise<{ availableCents: number; pendingCents: number }> {
  const bal = await stripe.balance.retrieve({}, { stripeAccount: account });
  const usd = (list: ReadonlyArray<{ currency: string; amount: number }> | undefined) =>
    (list ?? []).filter((b) => b.currency === "usd").reduce((s, b) => s + b.amount, 0);
  return { availableCents: usd(bal.available), pendingCents: usd(bal.pending) };
}

/**
 * Books rule 28's Stripe side (docs/spec-payout-clarity.md §3.2): the balance
 * and the debits of every refunded, returned or disputed counted payment, read
 * fresh. Call it AFTER the Directus read, so a payment booked between the two
 * shows as Stripe holding more, never less. Null with no connected account;
 * `{ failed }` when Stripe could not be asked.
 */
/** At most this many pages of 100 before the stamp; past it rule 28 says "Not checked". */
const BEFORE_PAGES = 20;

/**
 * Stripe movements made before `from` (`stripe_books_from`, §3.5): only the
 * ones created before the stamp, newest first, so a test community's history
 * is read once per check. Null when there are more than BEFORE_PAGES pages.
 */
export async function readStripeBefore(stripe: Stripe, account: string, from: string): Promise<StripeBefore | null> {
  const lt = Math.floor(Date.parse(from) / 1000);
  if (!Number.isFinite(lt)) return { from, count: 0, cents: 0 };
  const rows: Array<{ created: number; net: number; currency: string }> = [];
  let after: string | undefined;
  for (let page = 0; page < BEFORE_PAGES; page++) {
    const res = await stripe.balanceTransactions.list({ created: { lt }, limit: 100, ...(after ? { starting_after: after } : {}) }, { stripeAccount: account });
    for (const bt of res.data) rows.push({ created: bt.created, net: bt.net, currency: bt.currency });
    if (!res.has_more || !res.data.length) return stripeBefore(rows, from);
    after = res.data[res.data.length - 1]!.id;
  }
  return null;
}

export async function readStripeForBooks(
  stripe: Stripe,
  org: { stripe_connect_account_id?: string | null; timezone?: string | null; stripe_books_from?: string | null },
  transactions: ReadonlyArray<HeldTransaction>,
  allocations: ReadonlyArray<RouteAllocRow>,
  now: Date = new Date()
): Promise<{ balanceCents: number; debits: PaymentDebit[]; read: string[]; readAt: string; before: StripeBefore | null } | { failed: string } | null> {
  const account = org.stripe_connect_account_id;
  if (!account) return null;
  const counted = transactions.filter(countsAsHeld) as RoutePaymentRow[];
  const ids = new Set(counted.map((t) => String(t.id)));
  const allocsByPayment = new Map<string, RouteAllocRow[]>();
  for (const a of allocations) {
    const t = refId(a.transaction);
    if (t && ids.has(t)) allocsByPayment.set(t, [...(allocsByPayment.get(t) ?? []), a]);
  }
  try {
    const side = await readStripeDebits(stripe, account, counted, allocsByPayment, orgTimeZone(org));
    if (side.failed.length) return { failed: `${side.failed.length} payment${side.failed.length === 1 ? "" : "s"} could not be read` };
    const { availableCents, pendingCents } = await readBalanceCents(stripe, account);
    const before = org.stripe_books_from ? await readStripeBefore(stripe, account, String(org.stripe_books_from)) : null;
    if (org.stripe_books_from && !before) return { failed: "too much Stripe history from before these books started to read" };
    return { balanceCents: availableCents + pendingCents, debits: side.debits, read: [...side.read], readAt: now.toISOString(), before };
  } catch (e) {
    return { failed: (e as Error).message || "no answer" };
  }
}

// ── Storing a routed payout ────────────────────────────────────────────────

const notUnique = (e: unknown) => {
  const errs = (e as { errors?: Array<{ extensions?: { code?: string } }> })?.errors;
  return Array.isArray(errs) && errs.some((x) => x?.extensions?.code === "RECORD_NOT_UNIQUE");
};

export const routeLinesOut = (lines: ReadonlyArray<{ fundId: string; cents: number }>) => lines.map((l) => ({ fund: l.fundId, cents: l.cents }));

/**
 * Store a routed payout the job just made (or found again): the row as
 * `bookPayout` would write it, plus `payout_account`, `route_key` and
 * `route_lines`. If the webhook stored it first, its row gets the route fields.
 */
export async function storeRoutedPayout(
  directus: Client,
  input: { orgId: string; account: string; payout: PayoutLike; accountId: string; routeKey: string; lines: ReadonlyArray<{ fundId: string; cents: number }>; last4?: string | null }
): Promise<{ rowId: string; created: boolean }> {
  const fields = payoutFieldsOf(input.payout, input.account);
  const route = { payout_account: input.accountId, route_key: input.routeKey, route_lines: routeLinesOut(input.lines) };
  const row = { organization: input.orgId, ...fields, destination_last4: fields.destination_last4 ?? input.last4 ?? null, ...route };
  try {
    const made = (await directus.request(createItem("stripe_payouts" as never, row as never))) as { id: string };
    return { rowId: String(made.id), created: true };
  } catch (e) {
    if (!notUnique(e)) throw e;
    const [existing] = ((await directus.request(
      readItems("stripe_payouts" as never, {
        filter: { _or: [{ stripe_payout_id: { _eq: input.payout.id } }, { route_key: { _eq: input.routeKey } }] },
        fields: ["id", "stripe_payout_id", "route_key", "route_lines", "payout_account"],
        limit: 1,
      } as never)
    )) ?? []) as Array<Record<string, any>>;
    if (!existing) throw e;
    if (!existing.route_key || !routeLinesOf(existing.route_lines).length || !refId(existing.payout_account)) {
      await directus.request(updateItem("stripe_payouts" as never, existing.id as never, route as never));
    }
    return { rowId: String(existing.id), created: false };
  }
}

// ── The run ────────────────────────────────────────────────────────────────

export interface RouteSend {
  accountId: string;
  cents: number;
  lines: Array<{ fundId: string; cents: number }>;
  routeKey: string;
  payoutId?: string;
  rowId?: string;
  /** Not sent: the account already had today's payout, or Operating waits on a Stripe read. */
  skipped?: "already_today" | "stripe_read_failed";
  error?: string;
}

export interface RouteRunResult {
  orgId: string;
  runDate: string;
  dry: boolean;
  runId: string | null;
  runKey: string | null;
  status: "planned" | "sent" | "partial" | "held" | "dry" | "skipped";
  availableCents: number;
  plan: RoutePlan | null;
  sends: RouteSend[];
  /** `available_on` days found (and, on apply, written). */
  refreshed: number;
  /** Payouts of an earlier stopped run, stored now. */
  recovered: number;
  debits: PaymentDebit[];
  problems: Array<RouteProblem | { code: string; [k: string]: unknown }>;
  reason?: string;
}

export interface RouteOrg {
  id: string;
  name?: string | null;
  slug?: string | null;
  timezone?: string | null;
  stripe_connect_account_id?: string | null;
  payments_test_mode?: boolean | null;
  fund_routing?: string | null;
  fund_routing_from?: string | null;
}

/** What a run stores in `route_runs.plan`: the plan, the debits it used, and the map and accounts it planned with. */
export function runPlanJson(plan: RoutePlan, read: RouteRead, extra: { stripeRead: Set<string>; sends?: RouteSend[] }) {
  return {
    routes: plan.routes,
    carried: plan.carried,
    held: plan.held,
    unmapped: plan.unmapped,
    sweepItems: plan.sweepItems,
    notOurs: plan.notOurs,
    owedByFund: plan.owedByFund,
    owedByAccount: plan.owedByAccount,
    debits: read.debits,
    stripeRead: [...extra.stripeRead],
    map: read.input.funds.map((f) => ({ fund: f.id, kind: f.kind, account: f.payoutAccountId })),
    accounts: read.input.accounts,
    operatingFundId: read.input.operatingFundId,
    ...(extra.sends ? { sends: extra.sends.map((s) => ({ account: s.accountId, cents: s.cents, route_key: s.routeKey, payout: s.payoutId ?? null, skipped: s.skipped ?? null, error: s.error ?? null })) } : {}),
  };
}

/**
 * Plan and (with `apply`) send one community's routed payouts for today.
 * The caller has checked the key (`routeKeyRefusal`) and passes the Stripe
 * client of the community's mode.
 */
export async function runRoutePayouts(opts: {
  directus: Client;
  stripe: Stripe;
  read: ReadBatch;
  org: RouteOrg;
  apply: boolean;
  now?: Date;
}): Promise<RouteRunResult> {
  const { directus, stripe, org } = opts;
  const now = opts.now ?? new Date();
  const tz = orgTimeZone(org);
  const runDate = localIsoDate(tz, now);
  const base: RouteRunResult = {
    orgId: org.id, runDate, dry: !opts.apply, runId: null, runKey: null, status: "skipped", availableCents: 0, plan: null,
    sends: [], refreshed: 0, recovered: 0, debits: [], problems: [],
  };
  if (org.fund_routing !== "routed" || !org.fund_routing_from) return { ...base, reason: "Routed payouts are not on." };
  const account = org.stripe_connect_account_id;
  if (!account) return { ...base, reason: "No connected Stripe account." };

  const readRows = async () =>
    opts.read({
      funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "payout_account", "date_created"], filter: { organization: { _eq: org.id } }, limit: -1 },
      accounts: {
        collection: "payout_accounts",
        fields: ["id", "stripe_external_account_id", "last4", "bank_name", "is_default", "status", "failure_message"],
        filter: { organization: { _eq: org.id } },
        limit: -1,
      },
      ...routeReadSpecs(org.id, org.fund_routing_from, { runDate }),
    });
  let rows = await readRows();

  // 2. A run that stopped while sending: store what Stripe made under its keys.
  let recovered = 0;
  if (opts.apply && (rows.routeOpenRuns ?? []).length) {
    recovered = await recoverOpenRuns(directus, stripe, org, account, rows);
    if (recovered) rows = await readRows();
  }

  // 3. available_on.
  const payments = (rows.routePayments ?? []) as RoutePaymentRow[];
  const fees = new Map<string, number>();
  const ids = new Map<string, string>();
  const found = await readAvailableOn(stripe, account, payments, fees, ids);
  for (const p of payments) {
    if (found.has(String(p.id))) p.available_on = found.get(String(p.id))!;
    if (fees.has(String(p.id))) p.stripe_fee = fees.get(String(p.id))! / 100;
  }
  if (opts.apply) {
    for (const [id, d] of found) {
      const fee = fees.get(id);
      const bt = ids.get(id);
      await directus.request(updateItem("payment_transactions" as never, id as never, { available_on: d, ...(bt ? { balance_transaction: bt } : {}), ...(fee != null ? { stripe_fee: fee / 100 } : {}) } as never));
    }
  }

  // 4. Stripe's debits, then the read.
  const first = routeReadFrom({ org, funds: rows.funds ?? [], accounts: rows.accounts ?? [], read: rows, now, stripe: { debits: [], read: new Set() } });
  if (!first) return { ...base, refreshed: found.size, recovered, reason: "The community has no Operating fund." };
  const stripeSide = await readStripeDebits(stripe, account, [...first.payments.values()], first.allocsByPayment, tz);
  // A payment Stripe could not be asked about keeps the last run's figure, else the ledger's.
  const stored = storedDebitsOf(rows.routeLastRun?.[0]?.plan);
  const keep = new Set(stripeSide.failed);
  const debits = [...stripeSide.debits, ...stored.debits.filter((d) => keep.has(d.paymentId))];
  const stripeRead = new Set([...stripeSide.read, ...[...stored.read].filter((id) => keep.has(id))]);
  const read = routeReadFrom({ org, funds: rows.funds ?? [], accounts: rows.accounts ?? [], read: rows, now, stripe: { debits, read: stripeRead } })!;

  // 5. Balance and plan.
  const availableCents = Math.max(0, (await readBalanceCents(stripe, account)).availableCents);
  const plan = planRoutes({ ...read.input, availableCents });
  const problems: RouteRunResult["problems"] = [...plan.problems, ...stripeSide.failed.map((paymentId) => ({ code: "stripe_read_failed", paymentId }))];

  const accounts = new Map((rows.accounts ?? []).map((a: any) => [String(a.id), a]));
  const sentKeys = new Set((rows.routeSent ?? []).map((s: any) => String(s.route_key)));
  const operatingAccount = accountOfFund(read, read.input.operatingFundId);
  const sends: RouteSend[] = plan.routes.map((r: PlannedRoute) => {
    const key = routeKey(org.id, runDate, r.accountId);
    const s: RouteSend = { accountId: r.accountId, cents: r.cents, lines: r.lines, routeKey: key };
    if (sentKeys.has(key)) s.skipped = "already_today";
    else if (stripeSide.failed.length && r.accountId === operatingAccount) s.skipped = "stripe_read_failed";
    return s;
  });
  const result: RouteRunResult = { ...base, availableCents, plan, sends, refreshed: found.size, recovered, debits: read.debits, problems };
  if (!opts.apply) return { ...result, status: "dry" };

  // 6. The run row, before anything is sent.
  const n = (rows.routeRunsToday ?? []).length;
  const planJson = runPlanJson(plan, read, { stripeRead });
  let run: { id: string; run_key: string } | null = null;
  for (let i = 1; i <= 5 && !run; i++) {
    const runKey = `${org.id}:${runDate}:${n + i}`;
    try {
      const made = (await directus.request(
        createItem("route_runs" as never, {
          organization: org.id, run_date: runDate, run_key: runKey, available_cents: availableCents, plan: planJson, problems, status: "planned",
          date_created: now.toISOString(),
        } as never)
      )) as { id: string };
      run = { id: String(made.id), run_key: runKey };
    } catch (e) {
      if (!notUnique(e)) throw e;
    }
  }
  if (!run) throw new Error(`[route-payouts] could not number today's run for ${org.id}`);

  // 7. Send.
  for (const s of sends) {
    if (s.skipped) continue;
    const pa = accounts.get(s.accountId);
    const destination = pa?.stripe_external_account_id ? String(pa.stripe_external_account_id) : null;
    if (!destination) {
      s.error = "The payout account has no Stripe bank account.";
      continue;
    }
    try {
      const payout = await stripe.payouts.create(
        {
          amount: s.cents,
          currency: "usd",
          destination,
          method: "standard",
          metadata: { org: org.id, route_key: s.routeKey, run: run.id, payout_account: s.accountId },
        },
        { stripeAccount: account, idempotencyKey: s.routeKey }
      );
      s.payoutId = payout.id;
      const stored = await storeRoutedPayout(directus, { orgId: org.id, account, payout: payout as unknown as PayoutLike, accountId: s.accountId, routeKey: s.routeKey, lines: s.lines, last4: pa?.last4 ?? null });
      s.rowId = stored.rowId;
    } catch (e) {
      s.error = (e as Error).message || "Stripe refused the payout.";
      console.error(`[route-payouts] ${s.routeKey}:`, s.error);
    }
  }
  const tried = sends.filter((s) => !s.skipped);
  // A payout Stripe made whose row was not stored: the run stays `planned`, so the next run's recovery
  // stores it from Stripe's list before planning. Marked `partial` it would never be recovered, and the
  // next day would pay its funds' money again (6.5).
  const unstored = tried.some((s) => s.payoutId && !s.rowId);
  const status: RouteRunResult["status"] = unstored ? "planned" : !tried.length ? "held" : tried.every((s) => s.payoutId && !s.error) ? "sent" : "partial";
  const sendProblems = tried.filter((s) => s.error).map((s) => ({ code: "payout_refused", accountId: s.accountId, cents: s.cents, message: s.error }));
  await directus.request(
    updateItem("route_runs" as never, run.id as never, { status, plan: runPlanJson(plan, read, { stripeRead, sends }), problems: [...problems, ...sendProblems] } as never)
  );
  return { ...result, runId: run.id, runKey: run.run_key, status, problems: [...problems, ...sendProblems] };
}

/** The account a fund's money goes to, as `planRoutes` places it (mapped, else the default). */
function accountOfFund(read: RouteRead, fundId: string): string | null {
  const f = read.input.funds.find((x) => x.id === fundId);
  const mapped = f?.payoutAccountId ? read.input.accounts.find((a) => a.id === f.payoutAccountId && a.status !== "removed") : undefined;
  if (mapped) return mapped.id;
  const def = read.input.accounts.filter((a) => a.isDefault && a.status !== "removed").sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  return def?.id ?? null;
}

/**
 * A run left `planned` stopped after it was written: some of its payouts may
 * exist at Stripe with no row here. List the payouts made since it and store
 * those carrying one of its route keys; the run becomes `partial`.
 */
async function recoverOpenRuns(directus: Client, stripe: Stripe, org: RouteOrg, account: string, rows: Record<string, any[]>): Promise<number> {
  let stored = 0;
  const known = new Set((rows.routeSent ?? []).map((s: any) => String(s.route_key)));
  for (const run of rows.routeOpenRuns ?? []) {
    const plan = (typeof run.plan === "string" ? JSON.parse(run.plan) : run.plan) ?? {};
    const routes: PlannedRoute[] = Array.isArray(plan.routes) ? plan.routes : [];
    const keyed = new Map(routes.map((r) => [routeKey(org.id, String(run.run_date), r.accountId), r]));
    const since = Math.floor(Date.parse(String(run.date_created ?? "")) / 1000) || undefined;
    const list = await stripe.payouts.list({ limit: 100, ...(since ? { created: { gte: since - 60 } } : {}) }, { stripeAccount: account });
    for (const p of list.data) {
      const key = String(p.metadata?.route_key ?? "");
      const r = keyed.get(key);
      if (!r || known.has(key)) continue;
      await storeRoutedPayout(directus, { orgId: org.id, account, payout: p as unknown as PayoutLike, accountId: r.accountId, routeKey: key, lines: r.lines });
      known.add(key);
      stored++;
    }
    await directus.request(updateItem("route_runs" as never, run.id as never, { status: "partial" } as never));
  }
  return stored;
}

/** The plan's problems in the board's words (fund and account names). */
export function routeProblemWords(p: { code: string; [k: string]: any }, names: { fund: (id: string) => string; account: (id: string) => string }): string {
  const usd = (c: number) => `$${(Math.abs(Number(c) || 0) / 100).toFixed(2)}`;
  switch (p.code) {
    case "unmapped_fund":
      return `${names.fund(p.fundId)} has no account: sent with Operating.`;
    case "unknown_fund":
      return `Money for a fund that no longer exists (${String(p.fundId).slice(0, 8)}).`;
    case "account_failing":
      return `${names.account(p.accountId)}: the bank refused the last payout. ${usd(p.cents)} waits in Stripe.`;
    case "account_pending":
      return `${names.account(p.accountId)} is waiting for Stripe. ${usd(p.cents)} waits in Stripe.`;
    case "no_default_account":
      return `No default bank account: ${usd(p.cents)} waits in Stripe.`;
    case "short_balance":
      return `Stripe has ${usd(p.availableCents)} available of ${usd(p.owedCents)} owed; the rest waits for tomorrow.`;
    case "returned_no_next_collections":
      return `${names.fund(p.fundId)} owes Operating ${usd(p.cents)} for a returned payment.`;
    case "stripe_read_failed":
      return "Stripe could not be asked about a refunded or disputed payment; Operating's payout waits.";
    case "payout_refused":
      return `${names.account(p.accountId)}: Stripe refused the ${usd(p.cents)} payout (${p.message ?? "no reason given"}).`;
    default:
      return p.code;
  }
}
