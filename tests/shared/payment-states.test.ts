/**
 * The seeded payment states (docs/plan-payments-easy.md 8.1): both seeds plan
 * them here, so what is asserted is that each state exists, the books check
 * accepts them, and a second write adds nothing.
 */
import { describe, expect, it } from "vitest";
import { checkBooks, booksRowsFrom } from "../../core/shared/money/books-check";
import { fixtureId, planPaymentStates, writePaymentStates, type Fixture, type FixtureIO, type PaymentStatesInput } from "../../core/shared/test-community/payment-states";

const NOW = new Date("2026-12-14T15:00:00Z");
const TODAY = "2026-12-14";
const person = (k: string) => ({ member: `m-${k}`, unit: `u-${k}`, name: k });

const base: PaymentStatesInput = {
  orgId: "org-1",
  orgName: "Payments Test HOA",
  today: TODAY,
  now: NOW,
  intentPrefix: "seed_pi_",
  account: "acct_test",
  funds: { operating: "f-op", reserve: "f-res" },
  people: { autopay: person("a"), payLink: person("b"), pending: person("c"), returned: person("d"), plan: person("e"), reserve: person("f") },
  card: { customerId: "cus_1", paymentMethodId: "pm_1", brand: "visa", last4: "4242" },
  payLink: { key: Buffer.alloc(32, 1) },
  reserve: { accountId: "pa-res", last4: "6789" },
  requestedBy: null,
};

const demo: PaymentStatesInput = { ...base, intentPrefix: "demo_pi_", account: null, payLink: "inert", reserve: null, people: { ...base.people, reserve: undefined } };

const rowsOf = (list: Fixture[], collection: string) => list.filter((f) => f.collection === collection).map((f) => ({ date_created: NOW.toISOString(), ...f.row }) as Record<string, any>);

const books = (list: Fixture[], input: PaymentStatesInput, mode: "live" | "test") =>
  checkBooks(
    booksRowsFrom({
      org: [{ id: input.orgId, timezone: "America/New_York", stripe_connect_account_id: input.account, fund_routing: input.account ? "routed" : null, fund_routing_from: input.account ? `${TODAY}T00:00:00.000Z` : null }],
      charges: rowsOf(list, "payment_requests"),
      transactions: rowsOf(list, "payment_transactions"),
      allocations: rowsOf(list, "payment_allocations"),
      funds: [
        { id: "f-op", name: "Operating", kind: "operating", status: "active", opening_balance: 5000, opening_balance_date: "2026-10-15" },
        { id: "f-res", name: "Reserve", kind: "reserve", status: "active", opening_balance: 12000, opening_balance_date: "2026-10-15", payout_account: input.account ? "pa-res" : null },
      ],
      transfers: rowsOf(list, "fund_transfers"),
      payouts: rowsOf(list, "stripe_payouts"),
      payoutAccounts: [{ id: "pa-res", is_default: false, status: "active" }],
      routeRuns: rowsOf(list, "route_runs"),
      payLinks: rowsOf(list, "pay_links"),
      plans: rowsOf(list, "payment_plans"),
    }),
    { mode, now: NOW },
  );

const failing = (r: ReturnType<typeof checkBooks>) => r.rules.filter((x) => !x.ok).flatMap((x) => x.failures.map((f) => `${x.rule}: ${f.message}`));

describe("planPaymentStates", () => {
  it("has one of each state, and the books balance with a routed reserve payout", () => {
    const list = planPaymentStates(base);
    const txs = rowsOf(list, "payment_transactions");
    expect(txs.map((t) => t.status).sort()).toEqual(["failed", "pending", "succeeded"]);
    expect(rowsOf(list, "payment_schedules").map((s) => [s.amount, s.fund])).toEqual([[200, "f-op"], [50, "f-res"]]);
    expect(rowsOf(list, "payment_methods")[0]).toMatchObject({ is_autopay: true, autopay_scope: "dues" });
    expect(rowsOf(list, "pay_links")).toHaveLength(1);
    expect(rowsOf(list, "payment_plans")[0]).toMatchObject({ status: "active", total_cents: 60_000 });
    expect(rowsOf(list, "stripe_payouts")[0]).toMatchObject({ amount: 400, payout_account: "pa-res" });
    expect(rowsOf(list, "payment_requests").every((c) => c.request_type === "assessment" && c.unit)).toBe(true);

    const result = books(list, base, "test");
    expect(failing(result)).toEqual([]);
    for (const rule of [2, 17, 25, 26]) expect(result.rules.find((r) => r.rule === rule)!.checked).toBeGreaterThan(0);
  });

  it("balances for the demo too, read as a live community", () => {
    const list = planPaymentStates(demo);
    expect(rowsOf(list, "payment_transactions").every((t) => !("livemode" in t))).toBe(true);
    expect(failing(books(list, demo, "live"))).toEqual([]);
  });

  it("moves the reserve amount between funds where nothing is routed", () => {
    const input: PaymentStatesInput = { ...base, reserve: "swept" };
    const list = planPaymentStates(input);
    expect(rowsOf(list, "fund_transfers")[0]).toMatchObject({ from_fund: "f-op", to_fund: "f-res", amount: 400, status: "done", kind: "fund_move" });
    expect(rowsOf(list, "stripe_payouts")).toEqual([]);
    expect(failing(books(list, input, "test"))).toEqual([]);
  });

  it("leaves out autopay without a card and the link without a key", () => {
    const list = planPaymentStates({ ...base, card: null, payLink: null });
    expect(rowsOf(list, "payment_methods")).toEqual([]);
    expect(rowsOf(list, "pay_links")).toEqual([]);
  });

  it("derives ids from the community, so they differ between communities and hold between runs", () => {
    expect(fixtureId("org-1", "plan")).toBe(fixtureId("org-1", "plan"));
    expect(fixtureId("org-1", "plan")).not.toBe(fixtureId("org-2", "plan"));
    expect(fixtureId("org-1", "plan")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("writePaymentStates", () => {
  const store = () => {
    const tables = new Map<string, Map<string, Record<string, any>>>();
    const writes: string[] = [];
    const table = (c: string) => tables.get(c) ?? tables.set(c, new Map()).get(c)!;
    const io: FixtureIO = {
      read: async (collection, filter: any) => {
        const rows = [...table(collection).values()];
        if (filter.id) return rows.filter((r) => filter.id._in.includes(r.id));
        return rows.filter((r) => filter.source_id._in.includes(r.source_id) && filter.request_type._in.includes(r.request_type));
      },
      write: async (_label, method, endpoint, body: any) => {
        const [, , collection, id] = endpoint.split("/");
        writes.push(`${method} ${collection}`);
        if (method === "POST") table(collection!).set(body.id, { ...body });
        if (method === "PATCH") Object.assign(table(collection!).get(id!)!, body);
        if (method === "DELETE") for (const x of body as string[]) table(collection!).delete(x);
      },
    };
    return { io, table, writes };
  };

  it("writes everything once", async () => {
    const s = store();
    const list = planPaymentStates(base);
    expect(await writePaymentStates(s.io, list, { today: TODAY })).toEqual({ created: list.length });
    s.writes.length = 0;
    expect(await writePaymentStates(s.io, list, { today: TODAY, refresh: true })).toEqual({ created: 0 });
    expect(s.writes).toEqual([]);
  });

  it("with refresh, rewrites charges about to fall due, their late fees too, and moves the schedules ahead", async () => {
    const s = store();
    await writePaymentStates(s.io, planPaymentStates(demo), { today: TODAY });
    const pending = fixtureId("org-1", "charge:pending");
    s.table("payment_requests").set("fee", { id: "fee", source_id: pending, request_type: "late_fee" });
    const later = "2027-03-01";
    s.writes.length = 0;
    const list = planPaymentStates({ ...demo, today: later, now: new Date(`${later}T15:00:00Z`) });
    const { created } = await writePaymentStates(s.io, list, { today: later, refresh: true });
    expect(created).toBeGreaterThan(0);
    expect(s.table("payment_requests").has("fee")).toBe(false);
    expect(s.table("payment_requests").get(pending)!.due_date).toBe("2027-03-31");
    const schedule = s.table("payment_schedules").get(fixtureId("org-1", "schedule:operating"))!;
    expect(schedule.start_date).toBe("2027-05-15");
    // Children go before the rows they point at.
    const deletes = s.writes.filter((w) => w.startsWith("DELETE"));
    expect(deletes.indexOf("DELETE payment_allocations")).toBeLessThan(deletes.lastIndexOf("DELETE payment_requests"));
  });
});
