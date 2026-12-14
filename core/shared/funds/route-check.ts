/**
 * Books rule 25, payouts per account (docs/spec-fund-routing.md §8; plan §8
 * "payouts per account (6)"), and the routed half of rule 17. Pure.
 *
 * What it holds, per community that has had routed payouts:
 *
 * (a) Every routed payout (`route_key` set): its `route_lines` sum to its
 *     `amount`, to the cent; it names its payout account and the account is
 *     the one in its `route_key`; each line names a fund of the community;
 *     every `route_key` appears once.
 * (b) Every run (`route_runs`, not `dry`): Σ planned ≤ the `available_cents`
 *     it stored; every payout it sent is a route it planned (same account,
 *     same cents, same lines); a planned route not sent is named.
 * (c) Every run: no Operating money was planned while an active account
 *     holding a restricted fund (reserve, special assessment) got less than
 *     its restricted funds were owed.
 * (d) Per fund, from the ledger as it stands: what routed payouts sent it
 *     (not failed or canceled) is never more than what its counted payments
 *     brought in (payments and credit moves, with Operating's fee net), so no
 *     account was paid money its funds were not owed. What a fund is owed now
 *     (`planRoutes` with Infinity, the last run's Stripe debits) is the
 *     account's carried amount: reported, not a failure.
 */
import { planRoutes, routeKey } from "./routing";
import { refId, routeLinesOf, routeRead, centsOf, storedDebitsOf, type RouteAllocRow, type RoutePaymentRow, type RouteSentRow, type RouteTransferRow } from "./route-read";

export interface RouteRunRow {
  id: string;
  run_date?: string | null;
  run_key?: string | null;
  available_cents?: number | null;
  plan?: unknown;
  status?: string | null;
  date_created?: string | null;
}

export interface RouteCheckRows {
  org: { id: string; timezone?: string | null; fund_routing?: string | null; fund_routing_from?: string | null };
  funds: ReadonlyArray<{ id: string; name?: string | null; kind?: string | null; status?: string | null; payout_account?: unknown; date_created?: string | null }>;
  accounts: ReadonlyArray<{ id: string; is_default?: boolean | null; status?: string | null; last4?: string | null; bank_name?: string | null }>;
  payments: readonly RoutePaymentRow[];
  allocations: readonly RouteAllocRow[];
  payouts: ReadonlyArray<RouteSentRow & { id: string; stripe_payout_id?: string | null }>;
  runs: readonly RouteRunRow[];
  transfers?: readonly RouteTransferRow[];
}

export interface RouteCheckFailure {
  message: string;
  payoutIds: string[];
}

const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;
const RESTRICTED = new Set(["reserve", "special_assessment"]);
const NOT_SENT = new Set(["failed", "canceled"]);
const planOf = (raw: unknown): Record<string, any> => {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) ?? {};
    } catch {
      return {};
    }
  }
  return raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
};
const sameLines = (a: Array<{ fundId: string; cents: number }>, b: Array<{ fundId: string; cents: number }>) => {
  const key = (l: Array<{ fundId: string; cents: number }>) => [...l].map((x) => `${x.fundId}:${x.cents}`).sort().join("|");
  return key(a) === key(b);
};

/** Rule 17 for a routed payout: its lines are what it carried, to the cent. Null when it agrees. */
export function routedPayoutClearing(p: { amount?: unknown; route_lines?: unknown }): { linesCents: number; paidCents: number } | null {
  const linesCents = routeLinesOf(p.route_lines).reduce((s, l) => s + l.cents, 0);
  const paidCents = centsOf(p.amount);
  return linesCents === paidCents ? null : { linesCents, paidCents };
}

export function routePayoutsRule(rows: RouteCheckRows, now: Date = new Date()): { checked: number; failures: RouteCheckFailure[]; carried: Record<string, number> } {
  const routed = rows.payouts.filter((p) => p.route_key);
  if (!routed.length && !rows.runs.length) return { checked: 0, failures: [], carried: {} };
  const failures: RouteCheckFailure[] = [];
  const fundName = new Map(rows.funds.map((f) => [String(f.id), f.name || "A fund"]));
  const fundKind = new Map(rows.funds.map((f) => [String(f.id), f.kind ?? ""]));
  const acctName = (id: string | null) => {
    const a = rows.accounts.find((x) => x.id === id);
    return a ? `${a.bank_name || "Account"}${a.last4 ? ` ••${a.last4}` : ""}` : `account ${String(id ?? "").slice(0, 8)}`;
  };
  const name = (p: { id: string; stripe_payout_id?: string | null }) => `Payout ${p.stripe_payout_id || p.id.slice(0, 8)}`;

  // (a) Each routed payout.
  const keys = new Map<string, string[]>();
  for (const p of routed) {
    keys.set(String(p.route_key), [...(keys.get(String(p.route_key)) ?? []), p.id]);
    const lines = routeLinesOf(p.route_lines);
    const account = refId(p.payout_account);
    const off = routedPayoutClearing(p);
    if (off) failures.push({ message: `${name(p)}: its fund lines make ${usd(off.linesCents)}, it paid ${usd(off.paidCents)}`, payoutIds: [p.id] });
    if (!account) failures.push({ message: `${name(p)}: routed, but it names no payout account`, payoutIds: [p.id] });
    else if (String(p.route_key).split(":").at(-1) !== account) failures.push({ message: `${name(p)}: its route key names another account than ${acctName(account)}`, payoutIds: [p.id] });
    for (const l of lines) if (!fundName.has(l.fundId)) failures.push({ message: `${name(p)}: a line names a fund this community does not have`, payoutIds: [p.id] });
  }
  for (const [key, ids] of keys) if (ids.length > 1) failures.push({ message: `${ids.length} payouts share the route key ${key}`, payoutIds: ids });

  // (b) and (c) Each run against what it planned and what it sent.
  const byKey = new Map(routed.map((p) => [String(p.route_key), p]));
  const claimed = new Set<string>();
  const runs = [...rows.runs].filter((r) => r.status !== "dry").sort((a, b) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")));
  for (const run of runs) {
    const plan = planOf(run.plan);
    const routes: Array<{ accountId: string; cents: number; lines: Array<{ fundId: string; cents: number }> }> = Array.isArray(plan.routes) ? plan.routes : [];
    const planned = routes.reduce((s, r) => s + Math.trunc(Number(r.cents) || 0), 0);
    const available = Math.trunc(Number(run.available_cents) || 0);
    const label = `Run ${run.run_key || run.id.slice(0, 8)}`;
    if (planned > available) failures.push({ message: `${label}: planned ${usd(planned)}, Stripe had ${usd(available)} available`, payoutIds: [] });
    const sends: any[] = Array.isArray(plan.sends) ? plan.sends : [];
    // Not sent on purpose (the account had today's payout, or Operating waited on Stripe).
    const skipped = new Set(sends.filter((s) => s?.skipped).map((s) => String(s.route_key)));
    // Stripe refused it, or the run stopped: a payout may or may not exist (a later run recovers one).
    const refused = new Set(sends.filter((s) => s?.error).map((s) => String(s.route_key)));
    for (const r of routes) {
      const key = routeKey(rows.org.id, String(run.run_date ?? ""), r.accountId);
      const p = byKey.get(key);
      if (!p) {
        if (!skipped.has(key) && !refused.has(key) && run.status !== "planned") failures.push({ message: `${label}: planned ${usd(r.cents)} for ${acctName(r.accountId)}, but no payout was stored`, payoutIds: [] });
        continue;
      }
      if (skipped.has(key)) continue; // an earlier run's payout: that run claims it
      claimed.add(p.id);
      if (centsOf(p.amount) !== r.cents || !sameLines(routeLinesOf(p.route_lines), r.lines ?? [])) {
        failures.push({ message: `${name(p)}: ${usd(centsOf(p.amount))} sent, its run planned ${usd(r.cents)} for ${acctName(r.accountId)}`, payoutIds: [p.id] });
      }
    }
    // (c) Restricted first.
    const owed: Record<string, number> = plan.owedByFund ?? {};
    const opId = String(plan.operatingFundId ?? "");
    const accountOf = new Map<string, string | null>((Array.isArray(plan.map) ? plan.map : []).map((m: any) => [String(m.fund), m.account ? String(m.account) : null]));
    const active = new Set((Array.isArray(plan.accounts) ? plan.accounts : []).filter((a: any) => a.status === "active").map((a: any) => String(a.id)));
    const line = (fundId: string) => routes.reduce((s, r) => s + (r.lines ?? []).filter((l) => l.fundId === fundId).reduce((x, l) => x + l.cents, 0), 0);
    if (opId && line(opId) > 0) {
      const byAccount = new Map<string, { owed: number; got: number; accountOwed: number }>();
      for (const [fundId, cents] of Object.entries(owed)) {
        if (!RESTRICTED.has(fundKind.get(fundId) ?? "") || cents <= 0) continue;
        const acc = accountOf.get(fundId) ?? null;
        if (!acc || !active.has(acc)) continue;
        const cur = byAccount.get(acc) ?? { owed: 0, got: 0, accountOwed: Math.trunc(Number(plan.owedByAccount?.[acc]) || 0) };
        cur.owed += cents;
        cur.got += line(fundId);
        byAccount.set(acc, cur);
      }
      for (const [acc, v] of byAccount) {
        const want = Math.min(v.owed, v.accountOwed);
        if (want >= 100 && v.got < want) {
          failures.push({ message: `${label}: Operating was paid while ${acctName(acc)} got ${usd(v.got)} of the ${usd(want)} its restricted funds were owed`, payoutIds: [] });
        }
      }
    }
  }
  for (const p of routed) {
    if (!claimed.has(p.id) && runs.length) failures.push({ message: `${name(p)}: no run planned it`, payoutIds: [p.id] });
  }

  // (d) No fund sent more than it brought in.
  const lastRun = runs.at(-1);
  const stored = storedDebitsOf(lastRun?.plan);
  const base = {
    org: rows.org,
    funds: rows.funds as ReadonlyArray<Record<string, any>>,
    accounts: rows.accounts as ReadonlyArray<Record<string, any>>,
    payments: rows.payments,
    sent: routed,
    transfers: rows.transfers ?? [],
    stripeDebits: stored.debits,
    stripeRead: stored.read,
    now,
  };
  const now_ = routeRead({ ...base, allocations: rows.allocations });
  const collected = routeRead({
    ...base,
    allocations: rows.allocations.filter((a) => a.kind === "payment" || a.kind === "credit" || a.kind === "credit_applied"),
    sent: [],
    stripeDebits: [],
    stripeRead: new Set(rows.payments.map((p) => String(p.id))),
    transfers: [],
  });
  let carried: Record<string, number> = {};
  if (now_ && collected) {
    const inflow = planRoutes({ ...collected.input, availableCents: Number.POSITIVE_INFINITY }).owedByFund;
    const sentByFund = new Map<string, number>();
    const sentIds = new Map<string, string[]>();
    // Only this routed spell's payouts: an earlier spell's (routed → sweep → routed) paid that spell's
    // payments, which `collected` no longer counts (6.5).
    const fromMs = Date.parse(String(rows.org.fund_routing_from ?? ""));
    const thisSpell = (p: { date_created?: string | null }) => {
      const t = Date.parse(String(p.date_created ?? ""));
      return !Number.isFinite(fromMs) || !Number.isFinite(t) || t >= fromMs;
    };
    for (const p of routed) {
      if (NOT_SENT.has(String(p.status ?? "")) || !thisSpell(p)) continue;
      for (const l of routeLinesOf(p.route_lines)) {
        sentByFund.set(l.fundId, (sentByFund.get(l.fundId) ?? 0) + l.cents);
        sentIds.set(l.fundId, [...(sentIds.get(l.fundId) ?? []), p.id]);
      }
    }
    for (const [fundId, sent] of sentByFund) {
      const got = inflow[fundId] ?? 0;
      if (sent > got) failures.push({ message: `${fundName.get(fundId) ?? "A fund"}: routed payouts sent it ${usd(sent)}, its payments brought in ${usd(got)}`, payoutIds: sentIds.get(fundId) ?? [] });
    }
    carried = planRoutes({ ...now_.input, availableCents: Number.POSITIVE_INFINITY }).owedByAccount;
  }

  return { checked: routed.length + runs.length, failures, carried };
}
