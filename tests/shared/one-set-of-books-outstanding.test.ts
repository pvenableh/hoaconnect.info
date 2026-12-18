/**
 * Spec one-set-of-books B.2 (outstanding): one community's charges go through every former
 * outstanding caller (hub, desk, aging by household and by home, Home's tiles, the Money glance,
 * the owner's balance, the member panel and email merge, search and the AI prompt's past-due
 * count, the Units page) and give one answer. Made-up ids and amounts only.
 */
import { describe, it, expect } from "vitest";
import { openCharges, owedCents, summariseMoney } from "#core/shared/money/summary";
import { agingByUnit, delinquencyAging, mergeAging, pastDueOf } from "#core/shared/reporting/ledger";
import { outstandingCharges, owed } from "#core/shared/home/glances";
import { memberStanding, withBalances } from "#core/shared/money/member-balance";
import { memberRecordFrom } from "#core/shared/members/record";
import { noHomeOwed, unitTiles, unitsSummary, type TileLink } from "#core/shared/units/unit-tiles";
import { INTENTS } from "#core/shared/search/intents";

const TODAY = "2026-12-17";
const charge = (id: string, over: Record<string, unknown>) => ({
  id, status: "active", member: "m1", unit: "u1", fund: null, source: null, amount: 100, amount_paid: 0, amount_remaining: 100, due_date: "2026-12-01", ...over,
});
const charges = [
  charge("c1", {}), // past due
  charge("c2", { status: "partially_paid", amount: 200, amount_paid: 50, amount_remaining: 150, due_date: TODAY }), // due today: not past due yet
  charge("c3", { member: "m2", unit: "u2", status: "overdue", amount: 300, amount_remaining: 300, due_date: "2026-09-01" }),
  charge("c4", { member: "m2", unit: "u2", status: "draft", amount: 500, amount_remaining: 500 }), // never owed
  charge("c5", { member: "m3", unit: null, amount: 80, amount_remaining: 80, due_date: "2027-01-01" }), // no home
  charge("c6", { status: "paid", amount_paid: 100, amount_remaining: 0 }),
  charge("c7", { member: "m2", unit: "u2", source: "quickbooks", amount: 60, amount_remaining: 60, due_date: "2026-11-01" }), // the mirror's
  charge("c8", { member: "m1", amount: 40, amount_paid: 0, amount_remaining: null, due_date: "2027-02-01" }), // no remaining written
] as any[];
const credit = [{ member: "m1", payment_request: null, kind: "credit", amount: 40, refund_ref: null }] as any[];
const GROSS = 100 + 150 + 300 + 80 + 60 + 40;
const members = [{ id: "m1" }, { id: "m2" }, { id: "m3" }];
const owner = (id: string, first: string) => ({ id, first_name: first, last_name: "Test", member_type: "owner" });
const links: TileLink[] = [
  { unit_id: "u1", member_id: owner("m1", "Ana"), is_primary_unit: true },
  { unit_id: "u2", member_id: owner("m2", "Ben"), is_primary_unit: true },
];
const units = [{ id: "u1", unit_number: "1A", status: "active" }, { id: "u2", unit_number: "2A", status: "active" }];
const everyone = () => ({ id: "all", name: "all" });

describe("outstanding: one answer from every former caller", () => {
  it("the hub, aging by household and by home, Home's list and the Money glance read the same total", () => {
    const hub = summariseMoney({ today: TODAY, allocations: [], charges }).outstanding.amount;
    expect(hub).toBe(GROSS);
    expect(delinquencyAging(charges, TODAY, everyone).totals.outstanding).toBe(GROSS);
    expect(agingByUnit(charges, TODAY).totals.outstanding).toBe(GROSS);
    expect(mergeAging([delinquencyAging(charges, TODAY, everyone)]).totals.outstanding).toBe(GROSS);
    expect(outstandingCharges(charges).reduce((s, c) => s + owed(c), 0)).toBe(GROSS);
    expect(openCharges(charges).reduce((s, c) => s + owedCents(c), 0)).toBe(GROSS * 100);
  });

  it("a draft is never owed, and a charge with no remaining written is owed amount less paid", () => {
    const ids = openCharges(charges).map((c) => c.id);
    expect(ids).not.toContain("c4");
    expect(ids).toContain("c8");
  });

  it("past due means after the due day, by the same rule everywhere", () => {
    const aging = delinquencyAging(charges, TODAY, everyone).totals;
    const late = pastDueOf(charges, TODAY);
    expect(late.total).toBe(100 + 300 + 60); // c2 is due today, not late
    expect(late.count).toBe(3);
    expect(aging.outstanding - aging.current).toBe(late.total);
    // Home's tile and meter read the hub's `aging`, the Money glance the same.
    expect(late.rows.reduce((s, r) => s + r.owed, 0)).toBe(late.total);
  });

  it("search's past-due answer and the prompt's count are that same set", () => {
    const intent = INTENTS.find((i) => i.id === "past_due")!;
    const answer = intent.answer({ facts: { org: { timezone: "America/Chicago" }, pastDue: charges.filter((c) => c.due_date <= TODAY) }, viewer: {} as never, q: "", now: new Date("2026-12-17T18:00:00Z") })!;
    expect(answer.text).toContain("2 accounts are past due, $460.00 in all");
    expect(pastDueOf(charges, TODAY, (c) => ({ id: String(c.unit ?? c.member), name: "" })).rows).toHaveLength(2);
  });

  it("one owner's balance is net of their credit; the community figure is gross", () => {
    const m1 = charges.filter((c) => c.member === "m1");
    const standing = memberStanding(m1, credit, { now: Date.parse(`${TODAY}T12:00:00Z`) });
    expect(standing.balance).toBe(100 + 150 + 40 - 40);
    // The member panel and email merge read the same rows through the same owner.
    expect(memberRecordFrom({ member: { id: "m1" }, terms: [], charges: m1, requests: [], allocations: credit }, null).balance).toBe(standing.balance);
    const merged = withBalances(members, openCharges(charges), credit);
    expect(merged.map((m) => m.outstanding_balance)).toEqual([250, 360, 80]);
    expect(merged.reduce((s, m) => s + m.outstanding_balance, 0) + 40).toBe(GROSS);
  });

  it("the Units page total is the hub's outstanding: tiles plus the owner with no home", () => {
    const tiles = unitTiles(units, links, TODAY, charges);
    expect(tiles.map((t) => t.balance)).toEqual([290, 360]);
    expect(noHomeOwed(units, links, TODAY, charges)).toBe(80);
    expect(unitsSummary(tiles, noHomeOwed(units, links, TODAY, charges)).owed).toBe(GROSS);
  });

  it("while QuickBooks leads every board total leaves out the app's own charges", () => {
    const leads = { leads: true };
    expect(summariseMoney({ today: TODAY, allocations: [], charges, leads: true }).outstanding.amount).toBe(60);
    expect(delinquencyAging(charges, TODAY, everyone, leads).totals.outstanding).toBe(60);
    expect(agingByUnit(charges, TODAY, leads).totals.outstanding).toBe(60);
    expect(pastDueOf(charges, TODAY, undefined, leads).total).toBe(60);
    expect(memberStanding(charges, 0, { leads: true }).balance).toBe(60);
    const tiles = unitTiles(units, links, TODAY, charges, leads);
    expect(unitsSummary(tiles, noHomeOwed(units, links, TODAY, charges, leads)).owed).toBe(60);
  });
});
