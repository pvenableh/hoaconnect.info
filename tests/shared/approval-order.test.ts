/**
 * `/approvals`' order (docs/plan-ux-rollout.md W6.1): the rule waits on me
 * first, then what waits on others, then what is closed; the oldest request
 * leads inside the open groups, the newest decision among the closed.
 */
import { describe, it, expect } from "vitest";
import { approvalAge, approvalGroup, orderApprovals } from "#core/shared/money/approval-order";

const a = (id: string, state: string, canDecide: boolean, date_created: string | null, decided_at: string | null = null) => ({
  id,
  state,
  canDecide,
  date_created,
  decided_at,
});

describe("orderApprovals", () => {
  it("puts what waits on me first, oldest first", () => {
    const list = [
      a("others-old", "pending", false, "2026-11-01"),
      a("mine-new", "pending", true, "2026-12-09"),
      a("mine-old", "pending", true, "2026-12-01"),
      a("stuck", "cannot_approve", false, "2026-10-01"),
    ];
    expect(orderApprovals(list).map((x) => x.id)).toEqual(["mine-old", "mine-new", "stuck", "others-old"]);
  });

  it("sends closed approvals last, newest decision first", () => {
    const list = [
      a("done-old", "approved", false, "2026-09-01", "2026-09-05"),
      a("open", "pending", false, "2026-12-01"),
      a("done-new", "rejected", false, "2026-08-01", "2026-12-02"),
      a("replaced", "superseded", false, "2026-07-01"),
    ];
    expect(orderApprovals(list).map((x) => x.id)).toEqual(["open", "done-new", "done-old", "replaced"]);
  });

  it("does not count canDecide on a closed approval as waiting on me", () => {
    expect(approvalGroup(a("x", "approved", true, null))).toBe(2);
    expect(approvalGroup(a("y", "pending", true, null))).toBe(0);
  });

  it("keeps the given order for ties and missing dates, and does not mutate", () => {
    const list = [a("p", "pending", false, null), a("q", "pending", false, null)];
    const out = orderApprovals(list);
    expect(out.map((x) => x.id)).toEqual(["p", "q"]);
    expect(out).not.toBe(list);
  });
});

describe("approvalAge", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("reads as the queue's short age", () => {
    expect(approvalAge("2026-12-11T08:00:00Z", now)).toBe("today");
    expect(approvalAge("2026-12-10T08:00:00Z", now)).toBe("1 d");
    expect(approvalAge("2026-11-29T12:00:00Z", now)).toBe("12 d");
    expect(approvalAge(null, now)).toBe("");
  });
});
