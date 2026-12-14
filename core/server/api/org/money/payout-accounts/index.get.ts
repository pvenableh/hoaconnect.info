/**
 * GET /api/org/money/payout-accounts?orgId — where each fund's money goes
 * (docs/spec-fund-routing.md §5): the community's payout accounts, the map
 * (each fund's account), the last routed payouts, what is waiting to clear,
 * the most held in Stripe in the last 12 months, and per account what routed
 * payouts still owe it (`planRoutes`, availableCents = ∞).
 *
 * Who: an admin or the Treasurer reads; `canChange` says an admin. One batch.
 * The first read of a community with a Connect account and no rows adopts the
 * bank accounts Stripe already has (the one from onboarding becomes the
 * default row); later changes arrive by `account.external_account.*`.
 */
import { readItems } from "@directus/sdk";
import { planRoutes, routeDay } from "#core/shared/funds/routing";
import { distinctPayoutLabels, isUsdBankAccount, payoutAccountLabel, toCents } from "#core/shared/funds/payout-accounts";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";

const FUND_MAP_FIELDS = ["id", "name", "kind", "status", "payout_account", "sort"];
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as any).id ?? "") || null : String(v));

async function readAll(orgId: string, fundRoutingFrom: string | null) {
  const yearAgo = new Date(Date.now() - 366 * 86_400_000).toISOString().slice(0, 10);
  return (await readItemsBatch({
    funds: { collection: "finance_funds", fields: FUND_MAP_FIELDS, filter: { organization: { _eq: orgId } }, sort: ["sort", "name"], limit: -1 },
    accounts: { collection: "payout_accounts", fields: [...PAYOUT_ACCOUNT_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["date_created"], limit: -1 },
    banks: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund", "status"], filter: { organization: { _eq: orgId }, status: { _neq: "hidden" } }, limit: -1 },
    runs: { collection: "route_runs", fields: ["id", "run_date", "available_cents", "status"], filter: { organization: { _eq: orgId }, run_date: { _gte: yearAgo } }, sort: ["-run_date"], limit: 400 },
    lastPayouts: {
      collection: "stripe_payouts",
      fields: ["id", "payout_account", "amount", "status", "route_lines", "date_created", "arrival_date"],
      filter: { organization: { _eq: orgId }, route_key: { _nnull: true } },
      sort: ["-date_created"],
      limit: 20,
    },
    ...routeOwedSpecs(orgId, fundRoutingFrom),
  } as any)) as Record<string, any[]>;
}

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  const caller = await guardPayoutAccounts(event, orgId, { write: false });

  const directus = getTypedDirectus();
  const [org] = ((await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: [...ORG_ROUTING_FIELDS] as never, limit: 1 })
  )) ?? []) as any[];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  const testMode = modeOfOrg(org, isStripeLiveMode()) === "test";

  let read = await readAll(orgId, org.fund_routing_from ?? null);
  let stripeProblem: string | null = null;
  if (org.stripe_connect_account_id && !(read.accounts ?? []).length) {
    try {
      const { stripe } = await getStripeFor(orgId);
      const list = await stripe.accounts.listExternalAccounts(org.stripe_connect_account_id, { object: "bank_account", limit: 20 });
      let adopted = 0;
      for (const ba of list.data ?? []) {
        if (!isUsdBankAccount(ba as any)) continue;
        await upsertPayoutAccount(directus, orgId, ba as any, { livemode: !testMode });
        adopted++;
      }
      if (adopted) read = await readAll(orgId, org.fund_routing_from ?? null);
    } catch (e: any) {
      console.warn(`[payout-accounts] Stripe accounts of ${orgId} not read:`, e?.message ?? e);
      stripeProblem = "Stripe didn't answer just now, so the bank accounts may be out of date.";
    }
  }

  const funds = (read.funds ?? []).filter((f) => f.status !== "closed" || idOf(f.payout_account));
  const accounts = (read.accounts ?? []).filter((a) => a.status !== "removed");
  const banks = read.banks ?? [];
  const input = routeOwedInput({ org, funds: read.funds ?? [], accounts: read.accounts ?? [], read });
  const plan = input ? planRoutes(input) : null;
  const def = accounts.find((a) => a.is_default) ?? null;

  // Waiting: counted payments Stripe has not made available yet (§5).
  let waiting: { cents: number; clearsBy: string | null } | null = null;
  if (input) {
    const today = routeDay(org, new Date());
    const notYet = new Map((read.routePayments ?? []).filter((p) => !p.available_on || String(p.available_on).slice(0, 10) > today).map((p) => [String(p.id), p.available_on ? String(p.available_on).slice(0, 10) : null]));
    // Net of each payment's refunds and returns (a returned bank payment that never cleared is
    // $0, not its full amount: 8.3), never below zero for one payment.
    const perPayment = new Map<string, number>();
    for (const a of read.routeAllocations ?? []) {
      const t = idOf(a.transaction) ?? "";
      if (!notYet.has(t) || !(a.kind === "payment" || a.kind === "credit" || a.kind === "refund")) continue;
      perPayment.set(t, (perPayment.get(t) ?? 0) + toCents(a.amount));
    }
    const cents = [...perPayment.values()].reduce((s, c) => s + Math.max(0, c), 0);
    const dates = [...notYet.values()].filter((d): d is string => !!d).sort();
    if (cents > 0) waiting = { cents, clearsBy: dates.length === notYet.size ? (dates.at(-1) ?? null) : null };
  }

  // Last sent: the newest day's routed payouts, per account.
  const sentRows = (read.lastPayouts ?? []).filter((p) => !["failed", "canceled"].includes(String(p.status)));
  const lastDay = sentRows[0] ? String(sentRows[0].date_created ?? "").slice(0, 10) : null;
  const lastSent = lastDay
    ? {
        date: lastDay,
        lines: sentRows
          .filter((p) => String(p.date_created ?? "").slice(0, 10) === lastDay)
          .map((p) => ({ accountId: idOf(p.payout_account), cents: toCents(p.amount), status: p.status ?? null })),
      }
    : null;
  const mostHeldCents = (read.runs ?? []).reduce((m, r) => Math.max(m, Number(r.available_cents) || 0), 0);

  const bankName = (id: string | null) => banks.find((b) => b.id === id)?.name ?? null;
  // Two banks that read the same (same last 4 and bank) are told apart in the map and its pickers.
  const labels = distinctPayoutLabels(
    accounts.map((a) => ({ id: String(a.id), label: payoutAccountLabel(a, bankName(idOf(a.bank_account))), isDefault: a.is_default === true, dateCreated: a.date_created ?? null }))
  );
  return {
    testMode,
    canChange: caller.isAdmin,
    hasConnectAccount: !!org.stripe_connect_account_id,
    routing: org.fund_routing === "routed" ? "routed" : "sweep",
    routingFrom: org.fund_routing_from ?? null,
    stripeProblem,
    accounts: accounts.map((a) => ({
      id: a.id,
      last4: a.last4 ?? null,
      bankName: a.bank_name ?? null,
      isDefault: a.is_default === true,
      status: a.status ?? "pending",
      failureMessage: a.failure_message ?? null,
      bankAccountId: idOf(a.bank_account),
      label: labels.get(String(a.id)) ?? payoutAccountLabel(a, bankName(idOf(a.bank_account))),
      fundIds: (read.funds ?? []).filter((f) => idOf(f.payout_account) === a.id).map((f) => f.id),
      owedCents: plan ? (plan.owedByAccount[a.id] ?? 0) : 0,
    })),
    funds: funds.map((f) => {
      const mapped = idOf(f.payout_account);
      const acc = mapped ? accounts.find((a) => a.id === mapped) : null;
      return { id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active", payoutAccountId: acc ? acc.id : null, withDefault: !acc, defaultAccountId: def?.id ?? null };
    }),
    unmapped: plan?.unmapped ?? [],
    banks: banks.map((b) => ({ id: b.id, name: b.name ?? null, mask: b.mask ?? null })),
    lastSent,
    waiting,
    mostHeldCents,
  };
});
