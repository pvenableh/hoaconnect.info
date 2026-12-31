import { describe, expect, it } from "vitest";
import { dueBetweenFunds } from "#core/shared/bank/holdings";
import { dueToFunds, type AllocRow, type ExpenseRow, type FundRow, type TransferRow } from "#core/shared/funds/balances";
import { cents } from "#core/shared/money/charge-corrections";

/** Phase 1's dueToFunds as it was before Phase 4 (7e43bcee), kept as the reference for the invariant. */
function phase1DueToFunds(input: {
  allocations: AllocRow[];
  transfers: TransferRow[];
  expenses?: ExpenseRow[];
  operatingFundId: string;
  funds?: readonly Pick<FundRow, "id" | "opening_balance_date">[];
}) {
  type Ref = string | { id: string } | null | undefined;
  const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));
  const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);
  const op = input.operatingFundId;
  const owed = new Map<string, number>();
  const opens = new Map((input.funds ?? []).map((f) => [f.id, day(f.opening_balance_date)]));
  const since = (fund: string, date: string | null | undefined) => {
    const from = opens.get(fund);
    const d = day(date);
    return !from || !d || d >= from;
  };
  const add = (fund: string, c: number, date?: string | null) => {
    if (since(fund, date)) owed.set(fund, (owed.get(fund) ?? 0) + c);
  };
  for (const a of input.allocations) {
    const id = refId(a.fund) ?? op;
    if (id !== op) add(id, cents(a.amount), a.date);
  }
  for (const e of input.expenses ?? []) {
    if (e.status !== "paid") continue;
    const id = refId(e.fund) ?? op;
    if (id !== op) add(id, -cents(e.amount), e.paid_date ?? e.expense_date);
  }
  for (const t of input.transfers) {
    if (t.status !== "done") continue;
    const from = refId(t.from_fund) ?? op;
    const to = refId(t.to_fund) ?? op;
    if (from === op && to !== op) add(to, -cents(t.amount), t.date);
    else if (to === op && from !== op) add(from, cents(t.amount), t.date);
  }
  const out: Array<{ from: string; to: string; amountCents: number }> = [];
  for (const [fund, c] of owed) {
    if (c > 0) out.push({ from: op, to: fund, amountCents: c });
    else if (c < 0) out.push({ from: fund, to: op, amountCents: -c });
  }
  return out;
}

type Case = Parameters<typeof phase1DueToFunds>[0];

/** Every dueToFunds case in tests/shared/funds-balances.test.ts, plus a few edges. */
const cases: Array<[string, Case]> = [
  ["opening dates", {
    operatingFundId: "op",
    funds: [{ id: "op", opening_balance_date: null }, { id: "res", opening_balance_date: "2026-03-01" }],
    allocations: [
      { fund: "res", kind: "payment", amount: 400, date: "2026-02-15" },
      { fund: "res", kind: "payment", amount: 100, date: "2026-03-01" },
    ],
    transfers: [{ from_fund: "op", to_fund: "res", amount: 300, status: "done", date: "2026-02-20" }],
    expenses: [{ fund: "res", status: "paid", amount: 50, paid_date: "2026-01-10" }],
  }],
  ["nets money received against done transfers", {
    operatingFundId: "op",
    allocations: [
      { fund: "op", kind: "payment", amount: 300 },
      { fund: "res", kind: "payment", amount: 500 },
      { fund: "res", kind: "refund", amount: -50 },
      { fund: "pool", kind: "payment", amount: 100 },
    ],
    transfers: [
      { from_fund: "op", to_fund: "res", amount: 200, status: "done" },
      { from_fund: "res", to_fund: "op", amount: 25, status: "done" },
      { from_fund: "op", to_fund: "res", amount: 1000, status: "approved" },
      { from_fund: "op", to_fund: "pool", amount: 100, status: "done" },
      { from_fund: "res", to_fund: "pool", amount: 5, status: "done" },
    ],
  }],
  ["flips direction", {
    operatingFundId: "op",
    allocations: [{ fund: "res", kind: "payment", amount: 100 }],
    transfers: [{ from_fund: "op", to_fund: "res", amount: 150, status: "done" }],
  }],
  ["paid expense of another fund", {
    operatingFundId: "op",
    allocations: [{ fund: "res", kind: "payment", amount: 500 }],
    transfers: [],
    expenses: [
      { fund: "res", status: "paid", amount: "120.00" },
      { fund: "res", status: "approved", amount: 1000 },
      { fund: null, status: "paid", amount: 70 },
    ],
  }],
  ["operating's id sorts last; expanded relations; zero rows keep their order", {
    operatingFundId: "zz-op",
    funds: [{ id: "zz-op", opening_balance_date: "2026-06-01" }, { id: "a-res", opening_balance_date: null }],
    allocations: [
      { fund: { id: "b-pool" }, kind: "payment", amount: 0 },
      { fund: "a-res", kind: "payment", amount: "10.10", date: "2026-01-01" },
      { fund: null, kind: "payment", amount: 99 },
      { fund: "b-pool", kind: "payment", amount: 0.3 },
    ],
    transfers: [
      { from_fund: { id: "a-res" }, to_fund: null, amount: 1, status: "done" },
      { from_fund: "b-pool", to_fund: "a-res", amount: 2, status: "done" },
      { from_fund: null, to_fund: null, amount: 3, status: "done" },
    ],
    expenses: [{ fund: "b-pool", status: "paid", amount: 1, expense_date: "2026-02-01" }],
  }],
];

/** A seeded run of random rows, for the invariant beyond the hand cases. */
function randomCase(seed: number): Case {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const funds = ["op", "res", "pool", null];
  const dates = [null, "2026-01-15", "2026-03-01", "2026-05-20"];
  const amt = () => Math.round(rnd() * 100000) / 100 * (rnd() < 0.1 ? -1 : 1);
  return {
    operatingFundId: "op",
    funds: [{ id: "op", opening_balance_date: pick(dates) }, { id: "res", opening_balance_date: pick(dates) }, { id: "pool", opening_balance_date: null }],
    allocations: Array.from({ length: 8 }, () => ({ fund: pick(funds), kind: "payment", amount: amt(), date: pick(dates) })),
    expenses: Array.from({ length: 4 }, () => ({ fund: pick(funds), status: pick(["paid", "approved"]), amount: amt(), paid_date: pick(dates) })),
    transfers: Array.from({ length: 5 }, () => ({ from_fund: pick(funds), to_fund: pick(funds), amount: amt(), status: pick(["done", "done", "proposed"]), date: pick(dates) })),
  };
}

describe("dueBetweenFunds — invariant: no mapped account equals Phase 1 dueToFunds", () => {
  const all: Array<[string, Case]> = [...cases, ...Array.from({ length: 200 }, (_, i): [string, Case] => [`random ${i}`, randomCase(i + 1)])];
  it.each(all)("%s", (_name, given) => {
    const want = phase1DueToFunds(given);
    // Phase 1 read every transfer as a settlement: a bank move now.
    const c: Case = { ...given, transfers: given.transfers.map((t) => ({ ...t, kind: "bank_move" })) };
    expect(dueToFunds({ ...c, loans: [] })).toEqual(want);
    expect(dueBetweenFunds({ loans: [], ...c, accounts: [] })).toEqual(want);
    // Accounts that all hold Operating (or nothing), or are hidden, change nothing either.
    const accounts = [
      { id: "chk", fund: c.operatingFundId, status: "active" },
      { id: "card", fund: null, status: "active" },
      { id: "sav", fund: "res", status: "hidden" },
    ];
    const tag = <T extends object>(rows: T[] | undefined, k: string) => (rows ?? []).map((r, i) => ({ ...r, [k]: ["chk", "card", "sav", null][i % 4] }));
    expect(
      dueBetweenFunds({ loans: [], ...c, accounts, allocations: tag(c.allocations, "account"), expenses: tag(c.expenses, "account") }),
    ).toEqual(want);
  });
});

describe("dueBetweenFunds — mapped accounts", () => {
  const accounts = [
    { id: "chk", fund: "op", status: "active" },
    { id: "sav", fund: "res", status: "active" },
  ];

  it("a reserve account holding reserve money owes nothing", () => {
    expect(
      dueBetweenFunds({ loans: [], operatingFundId: "op", accounts, allocations: [{ fund: "res", kind: "payment", amount: 500, account: "sav" }], transfers: [] }),
    ).toEqual([]);
  });

  it("reserve money landing in operating checking: Operating owes Reserve", () => {
    expect(
      dueBetweenFunds({ loans: [], operatingFundId: "op", accounts, allocations: [{ fund: "res", kind: "payment", amount: 500, account: "chk" }], transfers: [] }),
    ).toEqual([{ from: "op", to: "res", amountCents: 50000 }]);
  });

  it("a check for Operating deposited to reserve savings: Reserve owes Operating", () => {
    expect(
      dueBetweenFunds({ loans: [], operatingFundId: "op", accounts, allocations: [{ fund: "op", kind: "payment", amount: "250.25", account: "sav" }], transfers: [] }),
    ).toEqual([{ from: "res", to: "op", amountCents: 25025 }]);
  });

  it("an Operating expense paid from reserve savings: Operating owes Reserve", () => {
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts,
        allocations: [],
        expenses: [
          { fund: "op", status: "paid", amount: 80, account: "sav" },
          { fund: "op", status: "approved", amount: 999, account: "sav" },
        ],
        transfers: [],
      }),
    ).toEqual([{ from: "op", to: "res", amountCents: 8000 }]);
  });

  it("a bank-pair transfer from checking to savings settles what Operating owed", () => {
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts,
        allocations: [{ fund: "res", kind: "payment", amount: 500, account: "chk" }],
        transfers: [{ from_fund: "op", to_fund: "res", amount: 500, kind: "bank_move", status: "done", date: "2026-12-06", from_account: "chk", to_account: "sav" }],
      }),
    ).toEqual([]);
  });

  it("a transfer's accounts decide its holders; with none it moves between its funds", () => {
    // Operating money sat in savings; a manual Reserve→Operating bank move named the accounts the cash went between.
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts,
        allocations: [{ fund: "op", kind: "payment", amount: 100, account: "sav" }],
        transfers: [{ from_fund: "res", to_fund: "op", amount: 100, kind: "bank_move", status: "done", from_account: { id: "sav" }, to_account: "chk" }],
      }),
    ).toEqual([]);
  });

  it("a Reserve to Pool transfer counts once Reserve has an account; ignored while neither has one", () => {
    const base = { operatingFundId: "op", allocations: [], transfers: [{ from_fund: "res", to_fund: "pool", amount: 5, kind: "bank_move", status: "done" }] };
    expect(dueBetweenFunds({ loans: [], ...base, accounts: [] })).toEqual([]);
    expect(dueBetweenFunds({ loans: [], ...base, accounts })).toEqual([{ from: "pool", to: "res", amountCents: 500 }]);
  });

  it("a fund move settles nothing, with or without its accounts: its cash went along", () => {
    const allocations = [{ fund: "res", kind: "payment", amount: 500, account: "chk" }];
    for (const extra of [{}, { kind: "fund_move" }, { kind: "fund_move", from_account: "chk", to_account: "sav" }]) {
      expect(dueBetweenFunds({ loans: [], operatingFundId: "op", accounts, allocations, transfers: [{ from_fund: "op", to_fund: "res", amount: 5000, status: "done", ...extra }] })).toEqual([
        { from: "op", to: "res", amountCents: 50000 },
      ]);
    }
  });

  it("hidden accounts are left out: their rows read as Operating", () => {
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts: [{ id: "sav", fund: "res", status: "hidden" }],
        allocations: [{ fund: "res", kind: "payment", amount: 40, account: "sav" }],
        transfers: [],
      }),
    ).toEqual([{ from: "op", to: "res", amountCents: 4000 }]);
  });

  it("disconnected accounts keep their history", () => {
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts: [{ id: "sav", fund: "res", status: "disconnected" }],
        allocations: [{ fund: "op", kind: "payment", amount: 40, account: "sav" }],
        transfers: [],
      }),
    ).toEqual([{ from: "res", to: "op", amountCents: 4000 }]);
  });

  it("opening dates: a row before either non-Operating fund's opening date is cut", () => {
    const funds = [
      { id: "op", opening_balance_date: "2026-09-01" },
      { id: "res", opening_balance_date: "2026-03-01" },
    ];
    expect(
      dueBetweenFunds({ loans: [],
        operatingFundId: "op",
        accounts,
        funds,
        allocations: [
          { fund: "op", kind: "payment", amount: 10, account: "sav", date: "2026-02-28" },
          { fund: "op", kind: "payment", amount: 20, account: "sav", date: "2026-03-01" },
        ],
        transfers: [],
      }),
    ).toEqual([{ from: "res", to: "op", amountCents: 2000 }]);
  });
});
