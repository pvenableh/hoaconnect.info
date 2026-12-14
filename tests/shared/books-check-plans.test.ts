import { describe, it, expect } from "vitest";
import { checkBooks, booksReadSpecs, booksRowsFrom, type BooksRows, type BooksCharge } from "#core/shared/money/books-check";

// Ben owes $100 December dues (c4, due Dec 1) at 18%: $1.48 of interest for Dec 2–31
// posted Jan 1 (i1), and a $25.00 late fee (f1). On Jan 5 a $41.48 check pays $40 of
// the dues and the interest line. On Jan 10 Ben asks to pay the rest ($85.00) in two;
// on Jan 12 the board approves: c4 (part paid) is cut to $40.00 and reads paid, f1
// (nothing paid) is canceled, and two installments of $42.50 are billed (Feb 1, Mar 1).
function planned(): BooksRows {
  const charges: BooksCharge[] = [
    { id: "c4", title: "Dues Dec", status: "paid", member: "ben", unit: "u1", fund: "op", amount: "40.00", amount_paid: "40.00", amount_remaining: "0.00", due_date: "2026-12-01", date_created: "2026-11-20T00:00:00Z", request_type: "monthly_dues", source: "schedule", metadata: { plan: "p1" } },
    { id: "i1", title: "Interest on Dues Dec, Dec 2–31", status: "paid", member: "ben", unit: "u1", fund: "op", amount: "1.48", amount_paid: "1.48", amount_remaining: "0.00", due_date: "2027-01-01", request_type: "interest", source: "interest", source_id: "c4", period_start: "2026-12-02", period_end: "2026-12-31", date_created: "2027-01-01T11:00:00Z" },
    { id: "f1", title: "Late fee", status: "canceled", member: "ben", unit: "u1", fund: "op", amount: "25.00", amount_paid: "0.00", amount_remaining: "25.00", due_date: "2026-12-17", request_type: "late_fee", source: "late_fee", source_id: "c4", date_created: "2026-12-17T08:00:00Z", metadata: { plan: "p1" } },
    planCharge("p1a", 1, 1, "monthly_dues", "42.50", "2027-02-01"),
    planCharge("p1b", 2, 1, "monthly_dues", "17.50", "2027-03-01"),
    planCharge("p1c", 2, 2, "late_fee", "25.00", "2027-03-01"),
  ];
  return {
    community: { late_fee_kind: "flat", late_fee_amount: "25.00", late_fee_enabled: true, payment_grace_period_days: 15, interest_rate_history: [{ from: "2026-01-01", rate: 18 }] },
    funds: [{ id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: "1000.00", opening_balance_date: "2026-01-01", date_created: "2026-01-01" }],
    members: [{ id: "ben", first_name: "Ben", last_name: "Ode" }],
    links: [{ member_id: "ben", unit_id: "u1", member_type: "owner" }] as never,
    charges,
    transactions: [{ id: "t1", status: "succeeded", member: "ben", amount: "41.48", net_amount: null, convenience_fee: null, platform_fee: null, livemode: null, unit: "u1" } as never],
    allocations: [
      { id: "a1", kind: "payment", amount: "40.00", date: "2027-01-05", transaction: "t1", payment_request: "c4", fund: "op", member: "ben", date_created: "2027-01-05T10:00:00Z" },
      { id: "a2", kind: "payment", amount: "1.48", date: "2027-01-05", transaction: "t1", payment_request: "i1", fund: "op", member: "ben", date_created: "2027-01-05T10:00:00Z" },
    ],
    expenses: [],
    transfers: [],
    plans: [
      {
        id: "p1",
        status: "active",
        member: "ben",
        unit: "u1",
        total_cents: 8500,
        installments: [{ n: 1, due: "2027-02-01", cents: 4250 }, { n: 2, due: "2027-03-01", cents: 4250 }],
        covered: ["c4", "f1"],
        moved: [
          { charge: "c4", fund: "op", request_type: "monthly_dues", cents: 6000, amount_before: 100 },
          { charge: "f1", fund: "op", request_type: "late_fee", cents: 2500, amount_before: 25 },
        ],
        approved_at: "2027-01-12T15:00:00Z",
        date_created: "2027-01-10T09:00:00Z",
      },
    ],
  };
}

function planCharge(id: string, n: number, k: number, requestType: string, amount: string, due: string, over: Partial<BooksCharge> = {}): BooksCharge {
  return {
    id, title: `Payment plan ${n} of 2`, status: "active", member: "ben", unit: "u1", fund: "op", amount, amount_paid: "0.00", amount_remaining: amount, due_date: due,
    date_created: "2027-01-12T15:00:01Z", request_type: requestType, source: "plan", source_id: "p1", dedupe_key: `plan:p1:${n}:${k}`,
    metadata: { plan_line: { n, of: 2, k, from: ["c4"] } }, ...over,
  };
}

const NOW = new Date("2027-01-20T12:00:00Z");
const rule = (rows: BooksRows, n: number) => checkBooks(rows, { mode: "test", now: NOW }).rules.find((r) => r.rule === n)!;
const messages = (rows: BooksRows, n: number) => rule(rows, n).failures.map((f) => f.message);
const failing = (rows: BooksRows) => checkBooks(rows, { mode: "test", now: NOW }).rules.filter((r) => !r.ok).map((r) => ({ rule: r.rule, f: r.failures.map((x) => x.message) }));

describe("books check with a payment plan (docs/spec-payment-plans.md §10)", () => {
  it("a good plan: every rule green, rule 26 among them; rules 2, 3 and 13 need no change", () => {
    expect(failing(planned())).toEqual([]);
    expect(rule(planned(), 26).checked).toBe(4);
    expect(checkBooks(planned(), { mode: "test", now: NOW }).rules.map((r) => r.rule)).toContain(26);
  });

  it("rule 18 stays green after the plan closed a charge that had interest lines: the plan's cut is added back like a waiver", () => {
    expect(rule(planned(), 18).ok).toBe(true);
    // Without the plan row the lowered dues read wrong: $40.00 at 18% is not the $1.48 posted.
    const rows = planned();
    rows.plans = [];
    expect(messages(rows, 18)).toEqual(['"Interest on Dues Dec, Dec 2–31": $1.48, but the rows make $0.59']);
  });

  it("rule 18 leaves a plan's own fee and interest lines to rule 26", () => {
    const rows = planned();
    rows.charges.push(planCharge("p1d", 2, 3, "interest", "0.00", "2027-03-01"));
    expect(rule(rows, 18).failures).toEqual([]);
  });

  it("rule 18 works a late fee on an installment from the whole installment", () => {
    const rows = planned();
    rows.community = { ...rows.community, late_fee_kind: "percent", late_fee_amount: "10" };
    // Payment 2 is $17.50 + $25.00 = $42.50; 10% is $4.25, more than 10% of its first line ($1.75).
    rows.charges.push({ id: "lf", title: "Late fee — payment plan 2 of 2", status: "active", member: "ben", unit: "u1", fund: "op", amount: "4.25", amount_paid: "0.00", amount_remaining: "4.25", due_date: "2027-03-17", request_type: "late_fee", source: "late_fee", source_id: "p1b", date_created: "2027-03-17T06:00:00Z" });
    expect(messages(rows, 18)).toEqual([]);
    expect(messages(rows, 26)).toEqual([]);
  });
});

describe("rule 26: each seeded wrong row is named", () => {
  it("(1) billed charges that do not add up to what was moved", () => {
    const rows = planned();
    rows.charges.find((c) => c.id === "p1b")!.amount = "17.51";
    rows.charges.find((c) => c.id === "p1b")!.amount_remaining = "17.51";
    expect(messages(rows, 26)).toEqual(["Payment plan p1: installments $85.00, moved $85.00, billed $85.01", "Payment plan p1: payment 2 is $42.50, its lines make $42.51"]);
  });

  it("(1) a line waived in part still adds up: its waiver is added back", () => {
    const rows = planned();
    Object.assign(rows.charges.find((c) => c.id === "p1b")!, { amount: "7.50", amount_remaining: "7.50" });
    rows.waivers = [{ charge: "p1b", kind: "waive", state: "approved", amount: "10.00", decided_at: "2027-02-10T00:00:00Z" }];
    expect(messages(rows, 26)).toEqual([]);
  });

  it("(2) a covered charge that does not say so, is still open, or lost more than the cut", () => {
    const rows = planned();
    const c4 = rows.charges.find((c) => c.id === "c4")!;
    c4.metadata = {};
    c4.status = "partially_paid";
    c4.amount = "39.00";
    expect(messages(rows, 26)).toEqual([
      '"Dues Dec": moved into Payment plan p1 but does not say so',
      '"Dues Dec": moved into Payment plan p1 but still open',
      '"Dues Dec": $39.00, but $100.00 less the $60.00 moved makes $40.00',
    ]);
  });

  it("(2) a canceled covered charge whose moved cents are not what it owed", () => {
    const rows = planned();
    (rows.plans![0]!.moved as any[])[1].cents = 2400;
    (rows.plans![0]!.installments as any[])[1].cents = 4150;
    expect(messages(rows, 26)).toContain('"Late fee": canceled into Payment plan p1, which moved $24.00 of $25.00 owed');
  });

  it("(3) a plan charge made by hand through Directus: no plan, a plan never approved, another household, a wrong key", () => {
    const rows = planned();
    rows.plans!.push({ id: "p2", status: "asked", member: "ben", unit: "u1", installments: [], moved: [] });
    rows.charges.push(
      planCharge("x1", 1, 1, "monthly_dues", "5.00", "2027-02-01", { source_id: "nope", dedupe_key: null }),
      planCharge("x2", 1, 1, "monthly_dues", "5.00", "2027-02-01", { source_id: "p2", dedupe_key: "plan:p2:1:1" }),
    );
    const other = planCharge("x3", 1, 9, "monthly_dues", "0.00", "2027-02-01", { member: "ann", dedupe_key: "hand-made" });
    rows.charges.push(other);
    const got = messages(rows, 26);
    expect(got).toContain('"Payment plan 1 of 2": a payment-plan charge of no plan in this community');
    expect(got).toContain('"Payment plan 1 of 2": billed for Payment plan p2, which is asked');
    expect(got).toContain('"Payment plan 1 of 2": not the household and home of Payment plan p1');
    expect(got).toContain('"Payment plan 1 of 2": its key "hand-made", not plan:p1:<n>:<k>');
  });

  it("(4) a late fee on an installment before its due date plus grace, and two in one period", () => {
    const rows = planned();
    const fee = (id: string, day: string): BooksCharge => ({ id, title: `Late fee ${id}`, status: "active", member: "ben", unit: "u1", fund: "op", amount: "25.00", amount_paid: "0.00", amount_remaining: "25.00", due_date: day, request_type: "late_fee", source: "late_fee", source_id: "p1a", date_created: `${day}T06:00:00Z` });
    rows.charges.push(fee("early", "2027-02-16"));
    expect(messages(rows, 26)).toEqual(['"Late fee early": posted 2027-02-16, before payment 1 of Payment plan p1 was late (after 2027-02-16)']);
    rows.charges.pop();
    rows.charges.push(fee("one", "2027-02-17"), fee("two", "2027-02-20"));
    expect(messages(rows, 26)).toEqual(["Payment plan p1: 2 late fees on payment 1 for one period"]);
  });

  it("(4) two installments a sale moved onto one day, each late before it moved, are not two fees on one (7.3)", () => {
    const rows = planned();
    const fee = (id: string, parent: string, day: string): BooksCharge => ({ id, title: `Late fee ${id}`, status: "active", member: "ben", unit: "u1", fund: "op", amount: "25.00", amount_paid: "0.00", amount_remaining: "25.00", due_date: day, request_type: "late_fee", source: "late_fee", source_id: parent, date_created: `${day}T06:00:00Z` });
    rows.charges.push(fee("one", "p1a", "2027-02-17"), fee("two", "p1b", "2027-03-17"));
    // The home was sold as of Jan 31, found later: both payments now read due that day.
    for (const c of rows.charges) if (c.source === "plan") c.due_date = "2027-01-31";
    expect(messages(rows, 26)).toEqual([]);
  });

  it("(4) a late fee or interest posted on a covered charge after the ask", () => {
    const rows = planned();
    rows.charges.push({ id: "held", title: "Late fee held", status: "paid", member: "ben", unit: "u1", fund: "op", amount: "25.00", amount_paid: "25.00", amount_remaining: "0.00", due_date: "2027-01-11", request_type: "late_fee", source: "late_fee", source_id: "c4", date_created: "2027-01-11T06:00:00Z" });
    expect(messages(rows, 26)).toEqual(['"Late fee held": posted on "Dues Dec" after it was asked into Payment plan p1']);
  });

  it("(5) paid off with something owed; active with nothing owed", () => {
    const rows = planned();
    rows.plans![0]!.status = "paid_off";
    expect(messages(rows, 26)).toEqual(["Payment plan p1: paid off, but 3 of its charges are still owed"]);
    const done = planned();
    for (const c of done.charges.filter((x) => x.source === "plan")) Object.assign(c, { status: "canceled" });
    expect(messages(done, 26)).toContain("Payment plan p1: active, but nothing on it is owed");
  });

  it("asked, rejected and withdrawn plans are not checked; no plans read, nothing checked", () => {
    const rows = planned();
    rows.plans![0]!.status = "rejected";
    rows.charges = rows.charges.filter((c) => c.source !== "plan");
    expect(rule(rows, 26).checked).toBe(0);
    const none = planned();
    delete none.plans;
    expect(rule(none, 26)).toMatchObject({ ok: true, checked: 0 });
  });
});

describe("reads", () => {
  it("reads payment plans and each charge's key", () => {
    expect(booksReadSpecs("o").plans).toMatchObject({ collection: "payment_plans", filter: { organization: { _eq: "o" } } });
    expect(booksReadSpecs("o").plans.fields).toEqual(expect.arrayContaining(["moved", "installments", "approved_at", "date_created"]));
    expect(booksReadSpecs("o").charges.fields).toContain("dedupe_key");
    expect(booksRowsFrom({ plans: [{ id: "p" }] }).plans).toEqual([{ id: "p" }]);
    expect(booksRowsFrom({}).plans).toBeUndefined();
  });
});
