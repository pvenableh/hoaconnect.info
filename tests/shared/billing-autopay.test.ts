/**
 * What autopay charges next (docs/spec-payments-owner.md §4.2, §4.8), and the
 * total-not-subtotal comparison behind the 10-day notice and the ceiling (§4.6).
 */
import { describe, it, expect } from "vitest";
import {
  attemptsFromIntents,
  autopayQuote,
  nextAutopayRun,
  planAutopay,
  type AutopayAttempt,
  type AutopaySchedule,
  type PriceAutopay,
} from "#core/shared/billing/autopay";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";
import type { ChargeLike, MethodLike } from "#core/shared/billing/engine";

const AUTH = "2026-01-01T00:00:00.000Z";
const method = (over: Partial<MethodLike> = {}): MethodLike => ({ id: "pm1", member: "m1", is_autopay: true, status: "active", type: "us_bank_account", autopay_authorized_at: AUTH, ...over });
const charge = (over: Partial<ChargeLike> = {}): ChargeLike => ({
  id: "c1", member: "m1", request_type: "monthly_dues", status: "active", amount: 400, amount_remaining: 400, due_date: "2026-05-20", ...over,
});
const prior = (amountCents: number, over: Partial<AutopayAttempt> = {}): AutopayAttempt => ({
  member: "m1", date: "2026-04-01", status: "succeeded", amountCents, charges: ["old"], authorizedAt: AUTH, ...over,
});
const price: PriceAutopay = (m, list) =>
  autopayQuote(list, m.type, { communityState: null, fee: DEFAULT_FEE_SETTINGS, order: "due_date_then_type", operatingFundId: null });
const schedule: AutopaySchedule = { id: "s1", member: "m1", title: "Dues", amount: 400, frequency: "monthly", start_date: "2026-01-01", last_generated_period: "2026-05", status: "active" };

describe("nextAutopayRun", () => {
  it("takes the charges due on the earliest day ahead, priced with the fee", () => {
    const next = nextAutopayRun([method()], [charge(), charge({ id: "c2", due_date: "2026-06-20" })], { attempts: [prior(40323)] }, "2026-05-02", price);
    expect(next).toMatchObject({ runOn: "2026-05-20", subtotalCents: 40000, feeCents: 323, totalCents: 40323, chargeIds: ["c1"], estimate: false, held: null });
  });

  it("with nothing posted, the next scheduled dues, as an estimate", () => {
    const next = nextAutopayRun([method()], [], {}, "2026-05-21", price, [schedule]);
    expect(next).toMatchObject({ runOn: "2026-06-01", totalCents: 40323, chargeIds: [], estimate: true, held: null });
  });

  it("dues only skips an assessment; everything takes it", () => {
    const charges = [charge({ id: "a1", request_type: "assessment", amount_remaining: 250, due_date: "2026-05-10" })];
    const history = { attempts: [prior(25300)] };
    expect(nextAutopayRun([method()], charges, history, "2026-05-02", price)).toBeNull();
    expect(nextAutopayRun([method({ autopay_scope: "all" })], charges, history, "2026-05-02", price)).toMatchObject({ chargeIds: ["a1"], totalCents: 25300 });
  });

  it("says when the run would pass the monthly ceiling", () => {
    // $400 fits under $402, $403 with the fee does not.
    const next = nextAutopayRun([method({ autopay_ceiling: 402 })], [charge()], { attempts: [prior(40300)] }, "2026-05-02", price);
    expect(next?.held).toBe("over_ceiling");
  });

  it("says when it waits for the 10-day notice, and moves the day", () => {
    const next = nextAutopayRun([method()], [charge({ due_date: "2026-05-05" })], {}, "2026-05-02", price);
    expect(next).toMatchObject({ held: "waiting_notice", runOn: "2026-05-12" });
  });

  it("nothing for a method with no written authorization", () => {
    expect(nextAutopayRun([method({ autopay_authorized_at: null })], [charge()], {}, "2026-05-02", price)).toBeNull();
  });
});

describe("totals, not subtotals (§4.6)", () => {
  const history = { attempts: [prior(40000)] };

  it("a fee change alone is a changed amount: 10 days' notice with the new total", () => {
    const plan = planAutopay("2026-05-02", [method()], [charge()], history, { price });
    expect(plan.notices).toEqual([expect.objectContaining({ kind: "ten_day", amountCents: 40323 })]);
  });

  it("the same total as last time needs no 10-day notice and runs on the due day", () => {
    const plan = planAutopay("2026-05-20", [method()], [charge()], { attempts: [prior(40323)] }, { price });
    expect(plan.notices).toEqual([]);
    expect(plan.runs).toEqual([expect.objectContaining({ totalCents: 40323, subtotalCents: 40000, total: 403.23 })]);
  });

  it("the month's ceiling counts what ran under an earlier authorization", () => {
    const earlier = prior(40300, { date: "2026-05-01", authorizedAt: "2025-01-01T00:00:00Z" });
    const plan = planAutopay("2026-05-20", [method({ autopay_ceiling: 500 })], [charge()], { attempts: [earlier] }, { price });
    expect(plan.runs).toEqual([]);
    expect(plan.notices.map((n) => n.kind)).toContain("over_ceiling");
  });

  it("the record of a past run is what Stripe charged, its ids read across keys", () => {
    const [a] = attemptsFromIntents([
      { status: "succeeded", amount: 40300, metadata: { member_id: "m1", autopay_date: "2026-05-01", autopay_subtotal_cents: "40000", charge_ids: "a,b", charge_ids_2: "c" } },
    ]);
    expect(a).toMatchObject({ amountCents: 40300, charges: ["a", "b", "c"] });
  });
});
