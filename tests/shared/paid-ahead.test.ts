/**
 * Paid ahead before the start (package PB.A, docs/plan-past-books-worksheet.md
 * §2.4a): the pasted list read against the homes, the January run that applies
 * each credit to the first live bill at the live rate, the notice's words,
 * and the hold that keeps a listed home's new-bill notice until its credit posts.
 */
import { describe, expect, it, vi } from "vitest";
import {
  heldHomes,
  holdKey,
  homeKey,
  isHeldCharge,
  paidAheadBatchOf,
  paidAheadHomes,
  paidAheadPhrase,
  paidAheadReason,
  paidAheadSummary,
  parsePaidAheadPaste,
  readPaidAheadLines,
} from "#core/shared/money/paid-ahead";
import { broughtForwardCharges } from "#core/shared/money/opening";
import { heldCreditByTransaction, planCreditApplications } from "#core/shared/funds/allocate";
import { chargePostedNotices, type PostedCharge } from "#core/shared/billing/posted-notices";
import { runPostedNotices, type OwnerNotice } from "../../scripts/lib/owner-notices";

const links = [
  { member_id: "m1", unit_id: "u1", member_type: "owner" },
  { member_id: "m2", unit_id: "u2", member_type: "owner" },
  { member_id: "m3", unit_id: "u3", member_type: "owner", end_date: "2026-06-30" },
  { member_id: "t1", unit_id: "u1", member_type: "tenant" },
];
const units = [{ id: "u1", unit_number: "12" }, { id: "u2", unit_number: "14" }, { id: "u3", unit_number: "16" }];
const names = new Map([["m1", "Ann Avery"], ["m2", "Ben Brook"]]);
const HOMES = paidAheadHomes(links, units, names, "2027-01-01");

describe("the homes and the list", () => {
  it("lists homes with a current owner, who receives the credit", () => {
    expect(HOMES.map((h) => [h.label, h.memberId, h.household])).toEqual([
      ["Unit 12", "m1", "Ann Avery"],
      ["Unit 14", "m2", "Ben Brook"],
    ]);
    expect(homeKey(" Unit 12 ")).toBe("12");
    expect(homeKey("#14")).toBe("14");
  });

  it("reads a paste: commas, tabs, a thousands comma, a header", () => {
    expect(parsePaidAheadPaste("Home,Amount,Note\n12, 420.00, paid Dec 3\n\n14\t$1,260.00\tQ1 check\nUnit 16, 1,200.00, Q1")).toEqual([
      { home: "12", amount: "420.00", note: "paid Dec 3" },
      { home: "14", amount: "$1,260.00", note: "Q1 check" },
      { home: "Unit 16", amount: "1,200.00", note: "Q1" },
    ]);
  });

  it("says what is wrong with each line", () => {
    const lines = readPaidAheadLines(
      [
        { home: "12", amount: "420", note: "" },
        { home: "99", amount: "400", note: "" },
        { home: "14", amount: "abc", note: "" },
        { home: "12", amount: "10", note: "" },
        { home: "14", amount: "0", note: "" },
      ],
      HOMES,
    );
    expect(lines.map((l) => l.problem)).toEqual([
      null,
      "No home 99 with an owner.",
      "Enter the amount, like 420.00.",
      "Unit 12 is already on line 1.",
      "The amount must be more than $0.00.",
    ]);
    expect(lines[0]).toMatchObject({ unitId: "u1", memberId: "m1", cents: 42000 });
    expect(readPaidAheadLines([{ home: "14", amount: "400", note: "" }], HOMES, new Set(["u2"]))[0]!.problem).toBe("Unit 14 already has a paid-ahead credit waiting for the board.");
  });

  it("words the batch, each line's reason and the summary", () => {
    expect(paidAheadPhrase(34, 1_428_000, "2027-01-01")).toBe("Post paid-ahead credits for 34 homes, $14,280.00 (paid before Jan 1, 2027)");
    expect(paidAheadReason("2027-01-01", "check 1182")).toBe("Paid before Jan 1, 2027 for dues from Jan 1, 2027: check 1182");
    expect(paidAheadSummary("2027-01-01", 34, 1_428_000)).toBe("Paid ahead for 2027: $14,280.00, 34 homes");
  });

  it("knows a batch on its approval, and nothing else", () => {
    expect(paidAheadBatchOf({ paidAhead: true, hold: true, items: [{ adjustmentId: "a1", memberId: "m1", unitId: "u1", cents: 42000 }] })).toMatchObject({ hold: true, items: [{ cents: 42000 }] });
    expect(paidAheadBatchOf(JSON.stringify({ paidAhead: true, items: [] }))).toMatchObject({ hold: false, items: [] });
    expect(paidAheadBatchOf([{ chargeId: "c1" }])).toBeNull();
    expect(paidAheadBatchOf(null)).toBeNull();
  });
});

// The January run. Live rate $420.00 (Operating $336.00 + Reserve $84.00).
// Ann paid $420.00 in December (the live rate), Ben $400.00 (the old rate),
// Cal $900.00 (more than a month).
describe("the January run applies each credit at the live rate", () => {
  const credit = (id: string, member: string, cents: number) =>
    broughtForwardCharges({ id, amountCents: -cents, feesCents: 0, memberId: member, unitId: null, fundId: null, reason: "Paid before Jan 1, 2027", year: 2027 }, {
      orgId: "o",
      postedDay: "2026-12-20",
      operatingFundId: "op",
    }).credit!;
  const credits = [credit("a1", "ann", 42000), credit("a2", "ben", 40000), credit("a3", "cal", 90000)];
  const allocations = credits.map((c, i) => ({ ...c.allocation, transaction: `t${i + 1}`, payment_request: null }));
  const jan = (member: string, fund: "op" | "res", cents: number, due = "2027-01-01") => ({
    id: `${member}-${fund}-${due}`,
    memberId: member,
    fundId: fund,
    remainingCents: cents,
    dueDate: due,
    requestType: "monthly_dues",
    createdAt: "2026-12-25",
  });
  const charges = ["ann", "ben", "cal"].flatMap((m) => [jan(m, "op", 33600), jan(m, "res", 8400), jan(m, "op", 33600, "2027-02-01"), jan(m, "res", 8400, "2027-02-01")]);
  const plans = planCreditApplications(heldCreditByTransaction(allocations), charges, "due_date_then_type", "op");
  const left = (member: string, due = "2027-01-01") => {
    const mine = charges.filter((c) => c.memberId === member && c.dueDate === due);
    const applied = plans.flatMap((p) => p.lines).filter((l) => mine.some((c) => c.id === l.chargeId)).reduce((s, l) => s + l.amountCents, 0);
    return mine.reduce((s, c) => s + c.remainingCents, 0) - applied;
  };

  it("leaves $0.00 on the home that paid the live rate and $20.00 on the one that paid the old rate", () => {
    expect(left("ann")).toBe(0);
    expect(left("ben")).toBe(2000);
  });

  it("carries a larger credit to February", () => {
    expect(left("cal")).toBe(0);
    expect(left("cal", "2027-02-01")).toBe(0);
    // The rest stays held as credit for March: the plan's lines without a charge move it off the held row.
    const applied = plans.filter((p) => p.memberId === "cal").flatMap((p) => p.lines).filter((l) => l.chargeId).reduce((s, l) => s + l.amountCents, 0);
    expect(90000 - applied).toBe(6000);
  });

  it("the new-bill notice says what the credit covered and what is left", () => {
    const ben: PostedCharge[] = [
      { id: "b-op", member: "ben", unit: "u2", request_type: "monthly_dues", title: "January dues", fund: "op", amount: 336, amount_remaining: 20, due_date: "2027-01-01", status: "partially_paid", credit_cents: 31600 },
      { id: "b-res", member: "ben", unit: "u2", request_type: "monthly_dues", title: "January dues", fund: "res", amount: 84, amount_remaining: 0, due_date: "2027-01-01", status: "paid", credit_cents: 8400 },
    ];
    // Ben's $400.00 covered Reserve's $84.00 and $316.00 of Operating's $336.00: $20.00 left.
    const [n] = chargePostedNotices(ben, [{ id: "ben" }], "2026-12-25", { op: "Operating", res: "Reserve savings" });
    expect(n).toMatchObject({ totalCents: 2000, billCents: 33600, coveredCents: 31600 });
    // The Reserve line was paid in full by the credit, so the bill tells the Operating charge it still has.
    expect(n!.message).toContain("Covered by your credit: $316.00. Left to pay: $20.00.");
    expect(n!.cta.label).toBe("Pay $20.00");
  });

  it("one charge, $400.00 of credit on a $420.00 bill: the words from the plan", () => {
    const [n] = chargePostedNotices(
      [{ id: "c1", member: "ben", unit: "u2", request_type: "monthly_dues", title: "January dues", fund: "op", amount: 420, amount_remaining: 20, due_date: "2027-01-01", status: "partially_paid", credit_cents: 40000 }],
      [{ id: "ben" }],
      "2026-12-25",
      { op: "Operating" },
    );
    expect(n!.subject).toBe("New bill: January dues, $420.00 due Jan 1, 2027");
    expect(n!.message).toBe("Operating $420.00. Covered by your credit: $400.00. Left to pay: $20.00. Due Jan 1, 2027.");
  });

  it("a bill the credit paid in full sends no new-bill notice", () => {
    expect(chargePostedNotices([{ id: "c1", member: "ann", request_type: "monthly_dues", amount: 420, amount_remaining: 0, due_date: "2027-01-01", status: "paid", credit_cents: 42000 }], [{ id: "ann" }], "2026-12-25")).toEqual([]);
  });
});

describe("Hold January notices until paid-ahead credits are posted", () => {
  const row = (member: string, unit: string, status: string, hold: boolean) => ({
    kind: "owner",
    status,
    amount: "-400.00",
    member,
    unit,
    approval: { lines: { paidAhead: true, hold, items: [] } },
  });

  it("holds the homes of waiting lines whose list holds, and no others", () => {
    const held = heldHomes([row("ben", "u2", "proposed", true), row("ann", "u1", "posted", true), row("cal", "u3", "proposed", false), { ...row("dee", "u4", "proposed", true), amount: "100.00" }]);
    expect([...held]).toEqual([holdKey("ben", "u2")]);
    expect(isHeldCharge({ member: "ben", unit: "u2" }, held)).toBe(true);
    expect(isHeldCharge({ member: "ben", unit: "u9" }, held)).toBe(false);
  });

  const bill = (id: string, member: string, unit: string, extra: Partial<PostedCharge> = {}): PostedCharge => ({
    id, member, unit, title: "January dues", request_type: "monthly_dues", amount: 420, amount_remaining: 420, due_date: "2027-01-01", status: "active", source: "schedule", ...extra,
  });
  async function run(input: { charges: PostedCharge[]; earlier: PostedCharge[]; held: Set<string> }) {
    const sent: Array<[string, OwnerNotice]> = [];
    const stamped: string[] = [];
    const heldIds: string[] = [];
    await runPostedNotices(
      { ...input, methods: [], memberIds: ["ann", "ben"], fundNames: {}, today: "2026-12-25", testMode: false, dryRun: false },
      {
        send: vi.fn(async (m: string, n: OwnerNotice) => (sent.push([m, n]), true)),
        stamp: async (ids) => {
          stamped.push(...ids);
          for (const c of input.earlier) if (ids.includes(c.id)) c.metadata = { ...(c.metadata as object), posted_notice_at: "now" };
        },
        hold: async (ids) => {
          heldIds.push(...ids);
          for (const c of input.earlier) if (ids.includes(c.id)) c.metadata = { ...(c.metadata as object), posted_notice_held: "2026-12-25" };
        },
        log: () => {},
      },
    );
    return { sent, stamped, heldIds };
  }

  it("sends no new-bill notice to a held home before its credit posts, then tells it once, with the credit applied", async () => {
    const ann = bill("ann-jan", "ann", "u1");
    const ben = bill("ben-jan", "ben", "u2");
    const all = [ann, ben];
    const held = new Set([holdKey("ben", "u2")]);

    const first = await run({ charges: [ann, ben], earlier: all, held });
    expect(first.sent.map(([m]) => m)).toEqual(["ann"]);
    expect(first.heldIds).toEqual(["ben-jan"]);

    // Still waiting for the board: the next run tells nobody and holds nothing again.
    const second = await run({ charges: [], earlier: all, held });
    expect(second.sent).toEqual([]);
    expect(second.heldIds).toEqual([]);

    // The board approved; the worker applied $400.00 of credit before the notices.
    ben.amount_remaining = 20;
    ben.status = "partially_paid";
    ben.credit_cents = 40000;
    const third = await run({ charges: [], earlier: all, held: new Set() });
    expect(third.sent.map(([m, n]) => [m, n.message])).toEqual([["ben", "January dues $420.00. Covered by your credit: $400.00. Left to pay: $20.00. Due Jan 1, 2027."]]);
    expect(third.stamped).toEqual(["ben-jan"]);
    expect((await run({ charges: [], earlier: all, held: new Set() })).sent).toEqual([]);
  });

  it("a dry run reports the hold and writes nothing", async () => {
    const log: string[] = [];
    const hold = vi.fn();
    const ben = bill("ben-jan", "ben", "u2");
    await runPostedNotices(
      { charges: [ben], earlier: [ben], held: new Set([holdKey("ben", "u2")]), methods: [], memberIds: ["ben"], fundNames: {}, today: "2026-12-25", testMode: false, dryRun: true },
      { send: vi.fn(), stamp: vi.fn(), hold, log: (l) => log.push(l) },
    );
    expect(hold).not.toHaveBeenCalled();
    expect(log.join("\n")).toMatch(/would hold 1 new-bill notice/);
  });
});
