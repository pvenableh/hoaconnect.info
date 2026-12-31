import { describe, it, expect } from "vitest";
import { INTENTS, matchIntents, resolveAnswers, type SearchFacts } from "#core/shared/search/intents";
import { searchViewerFrom } from "#core/shared/search/viewer";

const now = new Date("2026-12-12T12:00:00Z");
const owner = searchViewerFrom({ userId: "u1", actors: ["member"], residency: "owner" });
const answer = (q: string, facts: SearchFacts, v = owner) => resolveAnswers(q, facts, v, now);

describe("quick answers", () => {
  it("every intent answers its own example", () => {
    for (const i of INTENTS) expect(matchIntents(i.example).map((m) => m.id), i.example).toContain(i.id);
  });

  it("a name or a section is not a question", () => {
    for (const q of ["Payments", "Meetings", "board", "Dana", "documents", "4B"]) expect(matchIntents(q)).toEqual([]);
  });

  it("when is the next meeting? resolves with no model", () => {
    const meetings = [
      { title: "Later", meeting_date: "2027-03-01T18:00:00", is_published: true, target_audience: "all", status: "scheduled" },
      { title: "Board meeting", meeting_date: "2027-01-05T18:30:00", location: "Lounge", is_published: true, target_audience: "all", status: "scheduled" },
    ];
    expect(answer("when is the next meeting?", { org: {}, meetings })).toEqual([
      { intent: "next_meeting", title: "Board meeting", text: "Tue, Jan 5, 2027, 6:30 PM · Lounge", to: "/meetings", date: "2027-01-05T18:30:00" },
    ]);
  });

  it("says what is owed, less unapplied credit, from the caller's own rows", () => {
    const facts: SearchFacts = {
      org: {},
      charges: [{ title: "December dues", status: "overdue", amount_remaining: "450.00", due_date: "2026-12-01" }],
      allocations: [{ member: "m1", payment_request: null, amount: "50.00" }],
    };
    expect(answer("what do I owe?", facts)[0]?.text).toBe("You owe $400.00 now. Oldest: December dues $450.00, past due since 1 Dec 2026.");
    const ahead = { ...facts, charges: [...facts.charges!, { title: "January dues", status: "active", amount_remaining: "450.00", due_date: "2027-01-01" }] };
    expect(answer("what do I owe?", ahead)[0]?.text).toBe("You owe $400.00 now. $450.00 more is billed and due later. Oldest: December dues $450.00, past due since 1 Dec 2026.");
    expect(answer("what do I owe?", { org: {}, charges: [], allocations: [] })[0]?.text).toBe("Nothing is owed on your account.");
  });

  it("names a date still ahead as due, and a gone one as past due", () => {
    const later = { org: {}, charges: [{ title: "January dues", status: "active", amount_remaining: "450.00", due_date: "2027-01-01" }], allocations: [] };
    expect(answer("what do I owe?", later)[0]?.text).toBe("Nothing is due now. $450.00 more is billed and due later. Next: January dues $450.00, due 1 Jan 2027.");
    expect(answer("when are my dues due?", later)[0]?.text).toBe("January dues $450.00, due 1 Jan 2027.");
    const gone = { org: {}, charges: [{ title: "November dues", status: "overdue", amount_remaining: "250.00", due_date: "2026-11-01" }], allocations: [] };
    expect(answer("when are my dues due?", gone)[0]?.text).toBe("November dues $250.00, past due since 1 Nov 2026.");
  });

  it("says nothing when the read did not come back", () => {
    expect(answer("what do I owe?", { org: {} })).toEqual([]);
  });

  it("a fact the community has not stored is not invented", () => {
    expect(answer("what is the late fee?", { org: {} })).toEqual([]);
    expect(answer("how much are the monthly dues?", { org: {} })).toEqual([]);
    expect(answer("what is the late fee?", { org: { late_fee_enabled: true, late_fee_amount: "25", late_fee_kind: "flat", payment_grace_period_days: 10 } })[0]?.text).toBe(
      "The late fee is $25.00, after a 10-day grace period.",
    );
  });

  it("names the office asked for", () => {
    const terms = [
      { title: "vice_president", holder_name: "Vic Pratt" },
      { title: "president", hoa_member: { first_name: "Pat", last_name: "Lee" } },
    ];
    expect(answer("who is the president?", { org: {}, terms })[0]?.text).toBe("Pat Lee");
    expect(answer("who is the vice president?", { org: {}, terms })[0]?.text).toBe("Vic Pratt");
    expect(answer("who is the board president?", { org: {}, terms }).map((a) => a.intent)).toEqual(["office_holder"]);
  });

  it("respects the module switch and needs a seat", () => {
    expect(answer("where do I pay?", { org: { modules: { payments: false } } })).toEqual([]);
    const stranger = searchViewerFrom({ userId: "u2", actors: [] });
    expect(answer("where do I pay?", { org: {} }, stranger)).toEqual([]);
  });
});

describe("fund_balance", () => {
  const admin = searchViewerFrom({ userId: "u9", actors: ["admin"], residency: "none" });
  const facts: SearchFacts = {
    org: { modules: { finance_level: "track" } },
    funds: [
      { id: "op", name: "Operating", kind: "operating", status: "active", opening_balance: "1000" },
      { id: "res", name: "Reserve", kind: "reserve", status: "active", opening_balance: "50000", target_amount: "200000" },
      { id: "old", name: "Old roof", kind: "special_assessment", status: "closed", opening_balance: "5" },
    ],
    fundAllocations: [
      { id: "a1", fund: "res", amount: "2500", date: "2026-11-01" },
      { id: "a2", fund: null, amount: "300", date: "2026-11-02" },
    ],
    fundExpenses: [{ id: "e1", fund: "res", status: "paid", amount: "500", paid_date: "2026-11-05" }],
    fundTransfers: [{ id: "t1", from_fund: "op", to_fund: "res", amount: "1000", status: "done", date: "2026-11-10" }],
    fundLoanEntries: [],
    fundBooksStart: [{ books_start_date: null }],
    // A $300 card payment the community covered: Stripe's $9.00 is Operating's money out (D-4).
    fundFeeTransactions: [
      {
        id: "p1", status: "succeeded", method: null, amount: "300.00", net_amount: null, convenience_fee: "0.00", platform_fee: "0.00", stripe_fee: "9.00",
        stripe_payment_intent_id: "pi_1", stripe_charge_id: "ch_1", date_created: "2026-11-03T15:00:00Z", organization: { timezone: "America/New_York" },
      },
    ],
  };

  it("answers the reserve fund from its rows, with its target", () => {
    expect(answer("What is in the reserve fund?", facts, admin)).toEqual([
      expect.objectContaining({
        intent: "fund_balance",
        title: "Reserve",
        text: "Reserve holds $53,000.00 (27% of its $200,000.00 target).",
      }),
    ]);
  });

  it("counts loan money received and principal repaid", () => {
    const loan = { id: "L1", fund: "res" };
    const fundLoanEntries = [
      { id: "d1", loan, kind: "draw", date: "2026-11-11", principal: "400000" },
      { id: "p1", loan, kind: "payment", date: "2026-11-12", principal: "1000" },
    ];
    expect(answer("What is in the reserve fund?", { ...facts, fundLoanEntries }, admin)[0]!.text).toContain("Reserve holds $452,000.00");
  });

  it("lists every open fund for a general question; a closed fund is left out", () => {
    const [a] = answer("what are our fund balances", facts, admin);
    expect(a!.text).toBe("Operating holds $291.00; Reserve holds $53,000.00 (27% of its $200,000.00 target).");
  });

  it("says so when the community has no reserve fund", () => {
    const only = { ...facts, funds: facts.funds!.filter((f) => f.kind !== "reserve") };
    expect(answer("How much is in the reserve?", only, admin)[0]!.text).toMatch(/^No reserve fund is set up\. Operating holds/);
  });

  it("is staff money only, and needs the funds module", () => {
    expect(answer("What is in the reserve fund?", facts, owner)).toEqual([]);
    expect(answer("What is in the reserve fund?", { ...facts, org: { modules: { finance_level: "collect" } } }, admin)).toEqual([]);
  });
});

describe("needs_attention", () => {
  const admin = searchViewerFrom({ userId: "u9", actors: ["admin"], residency: "none" });
  const facts: SearchFacts = {
    org: {},
    openRequests: [
      { id: "r1", title: "Roof leak", status: "open", type: "maintenance" },
      { id: "r2", title: "Gate code", status: "waiting", type: "question" },
    ],
    pastDue: [{ id: "c1", status: "overdue", due_date: "2026-11-01", amount_remaining: "250", unit: { id: "u", unit_number: "4B" } }],
  };

  it("gives a board member the open requests and the past due accounts together", () => {
    const [a] = answer("Give me a short list of what needs the board's attention", facts, admin);
    expect(a).toMatchObject({ intent: "needs_attention", title: "Needs attention", to: "/admin/requests" });
    expect(a!.text).toBe(
      "Requests: 2 open: Roof leak (open); Gate code (waiting). Past due: 1 account is past due, $250.00 in all. Unit 4B $250.00.",
    );
  });

  it("leaves out what the caller may not see, and says nothing to an owner", () => {
    expect(answer("what needs attention?", facts, owner)).toEqual([]);
    const noMoney = { ...facts, org: { modules: { payments: false } } };
    expect(answer("what needs attention?", noMoney, admin)[0]!.text).toMatch(/^Requests: 2 open/);
  });

  it("leaves out an empty part, and says so when nothing is waiting", () => {
    expect(answer("what needs attention?", { ...facts, pastDue: [] }, admin)[0]!.text).toBe(
      "Requests: 2 open: Roof leak (open); Gate code (waiting).",
    );
    expect(answer("what needs attention?", { ...facts, pastDue: [], openRequests: [] }, admin)[0]!.text).toBe(
      "Nothing is waiting: no open request and no past due account.",
    );
  });
});

describe("the everyday board questions", () => {
  const admin = searchViewerFrom({ userId: "u9", actors: ["admin"], residency: "none" });
  const board = searchViewerFrom({ userId: "u8", actors: ["member", "board_president"], residency: "owner" });
  const tenant = searchViewerFrom({ userId: "u7", actors: ["member"], residency: "tenant" });
  const org = { timezone: "America/New_York", stripe_mode: "test" };

  it("each question names its own answer, and the monthly dues only when asked what they are", () => {
    const ids = (q: string) => matchIntents(q).map((i) => i.id);
    expect(ids("How much in dues was collected this month?")).toEqual(["dues_collected"]);
    expect(ids("How much are the monthly dues?")).toEqual(["monthly_dues"]);
    expect(ids("When is the next vote?")).toEqual(["next_vote"]);
    expect(ids("Which leases are expiring soon?")).toEqual(["leases_expiring"]);
    expect(ids("Which vendor bills are due?")).toEqual(["bills_due"]);
    expect(ids("Which violations are open?")).toEqual(["open_requests"]);
    // An owner's own bill is their balance, not the community's bills.
    expect(ids("When is my bill due?")).not.toContain("bills_due");
  });

  it("dues collected: this month's money in and the share of this month's billing, as the Money hub counts it", () => {
    const facts: SearchFacts = {
      org,
      monthAllocations: [
        { id: "a1", kind: "payment", amount: "250", date: "2026-12-02", payment_request: "c1", transaction: { status: "succeeded" } },
        { id: "a2", kind: "payment", amount: "100", date: "2026-11-28", payment_request: "c2", transaction: { status: "succeeded" } },
        { id: "a3", kind: "payment", amount: "75", date: "2026-12-05", payment_request: null, transaction: { status: "pending" } },
        { id: "a4", kind: "refund", amount: "-50", date: "2026-12-06", payment_request: "c1", transaction: { status: "refunded" } },
      ],
      monthCharges: [
        { id: "c1", status: "paid", due_date: "2026-12-01", amount: "250", amount_remaining: "0" },
        { id: "c2", status: "active", due_date: "2026-12-01", amount: "250", amount_remaining: "150" },
      ],
    };
    const [a] = answer("How much in dues was collected this month?", facts, admin);
    expect(a).toMatchObject({ intent: "dues_collected", title: "Collected in December 2026", to: "/admin/payments" });
    // Pending money and the November-dated payment are not December's; the refund takes itself back out.
    expect(a!.text).toBe("$200.00 collected so far in December 2026. Of the $500.00 billed due in December, $300.00 is in (60%).");
  });

  it("dues collected: money staff only, payments on, and never another period's question", () => {
    const facts: SearchFacts = { org, monthAllocations: [], monthCharges: [] };
    expect(answer("How much in dues was collected this month?", facts, owner)).toEqual([]);
    expect(answer("How much in dues was collected this month?", { ...facts, org: { ...org, modules: { payments: false } } }, admin)).toEqual([]);
    expect(answer("How much was collected in November?", facts, admin)).toEqual([]);
    expect(answer("How much in dues was collected this month?", facts, admin)[0]!.text).toBe("$0.00 collected so far in December 2026.");
  });

  const decisions = [
    { id: "p1", title: "Gutter repair", kind: "ballot", status: "open", closes_at: "2026-12-20T17:00:00Z", target_audience: "owners" },
    { id: "p2", title: "Lobby paint color", kind: "poll", status: "open", closes_at: null, target_audience: "all" },
    { id: "p3", title: "Board only", kind: "poll", status: "open", closes_at: "2026-12-18T17:00:00Z", target_audience: "board_members" },
    { id: "p4", title: "Past its deadline", kind: "poll", status: "open", closes_at: "2026-12-01T17:00:00Z", target_audience: "all" },
  ];

  it("next vote: the open votes this person may see, soonest closing first", () => {
    const [a] = answer("When is the next vote?", { org, decisions }, board);
    expect(a).toMatchObject({ intent: "next_vote", title: "Open votes", to: "/polls", date: "2026-12-18T17:00:00Z" });
    expect(a!.text).toBe(
      "3 open: Board only (poll), closes Fri, Dec 18, 2026, 12:00 PM; Gutter repair (ballot), closes Sun, Dec 20, 2026, 12:00 PM; Lobby paint color (poll), no closing date.",
    );
    // A tenant is not asked on an owners' ballot or a board poll.
    expect(answer("When is the next vote?", { org, decisions }, tenant)[0]!.text).toBe("1 open: Lobby paint color (poll), no closing date.");
    expect(answer("When is the next vote?", { org, decisions: [] }, owner)[0]!.text).toBe("No vote is open right now.");
    expect(answer("When is the next vote?", { org: { modules: { polls: false } }, decisions }, admin)).toEqual([]);
  });

  const leases = [
    { id: "l1", status: "active", end_date: "2027-01-31", unit: { unit_number: "4B" }, tenant: { first_name: "Ana", last_name: "Ruiz" } },
    { id: "l2", status: "active", end_date: "2026-12-01", unit: { unit_number: "2A" }, tenant: null },
    { id: "l3", status: "active", end_date: "2027-08-01", unit: { unit_number: "5C" }, tenant: null },
  ];

  it("leases expiring: the next 90 days, and one already past its end, for the board", () => {
    const [a] = answer("Which leases are expiring soon?", { org, leases }, board);
    expect(a).toMatchObject({ intent: "leases_expiring", to: "/admin/units" });
    expect(a!.text).toBe("2 leases end within 90 days: Unit 2A ended 1 Dec 2026; Unit 4B (Ana Ruiz) ends 31 Jan 2027.");
    expect(answer("Which leases are expiring soon?", { org, leases: [] }, admin)[0]!.text).toBe("No active lease ends in the next 90 days.");
  });

  it("leases expiring: never an owner without a seat, and needs the leases module", () => {
    expect(answer("Which leases are expiring soon?", { org, leases }, owner)).toEqual([]);
    expect(answer("Which leases are expiring soon?", { org: { modules: { leases: false } }, leases }, admin)).toEqual([]);
  });

  const bills = [
    { id: "e1", title: "December mowing", vendor: "Harbor Landscaping", amount: "1200", status: "submitted", expense_date: "2026-12-01" },
    { id: "e2", title: "Elevator service", vendor: "Lift Co", amount: "800", status: "approved", expense_date: "2026-12-05" },
    { id: "e3", title: "Paid already", vendor: "Water", amount: "300", status: "paid", expense_date: "2026-11-20" },
  ];

  it("bills due: unpaid bills, approved ones first, for money staff", () => {
    const [a] = answer("Which vendor bills are due?", { org, bills }, admin);
    expect(a).toMatchObject({ intent: "bills_due", title: "Unpaid bills", to: "/admin/expenses" });
    expect(a!.text).toBe(
      "2 unpaid, $2,000.00 in all; 1 approved to pay. Lift Co $800.00 (approved, to pay); Harbor Landscaping $1,200.00 (waiting on approval).",
    );
    expect(answer("Which vendor bills are due?", { org, bills }, owner)).toEqual([]);
    expect(answer("Which vendor bills are due?", { org, bills: [] }, board)[0]!.text).toBe("No bill is waiting to be paid.");
  });

  it("open violations: the violations alone, not every open request", () => {
    const openRequests = [
      { id: "r1", title: "Roof leak", status: "open", type: "maintenance" },
      { id: "r2", title: "Trash bins left out", status: "open", type: "violation" },
    ];
    const [a] = answer("Which violations are open?", { org, openRequests }, admin);
    expect(a).toMatchObject({ title: "Open violations", text: "1 open: Trash bins left out (open)." });
    expect(answer("Which requests are open?", { org, openRequests }, admin)[0]!.text).toBe("2 open: Roof leak (open); Trash bins left out (open).");
    expect(answer("Which violations are open?", { org, openRequests: [openRequests[0]!] }, admin)[0]!.text).toBe("No violation is open.");
  });
});
