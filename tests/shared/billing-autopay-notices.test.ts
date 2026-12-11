import { describe, it, expect } from "vitest";
import { autopayNotices, planAutopay, type AutopayAttempt, type AutopayNoticeRecord } from "#core/shared/billing/autopay";
import type { ChargeLike, MethodLike } from "#core/shared/billing/engine";

const AUTH = "2026-01-01T00:00:00.000Z";
const method = (over: Partial<MethodLike> = {}): MethodLike => ({ id: "pm1", member: "m1", is_autopay: true, status: "active", autopay_authorized_at: AUTH, ...over });
const charge = (over: Partial<ChargeLike> = {}): ChargeLike => ({
  id: "c1", member: "m1", unit: "u1", request_type: "monthly_dues", status: "active", amount: 300, amount_remaining: 300, due_date: "2026-05-01", source: "schedule", ...over,
});
const prior = (amountCents: number, over: Partial<AutopayAttempt> = {}): AutopayAttempt => ({
  member: "m1", date: "2026-04-01", status: "succeeded", amountCents, charges: ["old"], authorizedAt: AUTH, ...over,
});
const rec = (over: Partial<AutopayNoticeRecord>): AutopayNoticeRecord => ({
  member: "m1", kind: "ten_day", runOn: "2026-05-01", amountCents: 30000, charges: ["c1"], sentOn: "2026-04-21", ...over,
});

describe("autopayNotices", () => {
  it("the first run gets a 10-day notice, with the date and amount", () => {
    expect(autopayNotices([method()], [charge()], {}, "2026-04-21")).toEqual([
      { kind: "ten_day", member: "m1", method: "pm1", runOn: "2026-05-01", amountCents: 30000, charges: ["c1"], to: "owner" },
    ]);
  });

  it("an unchanged amount gets no 10-day notice, only the 3-day reminder", () => {
    const history = { attempts: [prior(30000)] };
    expect(autopayNotices([method()], [charge()], history, "2026-04-21")).toEqual([]);
    expect(autopayNotices([method()], [charge()], history, "2026-04-28")).toEqual([
      expect.objectContaining({ kind: "three_day", runOn: "2026-05-01", amountCents: 30000 }),
    ]);
  });

  it("a changed amount gets the 10-day notice", () => {
    expect(autopayNotices([method()], [charge({ amount_remaining: 350 })], { attempts: [prior(30000)] }, "2026-04-21")).toEqual([
      expect.objectContaining({ kind: "ten_day", amountCents: 35000 }),
    ]);
  });

  it("sends nothing twice: a notice already sent, and its reminder, are not repeated", () => {
    const history = { attempts: [prior(20000)], notices: [rec({}), rec({ kind: "three_day", sentOn: "2026-04-28" })] };
    expect(autopayNotices([method()], [charge()], history, "2026-04-29")).toEqual([]);
  });

  it("the 3-day reminder follows a 10-day notice, three days before the run", () => {
    const history = { attempts: [], notices: [rec({})] };
    expect(autopayNotices([method()], [charge()], history, "2026-04-27")).toEqual([]);
    expect(autopayNotices([method()], [charge()], history, "2026-04-28")).toEqual([expect.objectContaining({ kind: "three_day", runOn: "2026-05-01" })]);
  });

  it("a charge posted inside the window moves the run to notice + 10 days and holds its late fee", () => {
    const rows = [charge({ due_date: "2026-05-01" })];
    const today = "2026-04-26";
    const plan = planAutopay(today, [method()], rows, { attempts: [prior(20000)] });
    expect(plan.notices).toEqual([expect.objectContaining({ kind: "ten_day", runOn: "2026-05-06" })]);
    expect(plan.runs).toEqual([]);

    // On the due date the charge is due but waits for the moved run: held, not late.
    const sent = { attempts: [prior(20000)], notices: [rec({ runOn: "2026-05-06", sentOn: today })] };
    const due = planAutopay("2026-05-02", [method()], rows, sent);
    expect(due.runs).toEqual([]);
    expect(due.held).toEqual(["c1"]);
    // On the moved day it runs.
    expect(planAutopay("2026-05-06", [method()], rows, sent).runs).toEqual([expect.objectContaining({ charges: ["c1"], runOn: "2026-05-06" })]);
  });

  it("a run over the ceiling tells the owner and the treasurer once, and charges nothing", () => {
    const m = method({ autopay_ceiling: 200 });
    const notices = autopayNotices([m], [charge()], { attempts: [prior(30000)] }, "2026-05-01");
    expect(notices).toEqual([expect.objectContaining({ kind: "over_ceiling", to: "owner_and_treasurer", amountCents: 30000 })]);
    expect(planAutopay("2026-05-01", [m], [charge()], { attempts: [prior(30000)] }).runs).toEqual([]);
    expect(autopayNotices([m], [charge()], { attempts: [prior(30000)], notices: [rec({ kind: "over_ceiling" })] }, "2026-05-02")).toEqual([]);
  });

  it("a failed retry stops and tells the owner and the treasurer once", () => {
    const failed = prior(30000, { date: "2026-05-01", status: "failed", charges: ["c1"] });
    const retry = prior(30000, { date: "2026-05-04", retryOf: "2026-05-01", status: "failed", charges: ["c1"] });
    const notices = autopayNotices([method()], [charge()], { attempts: [failed, retry] }, "2026-05-04");
    expect(notices).toEqual([expect.objectContaining({ kind: "failed_stop", to: "owner_and_treasurer", runOn: "2026-05-01" })]);
    const done = { attempts: [failed, retry], notices: [rec({ kind: "failed_stop", runOn: "2026-05-01" })] };
    expect(autopayNotices([method()], [charge()], done, "2026-05-05")).toEqual([]);
  });

  it("a retry needs no new 10-day notice; the owner hears of the first failure once", () => {
    const failed = prior(30000, { date: "2026-05-01", status: "failed", charges: ["c1"] });
    expect(autopayNotices([method()], [charge()], { attempts: [failed] }, "2026-05-01")).toEqual([
      expect.objectContaining({ kind: "failed_retry", to: "owner", runOn: "2026-05-01", amountCents: 30000, charges: ["c1"] }),
    ]);
    const told = { attempts: [failed], notices: [rec({ kind: "failed_retry", runOn: "2026-05-01" })] };
    expect(autopayNotices([method()], [charge()], told, "2026-05-04")).toEqual([]);
    expect(planAutopay("2026-05-04", [method()], [charge()], told).runs).toEqual([expect.objectContaining({ retryOf: "2026-05-01" })]);
  });

  it("the charges a run takes today are held from today's late fees", () => {
    const plan = planAutopay("2026-05-01", [method()], [charge()], { attempts: [prior(30000)] });
    expect(plan.runs).toHaveLength(1);
    expect(plan.held).toEqual(["c1"]);
  });
});

describe("autopayAuthorizationText", () => {
  it("names the community, method, scope, ceiling, the 10-day notice and the retry", async () => {
    const { autopayAuthorizationText } = await import("#core/shared/billing/autopay-authorization");
    const t = autopayAuthorizationText({ orgName: "Oak HOA", scope: "dues", ceiling: 400, methodLabel: "Visa ending 4242" });
    expect(t).toContain("Oak HOA");
    expect(t).toContain("Visa ending 4242");
    expect(t).toContain("monthly dues");
    expect(t).toContain("$400.00");
    expect(t).toContain("10 days");
    expect(t).toContain("once more 3 days later");
    expect(autopayAuthorizationText({ orgName: "Oak HOA", scope: "all", methodLabel: "x" })).toContain("assessments");
  });
});
