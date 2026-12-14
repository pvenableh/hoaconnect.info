import { describe, it, expect } from "vitest";
import { activityAmount } from "#core/shared/money/activity-amount";

describe("a recent-activity amount", () => {
  it("reads + for money in and − for money out", () => {
    expect(activityAmount({ kind: "in", state: "done" })).toEqual({ sign: "+", tone: "in" });
    expect(activityAmount({ kind: "in", state: "pending" })).toEqual({ sign: "+", tone: "in" });
    expect(activityAmount({ kind: "out" })).toEqual({ sign: "−", tone: "out" });
  });
  it("a returned or failed payment moved no money: no sign, never green", () => {
    expect(activityAmount({ kind: "in", state: "failed" })).toEqual({ sign: "", tone: "void" });
    expect(activityAmount({ kind: "out", state: "failed" })).toEqual({ sign: "", tone: "void" });
  });
});
