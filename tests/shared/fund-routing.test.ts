import { describe, expect, it } from "vitest";
import {
  MIN_PAYOUT_CENTS,
  planRoutes,
  routeDay,
  routeKey,
  type PlanRoutesInput,
  type RouteAccount,
  type RouteAlloc,
  type RouteFund,
  type RoutePayment,
  type RoutePlan,
} from "#core/shared/funds/routing";

const OP = "fund-op";
const RES = "fund-res";
const ROOF = "fund-roof";
const OTHER = "fund-other";
const CHK = "acct-checking"; // Operating ••4321, Stripe's default
const SAV = "acct-savings"; // Reserve savings ••6789

const funds = (over: Partial<Record<string, Partial<RouteFund>>> = {}): RouteFund[] => [
  { id: OP, kind: "operating", status: "active", payoutAccountId: CHK, ...over[OP] },
  { id: RES, kind: "reserve", status: "active", payoutAccountId: SAV, ...over[RES] },
];
const accounts = (over: Partial<Record<string, Partial<RouteAccount>>> = {}): RouteAccount[] => [
  { id: CHK, isDefault: true, status: "active", ...over[CHK] },
  { id: SAV, isDefault: false, status: "active", ...over[SAV] },
];

/** One owner payment: allocations per fund in cents, owner-paid fee, Stripe and platform fees. */
function payment(
  id: string,
  split: Record<string, number>,
  opts: { availableOn?: string | null; conv?: number; stripe?: number; platform?: number } = {},
): { payment: RoutePayment; allocations: RouteAlloc[] } {
  return {
    payment: {
      id,
      availableOn: opts.availableOn === undefined ? "2026-12-08" : opts.availableOn,
      convenienceFeeCents: opts.conv ?? 0,
      stripeFeeCents: opts.stripe ?? 0,
      platformFeeCents: opts.platform ?? 0,
    },
    allocations: Object.entries(split).map(([fundId, cents]) => ({ paymentId: id, fundId, kind: "payment", cents, date: "2026-12-02" })),
  };
}

function input(ps: Array<ReturnType<typeof payment>>, over: Partial<PlanRoutesInput> = {}): PlanRoutesInput {
  return {
    operatingFundId: OP,
    funds: funds(),
    accounts: accounts(),
    payments: ps.map((p) => p.payment),
    allocations: ps.flatMap((p) => p.allocations),
    otherDebits: [],
    sent: [],
    availableCents: 0,
    today: "2026-12-08",
    ...over,
  };
}

const total = (plan: RoutePlan) => plan.routes.reduce((s, r) => s + r.cents, 0);
const routeTo = (plan: RoutePlan, acc: string) => plan.routes.find((r) => r.accountId === acc);
const lineOf = (plan: RoutePlan, acc: string, fund: string) => routeTo(plan, acc)?.lines.find((l) => l.fundId === fund)?.cents;

/** §4.5: twelve homes, $533.33 (Op $426.66, Res $106.67), $3.00 owner fee, Stripe $4.29, platform $0.98. */
const lenox = () =>
  Array.from({ length: 12 }, (_, i) => payment(`pay-${i + 1}`, { [OP]: 42666, [RES]: 10667 }, { conv: 300, stripe: 429, platform: 98 }));

/** Turn a plan's routes into `sent` rows, as 6.2b stores them. */
const asSent = (plan: RoutePlan, status = "pending") => plan.routes.map((r) => ({ accountId: r.accountId, lines: r.lines, status }));

describe("planRoutes — §4.5 example (1033 Lenox, one month)", () => {
  it("pays Reserve $1,280.04 first and Operating $5,092.68: $6,372.72 = available", () => {
    const plan = planRoutes(input(lenox(), { availableCents: 637272 }));
    expect(plan.routes).toEqual([
      { accountId: SAV, cents: 128004, lines: [{ fundId: RES, cents: 128004 }] },
      { accountId: CHK, cents: 509268, lines: [{ fundId: OP, cents: 509268 }] },
    ]);
    expect(total(plan)).toBe(637272);
    expect(plan.owedByFund).toEqual({ [OP]: 509268, [RES]: 128004 });
    expect(plan.notOurs).toBe(0);
    expect(plan.carried).toEqual([]);
    expect(plan.unmapped).toEqual([]);
    expect(plan.problems).toEqual([]);
  });
});

describe("planRoutes — rules", () => {
  it("counts only payments available on the community's day", () => {
    const ps = [payment("a", { [RES]: 10000 }), payment("b", { [RES]: 20000 }, { availableOn: "2026-12-09" }), payment("c", { [RES]: 5000 }, { availableOn: null })];
    const plan = planRoutes(input(ps, { availableCents: 35000 }));
    expect(plan.routes).toEqual([{ accountId: SAV, cents: 10000, lines: [{ fundId: RES, cents: 10000 }] }]);
    expect(plan.notOurs).toBe(25000);
  });

  it("a refund after the payout makes the fund negative, carried, and nets against the next day's collections", () => {
    const day1 = planRoutes(input([payment("a", { [OP]: 42666, [RES]: 10667 })], { availableCents: 53333 }));
    expect(total(day1)).toBe(53333);
    const sent = asSent(day1, "paid");
    const refund: RouteAlloc[] = [
      { paymentId: "a", fundId: OP, kind: "refund", cents: -42666, date: "2026-12-09" },
      { paymentId: "a", fundId: RES, kind: "refund", cents: -10667, date: "2026-12-09" },
    ];
    // Day 2: the refund leaves an empty balance; nothing new is available.
    const day2 = planRoutes({ ...input([payment("a", { [OP]: 42666, [RES]: 10667 })], { availableCents: 0, today: "2026-12-09", sent }), allocations: [...input([payment("a", { [OP]: 42666, [RES]: 10667 })]).allocations, ...refund] });
    expect(day2.routes).toEqual([]);
    expect(day2.carried).toEqual(expect.arrayContaining([
      { accountId: SAV, cents: -10667, reason: "negative" },
      { accountId: CHK, cents: -42666, reason: "negative" },
    ]));
    expect(day2.sweepItems).toEqual([]); // Reserve is open: it nets, it is not moved back
    // Day 3: two more payments become available; Reserve's share nets the refund.
    const later = [payment("b", { [OP]: 42666, [RES]: 10667 }, { availableOn: "2026-12-10" }), payment("c", { [OP]: 42666, [RES]: 10667 }, { availableOn: "2026-12-10" })];
    const all = [payment("a", { [OP]: 42666, [RES]: 10667 }), ...later];
    const day3 = planRoutes({ ...input(all, { availableCents: 53333, today: "2026-12-10", sent }), allocations: [...all.flatMap((p) => p.allocations), ...refund] });
    expect(day3.routes).toEqual([
      { accountId: SAV, cents: 10667, lines: [{ fundId: RES, cents: 10667 }] },
      { accountId: CHK, cents: 42666, lines: [{ fundId: OP, cents: 42666 }] },
    ]);
    expect(total(day3)).toBe(53333);
  });

  it("a return in a closed fund with no next collections becomes a sweep item to Operating", () => {
    const f = [...funds(), { id: ROOF, kind: "special_assessment", status: "closed", payoutAccountId: SAV }];
    const pay = payment("a", { [ROOF]: 50000 });
    const day1 = planRoutes(input([pay], { funds: f, availableCents: 50000 }));
    expect(day1.routes).toEqual([{ accountId: SAV, cents: 50000, lines: [{ fundId: ROOF, cents: 50000 }] }]);
    const ret: RouteAlloc = { paymentId: "a", fundId: ROOF, kind: "return", cents: -50000, date: "2026-12-20" };
    const plan = planRoutes({ ...input([pay], { funds: f, availableCents: 0, today: "2026-12-21", sent: asSent(day1, "paid") }), allocations: [...pay.allocations, ret] });
    expect(plan.routes).toEqual([]);
    expect(plan.carried).toEqual([{ accountId: SAV, cents: -50000, reason: "negative" }]);
    expect(plan.sweepItems).toEqual([{ fromFundId: ROOF, toFundId: OP, cents: 50000, reason: "returned_payment" }]);
    expect(plan.problems).toContainEqual({ code: "returned_no_next_collections", fundId: ROOF, cents: 50000 });
  });

  it("a board's done sweep move settles the closed fund and Operating", () => {
    const f = [...funds(), { id: ROOF, kind: "special_assessment", status: "closed", payoutAccountId: SAV }];
    const pay = payment("a", { [ROOF]: 50000 });
    const sent = [{ accountId: SAV, lines: [{ fundId: ROOF, cents: 50000 }], status: "paid" }];
    const ret: RouteAlloc = { paymentId: "a", fundId: ROOF, kind: "return", cents: -50000, date: "2026-12-20" };
    const plan = planRoutes({
      ...input([pay], { funds: f, availableCents: 0, today: "2026-12-23", sent }),
      allocations: [...pay.allocations, ret],
      // Stripe took the return from the default account (the balance was empty): Operating is owed it back…
      otherDebits: [{ kind: "adjustment", cents: -50000, date: "2026-12-20" }],
      // …and the board moved it from the savings account to Operating's bank.
      bankMoves: [{ fromFundId: ROOF, toFundId: OP, cents: 50000, date: "2026-12-22" }],
    });
    expect(plan.owedByFund[ROOF]).toBe(0);
    expect(plan.owedByFund[OP]).toBe(0);
    expect(plan.sweepItems).toEqual([]);
  });

  it("a closed fund keeps its account until it is owed nothing", () => {
    const f = [...funds(), { id: ROOF, kind: "special_assessment", status: "closed", payoutAccountId: SAV }];
    const plan = planRoutes(input([payment("a", { [ROOF]: 25000, [OP]: 1000 })], { funds: f, availableCents: 26000 }));
    expect(routeTo(plan, SAV)).toEqual({ accountId: SAV, cents: 25000, lines: [{ fundId: ROOF, cents: 25000 }] });
    expect(plan.unmapped).toEqual([]);
    const next = planRoutes(input([payment("a", { [ROOF]: 25000, [OP]: 1000 })], { funds: f, availableCents: 0, sent: asSent(plan) }));
    expect(next.routes).toEqual([]);
    expect(next.owedByFund[ROOF]).toBe(0);
    // Closed, owed nothing, and its account removed: not reported.
    const gone = planRoutes(input([payment("a", { [ROOF]: 25000, [OP]: 1000 })], { funds: f.map((x) => (x.id === ROOF ? { ...x, payoutAccountId: null } : x)), availableCents: 0, sent: asSent(plan) }));
    expect(gone.unmapped).toEqual([]);
  });

  it("an unmapped fund goes with the default account and is reported", () => {
    const f = [...funds(), { id: ROOF, kind: "special_assessment", status: "active", payoutAccountId: null }];
    const plan = planRoutes(input([payment("a", { [OP]: 40000, [RES]: 10000, [ROOF]: 5000 })], { funds: f, availableCents: 55000 }));
    expect(plan.unmapped).toEqual([ROOF]);
    expect(plan.problems).toContainEqual({ code: "unmapped_fund", fundId: ROOF });
    expect(routeTo(plan, CHK)?.cents).toBe(45000);
    expect(lineOf(plan, CHK, ROOF)).toBe(5000);
    expect(lineOf(plan, CHK, OP)).toBe(40000);
    expect(routeTo(plan, SAV)?.cents).toBe(10000);
  });

  it("an active fund with no account is reported even before it has money; Operating never is", () => {
    const f = [{ id: OP, kind: "operating", status: "active", payoutAccountId: null }, { id: OTHER, kind: "other", status: "active", payoutAccountId: null }];
    const plan = planRoutes(input([], { funds: f, availableCents: 0 }));
    expect(plan.unmapped).toEqual([OTHER]);
  });

  it("a short balance pays restricted funds first, Operating last", () => {
    const f = [...funds(), { id: OTHER, kind: "other", status: "active", payoutAccountId: "acct-other" }];
    const a = [...accounts(), { id: "acct-other", isDefault: false, status: "active" }];
    const plan = planRoutes(input([payment("a", { [OP]: 50000, [RES]: 20000, [OTHER]: 10000 })], { funds: f, accounts: a, availableCents: 25000 }));
    expect(plan.routes).toEqual([
      { accountId: SAV, cents: 20000, lines: [{ fundId: RES, cents: 20000 }] },
      { accountId: "acct-other", cents: 5000, lines: [{ fundId: OTHER, cents: 5000 }] },
    ]);
    expect(total(plan)).toBe(25000);
    expect(plan.problems).toContainEqual({ code: "short_balance", owedCents: 80000, availableCents: 25000 });
    expect(plan.notOurs).toBe(0);
  });

  it("restricted first holds when Reserve shares the default account with Operating", () => {
    const f = funds({ [RES]: { payoutAccountId: null } });
    const plan = planRoutes(input([payment("a", { [OP]: 50000, [RES]: 20000 })], { funds: f, availableCents: 30000 }));
    expect(plan.routes).toEqual([{ accountId: CHK, cents: 30000, lines: [{ fundId: RES, cents: 20000 }, { fundId: OP, cents: 10000 }] }]);
  });

  it("a route under $1.00 is not sent: carried, and its money is not given to another account", () => {
    const plan = planRoutes(input([payment("a", { [OP]: 10000, [RES]: 99 })], { availableCents: 10099 }));
    expect(plan.routes).toEqual([{ accountId: CHK, cents: 10000, lines: [{ fundId: OP, cents: 10000 }] }]);
    expect(plan.carried).toEqual([{ accountId: SAV, cents: 99, reason: "under_minimum" }]);
    expect(MIN_PAYOUT_CENTS).toBe(100);
    // Short: the last 50 cents for Operating wait too.
    const short = planRoutes(input([payment("a", { [OP]: 10000, [RES]: 20000 })], { availableCents: 20050 }));
    expect(short.routes).toEqual([{ accountId: SAV, cents: 20000, lines: [{ fundId: RES, cents: 20000 }] }]);
    expect(short.carried).toEqual([{ accountId: CHK, cents: 50, reason: "under_minimum" }]);
  });

  it("an absorbed fee makes Operating's owed smaller; Reserve gets its allocation at full value", () => {
    const owner = planRoutes(input([payment("a", { [OP]: 42666, [RES]: 10667 }, { conv: 300, stripe: 429, platform: 98 })], { availableCents: 53106 }));
    const absorbed = planRoutes(input([payment("a", { [OP]: 42666, [RES]: 10667 }, { conv: 0, stripe: 427, platform: 98 })], { availableCents: 52808 }));
    expect(owner.owedByFund).toEqual({ [OP]: 42666 + 300 - 429 - 98, [RES]: 10667 });
    expect(absorbed.owedByFund).toEqual({ [OP]: 42666 - 427 - 98, [RES]: 10667 });
    expect(absorbed.owedByFund[OP]).toBeLessThan(42666);
    expect(total(absorbed)).toBe(52808);
  });

  it("dispute fees and adjustments come out of Operating, on their date", () => {
    const plan = planRoutes(input([payment("a", { [OP]: 10000, [RES]: 5000 })], {
      availableCents: 13500,
      otherDebits: [
        { kind: "dispute_fee", cents: 1500, date: "2026-12-07" },
        { kind: "adjustment", cents: 900, date: "2026-12-09" }, // tomorrow: not yet
      ],
    }));
    expect(plan.owedByFund).toEqual({ [OP]: 8500, [RES]: 5000 });
  });

  it("a held credit applied to a Reserve charge moves −Operating / +Reserve", () => {
    // An overpayment: $100 of credit sits in Operating, then is applied to a Reserve charge.
    const pay = payment("a", { [OP]: 20000 });
    pay.allocations.push({ paymentId: "a", fundId: OP, kind: "credit", cents: 10000, date: "2026-12-02" });
    const before = planRoutes(input([pay], { availableCents: 30000, today: "2026-12-08" }));
    expect(before.owedByFund).toEqual({ [OP]: 30000, [RES]: 0 });
    const applied: RouteAlloc[] = [
      { paymentId: "a", fundId: RES, kind: "credit_applied", cents: 10000, date: "2026-12-08" },
      { paymentId: "a", fundId: OP, kind: "credit_applied", cents: -10000, date: "2026-12-08" },
    ];
    const after = planRoutes({ ...input([pay], { availableCents: 30000 }), allocations: [...pay.allocations, ...applied] });
    expect(after.owedByFund).toEqual({ [OP]: 20000, [RES]: 10000 });
    expect(routeTo(after, SAV)?.cents).toBe(10000);
    expect(routeTo(after, CHK)?.cents).toBe(20000);
  });

  it("a failed payout is counted again", () => {
    const ps = lenox();
    const day1 = planRoutes(input(ps, { availableCents: 637272 }));
    const sent = day1.routes.map((r) => ({ accountId: r.accountId, lines: r.lines, status: r.accountId === SAV ? "failed" : "paid" }));
    const day2 = planRoutes(input(ps, { availableCents: 128004, today: "2026-12-09", sent }));
    expect(day2.routes).toEqual([{ accountId: SAV, cents: 128004, lines: [{ fundId: RES, cents: 128004 }] }]);
    // A canceled one too.
    const canceled = planRoutes(input(ps, { availableCents: 128004, today: "2026-12-09", sent: sent.map((s) => (s.accountId === SAV ? { ...s, status: "canceled" } : s)) }));
    expect(canceled.routes).toEqual(day2.routes);
  });

  it("a failing account receives nothing; its money stays in the balance and still ranks first", () => {
    const plan = planRoutes(input(lenox(), { accounts: accounts({ [SAV]: { status: "failing" } }), availableCents: 200000 }));
    expect(routeTo(plan, SAV)).toBeUndefined();
    expect(plan.held).toEqual([{ accountId: SAV, cents: 128004, reason: "failing" }]);
    expect(plan.routes).toEqual([{ accountId: CHK, cents: 71996, lines: [{ fundId: OP, cents: 71996 }] }]);
    expect(plan.problems).toContainEqual({ code: "account_failing", accountId: SAV, cents: 128004 });
  });

  it("with no default account, unmapped money is held, never sent elsewhere", () => {
    const plan = planRoutes(input([payment("a", { [OP]: 10000, [RES]: 5000 })], { accounts: accounts({ [CHK]: { isDefault: false } }), funds: funds({ [OP]: { payoutAccountId: null } }), availableCents: 15000 }));
    expect(plan.routes).toEqual([{ accountId: SAV, cents: 5000, lines: [{ fundId: RES, cents: 5000 }] }]);
    expect(plan.held).toEqual([{ accountId: null, cents: 10000, reason: "no_default_account" }]);
    expect(plan.problems).toContainEqual({ code: "no_default_account", cents: 10000 });
  });

  it("notOurs is the balance beyond what is owed: shown, never paid", () => {
    const plan = planRoutes(input(lenox(), { availableCents: 637272 + 50000 }));
    expect(total(plan)).toBe(637272);
    expect(plan.notOurs).toBe(50000);
  });

  it("a rerun on the same day plans only what is left", () => {
    const ps = lenox();
    // Morning: only $2,000.00 was available.
    const first = planRoutes(input(ps, { availableCents: 200000 }));
    expect(first.routes).toEqual([
      { accountId: SAV, cents: 128004, lines: [{ fundId: RES, cents: 128004 }] },
      { accountId: CHK, cents: 71996, lines: [{ fundId: OP, cents: 71996 }] },
    ]);
    // Rerun: those payouts are in `sent` (pending), the rest of the money is now available.
    const rerun = planRoutes(input(ps, { availableCents: 637272 - 200000, sent: asSent(first) }));
    expect(rerun.routes).toEqual([{ accountId: CHK, cents: 437272, lines: [{ fundId: OP, cents: 437272 }] }]);
    // A third run sends nothing.
    const third = planRoutes(input(ps, { availableCents: 0, sent: [...asSent(first), ...asSent(rerun)] }));
    expect(third.routes).toEqual([]);
    expect(third.owedByFund).toEqual({ [OP]: 0, [RES]: 0 });
  });

  it("a negative fund nets inside its account, absorbed by Operating before Reserve", () => {
    // Operating's fees exceed its dues (absorbed fees on a Reserve-only payment) on a shared account.
    const f = funds({ [RES]: { payoutAccountId: null } });
    const plan = planRoutes(input([payment("a", { [RES]: 10000 }, { stripe: 300, platform: 100 })], { funds: f, availableCents: 9600 }));
    expect(plan.routes).toEqual([{ accountId: CHK, cents: 9600, lines: [{ fundId: RES, cents: 10000 }, { fundId: OP, cents: -400 }] }]);
  });

  it("books rule 25 can ask what is owed with an unlimited balance", () => {
    const plan = planRoutes(input(lenox(), { availableCents: Infinity }));
    expect(total(plan)).toBe(637272);
    expect(plan.notOurs).toBe(0);
  });
});

/** A small seeded random generator, so the property runs are the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("planRoutes — invariant (property-style, 400 seeded cases)", () => {
  it("Σ planned = available when owed ≥ available, = Σ owed when not; never more; restricted never short while Operating is paid", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
      const fundList: RouteFund[] = [
        { id: OP, kind: "operating", status: "active", payoutAccountId: r() < 0.8 ? CHK : null },
        { id: RES, kind: "reserve", status: "active", payoutAccountId: r() < 0.8 ? SAV : null },
        { id: ROOF, kind: "special_assessment", status: r() < 0.2 ? "closed" : "active", payoutAccountId: r() < 0.5 ? SAV : null },
        { id: OTHER, kind: "other", status: "active", payoutAccountId: r() < 0.5 ? "acct-other" : null },
      ];
      const accts: RouteAccount[] = [...accounts(), { id: "acct-other", isDefault: false, status: "active" }];
      const ps = Array.from({ length: int(0, 15) }, (_, i) =>
        payment(
          `p${i}`,
          Object.fromEntries([OP, RES, ROOF, OTHER].filter(() => r() < 0.7).map((f) => [f, int(1, 60000)])),
          { availableOn: r() < 0.85 ? "2026-12-0" + int(1, 9) : null, conv: r() < 0.5 ? 300 : 0, stripe: int(0, 500), platform: int(0, 150) },
        ),
      );
      const base = input(ps, { funds: fundList, accounts: accts, availableCents: 0 });
      const unlimited = planRoutes({ ...base, availableCents: Infinity });
      const owedPos = Object.values(unlimited.owedByAccount).reduce((s, v) => s + Math.max(0, v), 0);
      const available = r() < 0.5 ? int(0, owedPos) : owedPos + int(0, 100000);
      const plan = planRoutes({ ...base, availableCents: available });
      const sum = total(plan);
      const underMin = plan.carried.filter((c) => c.reason === "under_minimum").reduce((s, c) => s + c.cents, 0);
      const held = plan.held.reduce((s, h) => s + h.cents, 0);

      expect(sum).toBeLessThanOrEqual(available);
      expect(sum).toBeLessThanOrEqual(owedPos);
      if (owedPos >= available) expect(sum + underMin + held).toBe(available);
      else {
        expect(sum + underMin + held).toBe(owedPos);
        expect(plan.notOurs).toBe(available - owedPos);
      }
      for (const route of plan.routes) {
        expect(route.cents).toBeGreaterThanOrEqual(MIN_PAYOUT_CENTS);
        expect(route.lines.reduce((s, l) => s + l.cents, 0)).toBe(route.cents);
        for (const l of route.lines) {
          expect(Number.isInteger(l.cents)).toBe(true);
          if (l.cents > 0) expect(l.cents).toBeLessThanOrEqual(plan.owedByFund[l.fundId] ?? 0);
        }
      }
      // Restricted first: no positive Operating line while a restricted fund got less than it is owed.
      const paidTo = (fund: string) => plan.routes.flatMap((x) => x.lines).filter((l) => l.fundId === fund).reduce((s, l) => s + l.cents, 0);
      const opPaid = plan.routes.some((x) => x.lines.some((l) => l.fundId === OP && l.cents > 0));
      if (opPaid) {
        for (const f of [RES, ROOF]) {
          const o = plan.owedByFund[f] ?? 0;
          // Fully paid, unless its account's route was under $1.00 and waits.
          const waiting = plan.carried.some((c) => c.reason === "under_minimum") || plan.held.length > 0;
          if (o > 0 && !waiting) expect(paidTo(f)).toBeGreaterThanOrEqual(o);
        }
      }
    }
  });
});

describe("routeDay and routeKey", () => {
  it("reads the community's clock, not the server's", () => {
    const lateNightUtc = new Date("2026-12-09T03:30:00Z"); // 10:30 pm on the 8th in New York
    expect(routeDay({ timezone: "America/New_York" }, lateNightUtc)).toBe("2026-12-08");
    expect(routeDay({ timezone: "Pacific/Honolulu" }, lateNightUtc)).toBe("2026-12-08");
    expect(routeDay({ timezone: null }, new Date("2026-12-09T15:00:00Z"))).toBe("2026-12-09");
  });

  it("one key per org, day and account", () => {
    expect(routeKey("org-1", "2026-12-08", SAV)).toBe(`route:org-1:2026-12-08:${SAV}`);
  });
});
