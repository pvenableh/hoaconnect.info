/** The fund the billing worker's charges land in (docs/spec-funds.md §4, Q4). */
import { describe, expect, it } from "vitest";
import { lateFeeFundFor, scheduleFundFor } from "#core/shared/billing/schedule-fund";

const ORG = "org-1";
const funds = [
  { id: "op", organization: ORG, kind: "operating", status: "active" },
  { id: "res", organization: ORG, kind: "reserve", status: "active" },
  { id: "old", organization: ORG, kind: "other", status: "closed" },
  { id: "theirs", organization: "org-2", kind: "reserve", status: "active" },
];

describe("scheduleFundFor", () => {
  it("takes the schedule's open fund, and none reads as Operating (null)", () => {
    expect(scheduleFundFor(ORG, funds, "res")).toEqual({ ok: true, fund: "res" });
    expect(scheduleFundFor(ORG, funds, { id: "res" })).toEqual({ ok: true, fund: "res" });
    expect(scheduleFundFor(ORG, funds, null)).toEqual({ ok: true, fund: null });
  });
  it("refuses a closed fund, a foreign fund and one that is gone", () => {
    expect(scheduleFundFor(ORG, funds, "old")).toMatchObject({ ok: false });
    expect(scheduleFundFor(ORG, funds, "theirs")).toMatchObject({ ok: false });
    expect(scheduleFundFor(ORG, funds, "missing")).toMatchObject({ ok: false });
  });
});

describe("lateFeeFundFor", () => {
  it("is Operating, never the parent's fund", () => {
    expect(lateFeeFundFor(funds)).toBe("op");
  });
  it("is null when the community has no funds yet", () => {
    expect(lateFeeFundFor([])).toBeNull();
  });
});
