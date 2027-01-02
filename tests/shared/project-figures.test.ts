/** The figures and charts of one project (core/shared/projects/figures.ts). Made-up data. */
import { describe, expect, it } from "vitest";
import { eventsByKind, moneyTicks, paidByVendor, smoothPath, spanWords, spendOverTime, webLink } from "#core/shared/projects/figures";

describe("spendOverTime", () => {
  it("adds up by day, in date order, to the cent", () => {
    expect(spendOverTime([{ date: "2023-02-01", amount: 0.2 }, { date: "2023-01-01", amount: 10 }, { date: "2023-02-01", amount: 0.1 }])).toEqual([
      { date: "2023-01-01", paid: 10, total: 10 },
      { date: "2023-02-01", paid: 0.3, total: 10.3 },
    ]);
    expect(spendOverTime(null)).toEqual([]);
  });
});

describe("eventsByKind", () => {
  it("calls a wizard's dates by their own names, and a plain or changed one by its type", () => {
    const kinds = eventsByKind([{ type: "other", kind_hint: "start" }, { type: "other", kind_hint: "start" }, { type: "other", kind_hint: "warranty" }, { type: "other", kind_hint: "notice" }, { type: "other" }, { type: "inspection", kind_hint: "start" }]);
    expect(kinds.map((k) => [k.label, k.count])).toEqual([["Starts", 2], ["Inspection", 1], ["Notice", 1], ["Other", 1], ["Warranty", 1]]);
  });
  it("counts each kind, most first, and puts an unknown kind with Other", () => {
    expect(eventsByKind([{ type: "meeting" }, { type: "meeting" }, { type: "payment" }, { type: "odd" }, { type: null }]).map((k) => [k.label, k.count])).toEqual([
      ["Meetings", 2], ["Other", 1], ["Payment day", 1], ["Work", 1],
    ]);
  });
});

describe("spanWords", () => {
  it("says days, weeks, months, then years", () => {
    expect(spanWords("2023-01-01", "2023-01-01")).toBe("1 day");
    expect(spanWords("2023-01-01", "2023-01-28")).toBe("4 weeks");
    expect(spanWords("2022-11-29", "2023-05-25")).toBe("6 months");
    expect(spanWords("2020-01-01", "2023-01-01")).toBe("3 years");
    expect(spanWords("2022-06-21", "2027-01-01")).toBe("4.5 years");
  });
  it("is silent without both days, or when they are the wrong way round", () => {
    expect(spanWords("2023-01-01", null)).toBeNull();
    expect(spanWords("2023-02-01", "2023-01-01")).toBeNull();
  });
});

describe("paidByVendor", () => {
  it("adds up each vendor and keeps what names none", () => {
    expect([...paidByVendor([{ vendorId: "a", amount: 1.1 }, { vendorId: null, amount: 5 }, { vendorId: "a", amount: 2.2 }])]).toEqual([["a", 3.3], ["", 5]]);
  });
});

describe("moneyTicks", () => {
  it("covers the largest figure in even steps", () => {
    expect(moneyTicks(227224.3)).toEqual([0, 100000, 200000, 300000]);
    expect(moneyTicks(57.04)).toEqual([0, 20, 40, 60]);
    expect(moneyTicks(0)).toEqual([0]);
  });
});

describe("webLink", () => {
  it("links a bare address and refuses anything that is not the web", () => {
    expect(webLink("example.com")).toBe("https://example.com/");
    expect(webLink("javascript:alert(1)")).toBeNull();
    expect(webLink("")).toBeNull();
  });
});

describe("smoothPath", () => {
  it("passes through every point and never leaves the range between two of them", () => {
    const pts = [{ x: 0, y: 100 }, { x: 10, y: 90 }, { x: 11, y: 20 }, { x: 60, y: 20 }, { x: 80, y: 0 }];
    const curves = smoothPath(pts).split("C").slice(1).map((c) => c.split(/[ ,]/).map(Number));
    expect(curves.map((c) => [c[4], c[5]])).toEqual(pts.slice(1).map((p) => [p.x, p.y]));
    curves.forEach((c, i) => {
      for (const y of [c[1]!, c[3]!]) {
        expect(y).toBeLessThanOrEqual(Math.max(pts[i]!.y, pts[i + 1]!.y));
        expect(y).toBeGreaterThanOrEqual(Math.min(pts[i]!.y, pts[i + 1]!.y));
      }
    });
    expect(smoothPath([])).toBe("");
  });
});
