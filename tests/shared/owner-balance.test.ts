/** The three balance lines (docs/spec-payments-owner.md §5A, §5A.7): one model and one set of words. */
import { describe, it, expect } from "vitest";
import { balanceAnswer, balanceLineLabels, ownerBalanceFromRows, type OwnerBalance } from "#core/shared/money/owner-balance";
import { buildStatement, type AllocRow, type StatementCharge } from "#core/shared/receivables/statement";
import { buildStatementDoc } from "#core/shared/reporting/statement-pdf";

const when = { today: "2026-12-12", now: "2026-12-12T18:00:00.000Z" };
const charge = (id: string, over: Partial<StatementCharge> = {}): StatementCharge => ({
  id, title: id, amount: "400.00", dueDate: "2026-12-01", createdAt: "2026-11-20T10:00:00.000Z", status: "active", memberId: "m", ...over,
});
const pay = (chargeId: string | null, amount: string, over: Partial<AllocRow> = {}): AllocRow => ({ kind: chargeId ? "payment" : "credit", chargeId, amount, date: "2026-12-05", ...over });
const pending = (amount: string, fee = "0") => [{ id: "t", status: "pending", amount, convenience_fee: fee, date_created: "2026-12-11T00:00:00.000Z" }];
const balance = (over: Partial<Parameters<typeof ownerBalanceFromRows>[0]> = {}, at = when): OwnerBalance =>
  ownerBalanceFromRows({ charges: [], allocations: [], pending: [], quickbooks: null, operatingFundId: "op", ...over }, at);
const lines = (b: OwnerBalance) => balanceLineLabels(b).lines.map((l) => `${l.label} ${l.value}`);

describe("ownerBalance", () => {
  it("posted is what the charges still owe; on its way leaves the fee out; held credit comes off what is left", () => {
    const b = balance({
      charges: [charge("a", { amount: "650.00" })],
      allocations: [pay(null, "40.00")],
      pending: pending("406.00", "3.00"),
    });
    expect(b).toMatchObject({ postedCents: 65000, onItsWayCents: 40300, unappliedCents: 4000, leftCents: 20700, creditAfterCents: 0 });
    const s = buildStatement({ charges: [charge("a", { amount: "650.00" })], allocations: [pay(null, "40.00")], from: "0000-01-01", to: "9999-12-31", operatingFundId: "op" });
    expect(b.postedCents).toBe(s.closing + s.creditCents);
    expect(lines(b)).toEqual(["Posted balance $650.00", "On its way −$403.00", "Received, not yet applied −$40.00", "Left to pay $207.00"]);
    expect(balanceAnswer(b, "Oak Court")).toBe("You have $207.00 left to pay: $650.00 posted, $403.00 on its way, and $40.00 received but not yet applied.");
  });

  it("an owner who paid part of a bill not yet due: no negative balance anywhere, and the three lines agree with the statement", () => {
    const charges = [charge("jan", { amount: "250.00", amountPaid: "125.00", status: "partially_paid", dueDate: "2027-01-01", createdAt: "2026-12-01T00:00:00.000Z" })];
    const allocations = [pay("jan", "125.00")];
    const upToToday = buildStatement({ charges, allocations, from: "2026-01-01", to: when.today, operatingFundId: "op" });
    expect(upToToday.closing).toBe(12500);
    expect(upToToday.lines.map((l) => l.balanceCents)).toEqual([25000, 12500]);
    const b = balance({ charges, allocations });
    expect(b).toMatchObject({ postedCents: 12500, unappliedCents: 0, leftCents: 12500, notYetDueCents: 12500, notYetDueDay: "2027-01-01" });
    expect(balanceLineLabels(b).notes.map((n) => n.text)).toEqual(["Includes $125.00 not yet due (Jan 1)"]);
  });

  it("a charge lands the day it posted; an old one keeps its due day; one paid before either, that day", () => {
    const s = buildStatement({
      charges: [
        charge("later", { dueDate: "2027-01-01" }),
        charge("imported", { dueDate: "2026-03-01", createdAt: "2026-12-10T00:00:00.000Z" }),
        charge("copied", { dueDate: "2027-02-01", createdAt: "2026-12-10T00:00:00.000Z", amountPaid: "400.00", status: "paid" }),
      ],
      allocations: [pay("copied", "400.00", { date: "2026-11-15" })],
      from: "0000-01-01", to: "9999-12-31", operatingFundId: "op",
    });
    const days = Object.fromEntries(s.lines.filter((l) => l.kind === "charge").map((l) => [l.chargeId, l.date]));
    expect(days).toEqual({ later: "2026-11-20", imported: "2026-03-01", copied: "2026-11-15" });
    expect(s.lines.every((l) => l.balanceCents >= 0)).toBe(true);
  });

  it("says the credit left once the payments outrun the charges", () => {
    const b = balance({ charges: [charge("a", { amount: "250.00" })], pending: pending("403.00") });
    expect(b).toMatchObject({ leftCents: 0, creditAfterCents: 15300 });
    expect(balanceLineLabels(b).notes[0]!.text).toBe("$153.00 credit once your bank payment clears.");
  });

  it("all paid: every line at zero, and says so", () => {
    const b = balance({ charges: [charge("a", { amountPaid: "400.00", status: "paid" })], allocations: [pay("a", "400.00")] });
    expect(lines(b)).toEqual(["Posted balance $0.00", "On its way $0.00", "Received, not yet applied $0.00", "Left to pay $0.00"]);
    expect(balanceAnswer(b, "Oak Court")).toBe("You're all caught up: nothing left to pay.");
    expect(balanceAnswer(balance(), "Oak Court")).toBe("You have no charges with Oak Court.");
    expect(balance().everCharged).toBe(false);
  });

  describe("while QuickBooks leads", () => {
    const rows = {
      charges: [charge("mirror", { amount: "300.00", source: "quickbooks" }), charge("before", { amount: "900.00" })],
      allocations: [pay(null, "40.00", { refundRef: "qbo:r:1" }), pay(null, "70.00"), pay("before", "10.00")],
      pending: pending("100.00"),
    };

    it("counts the mirror's charges and credit only, nothing on its way, as of the last good sync", () => {
      const b = balance({ ...rows, quickbooks: { cdc_since: "2026-12-11T15:00:00.000Z", status: "live" } });
      expect(b).toMatchObject({ postedCents: 30000, onItsWayCents: 0, unappliedCents: 4000, leftCents: 26000, asOf: { day: "2026-12-11", stale: false } });
      expect(lines(b)[0]).toBe("Posted as of Dec 11 $300.00");
      expect(balanceAnswer(b, "Oak Court")).toMatch(/^As of Dec 11 \(QuickBooks' last update\), you have \$260\.00 left to pay/);
    });

    it("warns after 48 hours", () => {
      const b = balance({ ...rows, quickbooks: { cdc_since: "2026-12-09T15:00:00.000Z" } });
      expect(balanceLineLabels(b).notes.find((n) => n.key === "stale")).toMatchObject({ warn: true, text: expect.stringContaining("hasn't updated since Dec 9") });
      expect(balanceAnswer(b, "Oak Court")).toContain("QuickBooks hasn't updated since Dec 9.");
    });

    it("says it is loading, with no figure, before a good sync", () => {
      const b = balance({ ...rows, quickbooks: { cdc_since: null, status: "backfilling" } });
      expect(b.asOf.source).toBe("quickbooks_loading");
      expect(lines(b)).toEqual(["Posted balance Loading from QuickBooks", "On its way —", "Received, not yet applied —", "Left to pay —"]);
      expect(balanceAnswer(b, "Oak Court")).toBe("Your account is still loading from QuickBooks. Check My account later.");
    });
  });

  it("the statement PDF draws the same lines in the same words", () => {
    const b = balance({ charges: [charge("a", { amount: "650.00" })], allocations: [pay(null, "40.00")], pending: pending("403.00") });
    const statement = buildStatement({ charges: [charge("a", { amount: "650.00" })], allocations: [pay(null, "40.00")], from: "2026-01-01", to: when.today, operatingFundId: "op" });
    const base = { subject: "Owen", statement, fundNames: new Map<string, string>(), currency: (v?: number | null) => `$${(v ?? 0).toFixed(2)}`, fdate: (d?: string | null) => d ?? "" };
    const table = buildStatementDoc({ ...base, balance: b }).tables.find((t) => t.title === "Your balance")!;
    expect(table.body.slice(0, 3)).toEqual([["Posted balance", "$650.00"], ["On its way", "-$403.00"], ["Received, not yet applied", "-$40.00"]]);
    expect(table.foot).toEqual(["Left to pay", "$207.00"]);
    const past = buildStatementDoc({ ...base, past: true, to: "2026-11-30" });
    expect(past.tables.some((t) => t.title === "Your balance")).toBe(false);
    expect(past.kpis.at(-1)!.label).toBe("Balance on 2026-11-30");
  });
});
