/**
 * The payment states a seeded community shows (docs/plan-payments-easy.md 8.1):
 * a split dues schedule, assessments, autopay, a pay link, a bank payment on
 * its way, a returned one, a payment plan, and reserve money routed (or swept)
 * to its own account. One planner for the test community (./seed.ts) and the
 * public demo (../demo/seed.ts), so both pass the books check the same way.
 *
 * These are rows, not money: nothing here is charged or paid out at Stripe.
 * Every id is derived from the community and a key, so a second run finds what
 * the first wrote and adds nothing. Server-only (node:crypto).
 */
import { createHash } from "node:crypto";
import { autopayAuthorizationText, authorizationMethodLabel } from "../billing/autopay-authorization";
import { payCodeHash, payLinkCode } from "../billing/pay-link-token";
import { planChargeKey, planInstallments, planLines } from "../billing/payment-plan";
import { planOpenKey } from "../billing/payment-plan-run";
import { routeKey } from "../funds/routing";

export const STATES_NOTE = "Seeded payment state";

export interface StatePerson {
  member: string;
  unit: string | null;
  name: string;
}

export interface StateCard {
  customerId: string;
  paymentMethodId: string;
  brand: string;
  last4: string;
}

export interface PaymentStatesInput {
  orgId: string;
  orgName: string;
  /** Today in the community's zone, YYYY-MM-DD. */
  today: string;
  now: Date;
  /** `seed_pi_` or `demo_pi_`: never a real PaymentIntent's `pi_`. */
  intentPrefix: string;
  /** The community's connected account, stamped on the payments; null for the demo. */
  account: string | null;
  funds: { operating: string; reserve: string };
  people: Partial<Record<"autopay" | "payLink" | "pending" | "returned" | "plan" | "reserve", StatePerson>>;
  /** The saved method autopay runs on; null leaves autopay out. */
  card: StateCard | null;
  /** A key makes a pay link that opens; "inert" a row nothing opens (the demo); null leaves it out. */
  payLink: { key: Buffer } | "inert" | null;
  /** The reserve fund's payout account: a routed payout. "swept": a done move between funds. null: neither. */
  reserve: { accountId: string; last4: string | null } | "swept" | null;
  requestedBy: string | null;
}

export interface Fixture {
  collection: string;
  id: string;
  label: string;
  row: Record<string, unknown>;
}

/** A stable UUID for this community's `key`. */
export function fixtureId(orgId: string, key: string): string {
  const h = createHash("sha256").update(`${orgId}:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const plus = (date: string, days: number): string => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The split dues: $200 to Operating and $50 to Reserve from one schedule group, starting well ahead. */
export const SPLIT_DUES = [
  { key: "schedule:operating", title: "Monthly dues", amount: 200, fund: "operating" },
  { key: "schedule:reserve", title: "Reserve contribution", amount: 50, fund: "reserve" },
] as const;

export const SCHEDULE_START_DAYS = 75;

export function planPaymentStates(i: PaymentStatesInput): Fixture[] {
  const out: Fixture[] = [];
  const id = (key: string) => fixtureId(i.orgId, key);
  const add = (collection: string, key: string, label: string, row: Record<string, unknown>) => {
    out.push({ collection, id: id(key), label, row: { id: id(key), ...(collection === "hoa_member_units" ? {} : { organization: i.orgId }), ...row } });
    return id(key);
  };

  for (const s of SPLIT_DUES) {
    add("payment_schedules", s.key, `dues schedule: ${s.title} $${s.amount} (split dues)`, {
      status: "active", title: s.title, amount: s.amount, frequency: "monthly", cadence: "monthly",
      amount_source: "ownership_pct", split_method: "equal", co_owner_split: "ownership", audience: { all: true },
      generate_days_ahead: 14, start_date: plus(i.today, SCHEDULE_START_DAYS), next_payment_date: plus(i.today, SCHEDULE_START_DAYS),
      fund: i.funds[s.fund], schedule_group: id("schedule-group"),
    });
  }

  const charge = (key: string, p: StatePerson, title: string, amount: number, fund: string, due: string, extra: Record<string, unknown> = {}) =>
    add("payment_requests", key, `charge: ${title} · ${p.name} · $${amount}`, {
      member: p.member, unit: p.unit, title, request_type: "assessment", amount, amount_paid: 0, amount_remaining: amount,
      fund, due_date: due, status: "active", notes: STATES_NOTE, ...extra,
    });

  const payment = (key: string, p: StatePerson, chargeId: string, amount: number, label: string, extra: Record<string, unknown>) => {
    const pi = `${i.intentPrefix}${id(key).replace(/-/g, "").slice(0, 24)}`;
    add("payment_transactions", key, label, {
      member: p.member, unit: p.unit, payment_request: chargeId, amount, net_amount: amount, currency: "usd",
      stripe_payment_intent_id: pi, stripe_payment_method: "us_bank_account", notes: STATES_NOTE,
      // A test payment on the test community; the demo (which the books check reads as live) marks neither way.
      ...(i.account ? { livemode: false } : {}),
      metadata: { payment_request_id: chargeId, charge_ids: chargeId, ...(i.account ? { connect_account_id: i.account } : {}) },
      ...extra,
    });
    return pi;
  };

  const allocation = (key: string, p: StatePerson, txKey: string, chargeId: string, fund: string, kind: "payment" | "refund", amount: number, extra: Record<string, unknown> = {}) =>
    add("payment_allocations", key, `allocation: ${kind} $${amount}`, {
      member: p.member, transaction: id(txKey), payment_request: chargeId, fund, kind, amount, date: i.today, ...extra,
    });

  // A bank payment on its way: the charge stays open and nothing is booked (books rule 6).
  const pending = i.people.pending;
  if (pending) {
    const c = charge("charge:pending", pending, "Pool resurfacing assessment", 300, i.funds.operating, plus(i.today, 30));
    payment("tx:pending", pending, c, 300, `bank payment on its way · ${pending.name} · $300`, {
      status: "pending", pending_since: i.now.toISOString(), description: "Pool resurfacing assessment",
    });
  }

  // A bank payment returned after it landed: booked, taken back, the charge open again.
  const returned = i.people.returned;
  if (returned) {
    const c = charge("charge:returned", returned, "Gate repair assessment", 180, i.funds.operating, plus(i.today, 30));
    const pi = payment("tx:returned", returned, c, 180, `returned bank payment · ${returned.name} · $180`, {
      status: "failed", net_amount: 0, description: "Gate repair assessment",
    });
    allocation("alloc:returned", returned, "tx:returned", c, i.funds.operating, "payment", 180);
    allocation("alloc:returned-back", returned, "tx:returned", c, i.funds.operating, "refund", -180, { refund_ref: `fail:${pi}` });
  }

  const link = i.people.payLink;
  if (link && i.payLink) {
    charge("charge:paylink", link, "Elevator reserve assessment", 450, i.funds.reserve, plus(i.today, 30));
    const linkId = id("paylink");
    const key = i.payLink === "inert" ? null : i.payLink.key;
    add("pay_links", "paylink", `pay link · ${link.name}`, {
      member: link.member,
      code_hash: key ? payCodeHash(payLinkCode(linkId, key), key) : createHash("sha256").update(`inert:${linkId}`).digest("hex"),
      source: "email", expires_at: new Date(i.now.getTime() + 60 * 86_400_000).toISOString(), sent_count: 1,
    });
  }

  const auto = i.people.autopay;
  if (auto && i.card) {
    add("payment_methods", "method:autopay", `autopay: ${i.card.brand} ${i.card.last4} · ${auto.name}`, {
      member: auto.member, status: "active", type: "card", brand: i.card.brand, last4: i.card.last4,
      stripe_customer_id: i.card.customerId, stripe_payment_method_id: i.card.paymentMethodId,
      is_autopay: true, autopay_scope: "dues", autopay_authorized_at: i.now.toISOString(),
      autopay_authorization_text: autopayAuthorizationText({
        orgName: i.orgName, scope: "dues", methodLabel: authorizationMethodLabel({ type: "card", brand: i.card.brand, last4: i.card.last4 }),
      }),
    });
  }

  // A past-due charge moved into six monthly payments, as an approved plan leaves it (spec-payment-plans §3).
  const planner = i.people.plan;
  if (planner?.unit) {
    const planId = id("plan");
    const covered = charge("charge:planned", planner, "Garage repair assessment", 600, i.funds.operating, plus(i.today, -40), {
      status: "canceled", metadata: { plan: planId },
    });
    const schedule = planInstallments({ totalCents: 60_000, count: 6, firstDue: plus(i.today, 20) });
    if ("refused" in schedule) throw new Error(schedule.refused);
    const lines = planLines({
      covered: [{ id: covered, member: planner.member, status: "active", request_type: "assessment", fund: i.funds.operating, amount: 600, amount_remaining: 600, due_date: plus(i.today, -40) }],
      installments: schedule.installments,
    });
    add("payment_plans", "plan", `payment plan: $600 in 6 payments · ${planner.name}`, {
      member: planner.member, member_name: planner.name, unit: planner.unit, status: "active",
      open_key: planOpenKey(i.orgId, planner.member, planner.unit), total_cents: 60_000, installments: schedule.installments,
      covered: [covered], moved: [{ charge: covered, fund: i.funds.operating, request_type: "assessment", cents: 60_000, amount_before: 600 }],
      autopay: false, requested_by: i.requestedBy, approved_at: i.now.toISOString(),
    });
    for (const l of lines) {
      charge(`charge:plan:${l.n}:${l.k}`, planner, `Payment plan ${l.n} of ${schedule.installments.length}`, l.cents / 100, i.funds.operating, schedule.installments[l.n - 1]!.due, {
        source: "plan", source_id: planId, dedupe_key: planChargeKey(planId, l.n, l.k),
        metadata: { plan_line: { n: l.n, of: schedule.installments.length, k: l.k, from: l.from, cents: l.cents } },
      });
    }
  }

  // Reserve money: the board's contribution, or a payment routed to the reserve account.
  if (i.reserve === "swept") {
    add("fund_transfers", "transfer:sweep", "reserve contribution: $400 Operating to Reserve", {
      from_fund: i.funds.operating, to_fund: i.funds.reserve, amount: 400, reason: "Board contribution to reserves", kind: "fund_move", status: "done", date: i.today, source: "manual",
    });
  } else if (i.reserve && i.people.reserve && i.account) {
    const p = i.people.reserve;
    const acct = i.reserve;
    const c = charge("charge:routed", p, "Reserve study assessment", 400, i.funds.reserve, plus(i.today, 10), {
      status: "paid", amount_paid: 400, amount_remaining: 0, paid_at: i.now.toISOString(),
    });
    const key = routeKey(i.orgId, i.today, acct.accountId);
    const lines = [{ fundId: i.funds.reserve, cents: 40_000 }];
    add("route_runs", "run", "payout run: $400 to the reserve account", {
      run_date: i.today, run_key: `${i.orgId}:${i.today}:seed`, available_cents: 40_000, status: "sent", problems: [],
      plan: { routes: [{ accountId: acct.accountId, cents: 40_000, lines }], carried: [], held: [], unmapped: [], sweepItems: [], notOurs: 0 },
    });
    add("stripe_payouts", "payout", "routed payout: $400 reserve", {
      stripe_payout_id: `po_seed_${id("payout").replace(/-/g, "").slice(0, 24)}`, stripe_account: i.account, amount: 400, status: "paid",
      arrival_date: i.today, automatic: false, livemode: false, payout_account: acct.accountId, route_key: key,
      route_lines: [{ fund: i.funds.reserve, cents: 40_000 }], destination_last4: acct.last4,
    });
    payment("tx:routed", p, c, 400, `reserve payment by bank · ${p.name} · $400`, {
      status: "succeeded", available_on: i.today, convenience_fee: 0, platform_fee: 0, stripe_fee: 0, description: "Reserve study assessment", payout: id("payout"),
    });
    allocation("alloc:routed", p, "tx:routed", c, i.funds.reserve, "payment", 400);
  }

  return out;
}

export interface FixtureIO {
  read: (collection: string, filter: Record<string, unknown>, fields: string) => Promise<any[]>;
  write: (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => Promise<unknown>;
}

/** An open fixture charge this close to due is rewritten, so a demo left running never turns late. */
export const STALE_DAYS = 3;

/**
 * Create the fixtures that are missing. With `refresh` (the demo, which is
 * never reset to empty), a set whose open charges are about to fall due is
 * cleared, late fees on it included, and written again with new dates, and the
 * schedules' start is moved ahead.
 */
export async function writePaymentStates(io: FixtureIO, fixtures: readonly Fixture[], opts: { today: string; refresh?: boolean }): Promise<{ created: number }> {
  const byCollection = new Map<string, Fixture[]>();
  for (const f of fixtures) byCollection.set(f.collection, [...(byCollection.get(f.collection) ?? []), f]);
  const have = new Map<string, any>();
  for (const [collection, list] of byCollection) {
    const fields = collection === "payment_requests" ? "id,status,due_date" : collection === "payment_schedules" ? "id,start_date" : "id";
    for (const row of await io.read(collection, { id: { _in: list.map((f) => f.id) } }, fields)) have.set(String(row.id), row);
  }

  if (opts.refresh) {
    const soon = plus(opts.today, STALE_DAYS);
    const stale = (byCollection.get("payment_requests") ?? []).some((f) => {
      const row = have.get(f.id);
      return row && row.status !== "paid" && row.status !== "canceled" && f.row.status === "active" && String(row.due_date ?? "").slice(0, 10) < soon;
    });
    if (stale) {
      const chargeIds = (byCollection.get("payment_requests") ?? []).map((f) => f.id);
      const fees = (await io.read("payment_requests", { source_id: { _in: chargeIds }, request_type: { _in: ["late_fee", "interest"] } }, "id")).map((r) => String(r.id));
      if (fees.length) await io.write(`clear ${fees.length} late fees on the seeded charges`, "DELETE", "/items/payment_requests", fees);
      // Children first: the fixtures are planned parents first.
      for (const [collection, list] of [...byCollection].filter(([c]) => c !== "payment_schedules").reverse()) {
        const ids = list.map((f) => f.id).filter((id) => have.has(id));
        if (!ids.length) continue;
        await io.write(`refresh: clear ${ids.length} ${collection}`, "DELETE", `/items/${collection}`, ids);
        for (const id of ids) have.delete(id);
      }
    }
    for (const f of byCollection.get("payment_schedules") ?? []) {
      const row = have.get(f.id);
      if (row && String(row.start_date ?? "").slice(0, 10) < plus(opts.today, 30)) {
        await io.write(`dues schedule ${f.row.title}: move its start ahead`, "PATCH", `/items/payment_schedules/${f.id}`, {
          start_date: f.row.start_date, next_payment_date: f.row.next_payment_date,
        });
      }
    }
  }

  let created = 0;
  for (const f of fixtures) {
    if (have.has(f.id)) continue;
    await io.write(f.label, "POST", `/items/${f.collection}`, f.row);
    created++;
  }
  return { created };
}
