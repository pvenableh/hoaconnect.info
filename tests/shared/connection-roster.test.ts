/**
 * Matching door-access people to the community's units and members
 * (core/shared/connections/roster.ts; docs/spec-connections.md, "Units and
 * members"). The route tests cover the reads and who sees what.
 */
import { describe, expect, it } from "vitest";
import { accessLinkFlagText, buildRoster, linkPerson, normalizeUnitNumber, unitLinkOf } from "#core/shared/connections/roster";

const roster = buildRoster(
  {
    units: [
      { id: "u1", unit_number: "101", status: "active" },
      { id: "u2", unit_number: "4B", status: "active" },
      { id: "u3", unit_number: "999", status: "archived" },
    ],
    members: [
      { id: "m1", email: "a@example.com", first_name: "Ann", last_name: "A", status: "active" },
      { id: "m2", email: null, first_name: "Bo", last_name: null, status: "inactive", user: { email: "B@Example.com" } },
      { id: "m3", email: "dup@example.com", status: "archived" },
      { id: "m4", email: "dup@example.com", status: "active" },
    ],
    homes: [
      { member_id: "m1", unit_id: "u1" },
      { member_id: { id: "m2" }, unit_id: { id: "u2" } },
      { member_id: "m4", unit_id: "u2", end_date: "2025-01-01" },
    ],
  },
  "2026-12-05"
);
const person = (over: Record<string, unknown> = {}) => ({ id: "p", name: "P", email: null, unit: null, active: true, ...over }) as any;

describe("normalizeUnitNumber", () => {
  it("ignores case, spaces, prefixes and leading zeros", () => {
    expect(normalizeUnitNumber(" unit 0101 ")).toBe("101");
    expect(normalizeUnitNumber("Apt. 4b")).toBe("4B");
    expect(normalizeUnitNumber("#12")).toBe("12");
    expect(normalizeUnitNumber("0")).toBe("0");
    expect(normalizeUnitNumber(null)).toBe("");
  });
});

describe("buildRoster and unitLinkOf", () => {
  it("leaves archived units out, and an unknown number keeps the door system's spelling", () => {
    expect(unitLinkOf("0101", roster)).toEqual({ id: "u1", number: "101" });
    expect(unitLinkOf("999", roster)).toEqual({ id: null, number: "999" });
    expect(unitLinkOf("", roster)).toBeNull();
  });

  it("an email shared by two rows goes to the active one", () => {
    expect(linkPerson(person({ email: "dup@example.com" }), roster, { withMember: true }).member?.id).toBe("m4");
  });
});

describe("linkPerson", () => {
  it("matches by email, case ignored, and by the user's email", () => {
    expect(linkPerson(person({ email: "A@EXAMPLE.COM", unit: "101" }), roster, { withMember: true })).toEqual({
      unit: { id: "u1", number: "101" },
      member: { id: "m1", name: "Ann A", status: "active", units: ["101"] },
      matchedBy: "email",
      flags: [],
    });
    expect(linkPerson(person({ email: "b@example.com" }), roster, { withMember: true })).toMatchObject({ member: { id: "m2" }, flags: ["member_inactive"] });
  });

  it("with no unit in the door system, the member's one home is used", () => {
    expect(linkPerson(person({ email: "a@example.com" }), roster, { withMember: true }).unit).toEqual({ id: "u1", number: "101" });
  });

  it("flags: another unit, no member, an unknown unit; none for someone the door no longer lets in", () => {
    expect(linkPerson(person({ email: "a@example.com", unit: "4B" }), roster, { withMember: true }).flags).toEqual(["unit_differs"]);
    expect(linkPerson(person({ email: "z@example.com", unit: "101" }), roster, { withMember: true }).flags).toEqual(["no_member"]);
    expect(linkPerson(person({ unit: "101" }), roster, { withMember: true }).flags).toEqual([]);
    expect(linkPerson(person({ email: "z@example.com", unit: "7Z" }), roster, { withMember: true }).flags).toEqual(["unknown_unit", "no_member"]);
    expect(linkPerson(person({ email: "z@example.com", unit: "7Z", active: false }), roster, { withMember: true }).flags).toEqual([]);
    // A member whose home ended has no current unit to differ from.
    expect(linkPerson(person({ email: "dup@example.com", unit: "101" }), roster, { withMember: true }).flags).toEqual([]);
  });

  it("without withMember the member is left out, the unit and flags stay", () => {
    const link = linkPerson(person({ email: "b@example.com", unit: "4B" }), roster, { withMember: false });
    expect(link).toEqual({ unit: { id: "u2", number: "4B" }, member: null, matchedBy: "email", flags: ["member_inactive"] });
  });

  it("the flag words", () => {
    const link = linkPerson(person({ email: "a@example.com", unit: "4B" }), roster, { withMember: true });
    expect(accessLinkFlagText("unit_differs", link)).toBe("HOA Connect says unit 101");
    expect(accessLinkFlagText("member_inactive", { ...link, member: null })).toBe("Member no longer active");
    expect(accessLinkFlagText("no_member", link)).toBe("No member with this email");
  });
});
