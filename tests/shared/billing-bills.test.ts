// The owner's bills (docs/spec-payments-owner.md §2.1, §2.7).
import { describe, expect, it } from "vitest";
import { allBills, billsOf, payerBooks, tickedChargeIds, tickedOwesCents, type BillCharge } from "#core/shared/billing/bills";

const TODAY = "2026-12-13";
const HOME = { id: "u-4b", label: "Unit 4B" };
const ch = (id: string, cents: number, dueDate: string | null, over: Partial<BillCharge> = {}): BillCharge => ({
  id,
  title: "December dues",
  requestType: "monthly_dues",
  fundId: null,
  fundName: "Operating",
  unitId: "u-4b",
  unitLabel: "Unit 4B",
  dueDate,
  remainingCents: cents,
  creditCoversCents: 0,
  status: "active",
  payable: true,
  onItsWay: false,
  ...over,
});
const book = (charges: BillCharge[], creditCents = 0) =>
  billsOf(charges, { today: TODAY, payerKey: "self", order: "due_date_then_type", creditCents, home: HOME });

const OPERATING = ch("op", 32000, "2026-12-01");
const RESERVE = ch("res", 8000, "2026-12-01", { fundName: "Reserve savings" });
const ROOF = ch("roof", 25000, TODAY, { title: "Roof assessment", requestType: "assessment", fundName: "Roof" });
const JAN = ch("jan", 40000, "2027-01-01");

describe("billsOf", () => {
  it("dues split over two funds are one bill with a line per fund", () => {
    const [bill, ...rest] = allBills(book([OPERATING, RESERVE]));
    expect(rest).toEqual([]);
    expect(bill).toMatchObject({ title: "December dues", state: "overdue", owesCents: 40000 });
    expect(bill!.lines.map((l) => [l.label, l.owesCents])).toEqual([
      ["Operating", 32000],
      ["Reserve savings", 8000],
    ]);
  });

  it("an assessment on another day is its own bill; upcoming bills are not ticked", () => {
    const b = book([JAN, ROOF, OPERATING, RESERVE]);
    expect(allBills(b).map((x) => [x.title, x.state])).toEqual([
      ["December dues", "overdue"],
      ["Roof assessment", "due"],
      ["January dues", "upcoming"],
    ]);
    expect(b.byUnit).toBe(false);
    expect(b.defaultTicked).toEqual([allBills(b)[0]!.key, allBills(b)[1]!.key]);
    expect(tickedChargeIds(b, b.defaultTicked)).toEqual(["op", "res", "roof"]);
    expect(tickedOwesCents(b, b.defaultTicked)).toBe(65000);
    expect(b).toMatchObject({ dueNowCents: 65000, upcomingCents: 40000 });
  });

  it("a late fee joins the bill of the charge it is on, whatever day it was posted", () => {
    const fee = ch("late", 2500, "2026-12-11", { requestType: "late_fee", title: "Late fee — due Dec 1", parentId: "op" });
    const [bill, ...rest] = allBills(book([OPERATING, fee]));
    expect(rest).toEqual([]);
    expect(bill).toMatchObject({ title: "December dues", dueDate: "2026-12-01" });
    expect(bill!.lines.map((l) => [l.label, l.kind])).toEqual([
      ["Operating", "charge"],
      ["Late fee on December dues", "late_fee"],
    ]);
  });

  it("two units are two groups, the home first; a charge with no unit is on the home", () => {
    const b = book([ch("b", 100, "2026-12-01", { unitId: "u-12", unitLabel: "Unit 12" }), ch("a", 100, "2026-12-01", { unitId: null, unitLabel: null })]);
    expect(b.byUnit).toBe(true);
    expect(b.groups.map((g) => [g.unitLabel, g.bills.flatMap((x) => x.lines.map((l) => l.chargeId))])).toEqual([
      ["Unit 4B", ["a"]],
      ["Unit 12", ["b"]],
    ]);
  });

  it("on its way, covered and not online come after what can be paid, in that order", () => {
    const b = book([
      ch("qbo", 100, "2026-10-01", { payable: false }),
      ch("cov", 100, "2026-11-01", { creditCoversCents: 100 }),
      ch("way", 100, "2026-09-01", { onItsWay: true }),
      ch("pay", 100, "2027-02-01"),
      ch("nodate", 100, null),
    ]);
    expect(allBills(b).map((x) => x.state)).toEqual(["upcoming", "on_its_way", "covered", "not_online", "due"]);
    expect(allBills(b)[1]!.chargeIds).toEqual([]);
    expect(b.defaultTicked).toEqual(["self|u-4b|-nodate"]);
  });

  it("a partly paid line and credit covering part of a bill", () => {
    const [bill] = allBills(book([ch("part", 12000, "2026-12-01", { amountCents: 40000, creditCoversCents: 4000 })], 4000));
    expect(bill).toMatchObject({ owesCents: 8000 });
    expect(bill!.lines[0]).toMatchObject({ ofCents: 40000, creditCents: 4000 });
  });

  it("titles", () => {
    const fine = ch("fine", 100, "2026-12-01", { title: "Parking fine", requestType: "other" });
    const gate = ch("gate", 100, "2026-12-01", { title: "Gate key", requestType: "other" });
    expect(allBills(book([OPERATING, fine]))[0]!.title).toBe("December dues and parking fine");
    expect(allBills(book([OPERATING, fine, gate]))[0]!.title).toBe("3 charges");
  });

  it("an opening balance's two lines read once", () => {
    const opening = { requestType: "balance_forward", dueDate: TODAY } as const;
    const bal = ch("bal", 45000, TODAY, { ...opening, title: "Balance brought forward" });
    const fees = ch("fees", 2500, TODAY, { ...opening, title: "Balance brought forward, fees and interest" });
    expect(allBills(book([bal, fees]))[0]!.title).toBe("Balance brought forward, fees and interest");
    expect(allBills(book([bal, ch("bal2", 100, TODAY, { ...opening, title: "Balance brought forward" })]))[0]!.title).toBe(
      "Balance brought forward",
    );
  });
});

describe("payerBooks", () => {
  it("keeps each managed owner's bills apart, with their own payerKey", () => {
    const books = payerBooks(
      {
        credit: 40,
        units: [{ id: "u-4b", label: "Unit 4B", home: true }],
        charges: [
          { id: "mine", title: "December dues", status: "active", request_type: "monthly_dues", amount: "400.00", due_date: "2026-12-01", unit: HOME, credit_covers: 40 },
          { id: "hers", title: "December dues", status: "active", request_type: "monthly_dues", amount: "250.00", due_date: "2026-12-01", unit: { id: "u-2", label: "Unit 2" }, for_owner: { name: "Jane Smith", unit: "2", memberId: "m-jane" } },
        ],
      },
      TODAY,
    );
    expect(books.map((b) => [b.payerKey, b.name, b.book.dueNowCents, b.book.creditCents])).toEqual([
      ["self", null, 36000, 4000],
      ["m-jane", "Jane Smith · Unit 2", 25000, 0],
    ]);
  });
});
