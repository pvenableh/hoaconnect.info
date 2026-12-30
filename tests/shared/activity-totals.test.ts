/**
 * The Activity page's totals (core/shared/email/activity-totals.ts): people, from grouped
 * reads, so the rows a screen has loaded cannot change them.
 */
import { describe, it, expect } from "vitest";
import { numberOf, peopleRate, totalsFromGroups } from "#core/shared/email/activity-totals";

describe("totalsFromGroups", () => {
  const groups = [
    { event: "delivered", count: "40", countDistinct: { email: "38" } },
    { event: "open", count: "90", countDistinct: { email: "25" } },
    { event: "click", count: "10", countDistinct: { email: "4" } },
    { event: "bounce", count: "2", countDistinct: { email: "2" } },
    { event: "processed", count: "40", countDistinct: { email: "38" } },
    { event: "unsubscribe", count: "1", countDistinct: { email: "1" } },
    { event: "group_unsubscribe", count: "1", countDistinct: { email: "1" } },
  ];

  it("counts people for each kind and every event for the total", () => {
    expect(totalsFromGroups(groups)).toEqual({
      events: 184,
      delivered: 38,
      opened: 25,
      clicked: 4,
      bounced: 2,
      dropped: 0,
      spam: 0,
      unsubscribed: 2,
    });
  });

  it("is the same whatever order the groups arrive in, and does not read any loaded rows", () => {
    expect(totalsFromGroups([...groups].reverse())).toEqual(totalsFromGroups(groups));
  });

  it("reads nothing as zero people, not a failure", () => {
    expect(totalsFromGroups([]).events).toBe(0);
  });
});

describe("numberOf", () => {
  it("reads Directus's text, a one-field object, and junk", () => {
    expect(numberOf("12")).toBe(12);
    expect(numberOf({ member: "7" })).toBe(7);
    expect(numberOf(undefined)).toBe(0);
    expect(numberOf("x")).toBe(0);
  });
});

describe("peopleRate", () => {
  it("is null with nobody to divide by", () => {
    expect(peopleRate(0, 0)).toBeNull();
    expect(peopleRate(1, 4)).toBe(0.25);
  });
});
