/**
 * Bulk entry parsing (docs/plan-operate-first-ux.md §2 S4, Session 4):
 * units from a pattern or pasted rows, members from pasted rows or a CSV.
 */
import { describe, it, expect } from "vitest";
import {
  unitNumbersFromPattern,
  unitsFromPattern,
  unitsFromRows,
  countRows,
  MAX_BULK_UNITS,
} from "#core/shared/units/bulk-units";
import { membersFromRows, blockedEmails, splitCells, splitName } from "#core/shared/members/bulk-members";

describe("unitNumbersFromPattern", () => {
  it.each([
    [{ floorFrom: 1, floorTo: 10, unitFrom: 1, unitTo: 4 }, 40, "101", "1004"],
    [{ floorFrom: 2, floorTo: 2, unitFrom: 1, unitTo: 3, prefix: "B-" }, 3, "B-201", "B-203"],
    [{ floorFrom: 1, floorTo: 1, unitFrom: 1, unitTo: 2, digits: 3 }, 2, "1001", "1002"],
    [{ floorFrom: 0, floorTo: 0, unitFrom: 1, unitTo: 1 }, 1, "001", "001"],
  ])("%o makes %i units, %s to %s", (p, n, first, last) => {
    const { numbers, error } = unitNumbersFromPattern(p);
    expect(error).toBeNull();
    expect(numbers).toHaveLength(n);
    expect(numbers[0]).toBe(first);
    expect(numbers[numbers.length - 1]).toBe(last);
  });

  it.each([
    [{ floorFrom: 5, floorTo: 1, unitFrom: 1, unitTo: 4 }, "The first floor is after the last floor."],
    [{ floorFrom: 1, floorTo: 2, unitFrom: 4, unitTo: 1 }, "The first unit is after the last unit."],
    [{ floorFrom: 1.5, floorTo: 2, unitFrom: 1, unitTo: 1 }, "Floors and unit numbers must be whole numbers, 0 or more."],
    [{ floorFrom: -1, floorTo: 2, unitFrom: 1, unitTo: 1 }, "Floors and unit numbers must be whole numbers, 0 or more."],
    [{ floorFrom: 1, floorTo: 100, unitFrom: 1, unitTo: 10 }, `That makes 1000 units; add at most ${MAX_BULK_UNITS} at a time.`],
  ])("refuses %o in plain words", (p, msg) => {
    expect(unitNumbersFromPattern(p)).toEqual({ numbers: [], error: msg });
  });
});

describe("unitsFromPattern", () => {
  it("flags units that already exist, case-insensitively, and keeps the rest", () => {
    const { rows } = unitsFromPattern({ floorFrom: 1, floorTo: 1, unitFrom: 1, unitTo: 3, prefix: "a" }, ["A102"]);
    expect(rows.map((r) => [r.unit_number, r.error])).toEqual([
      ["a101", null],
      ["a102", "Unit a102 already exists."],
      ["a103", null],
    ]);
    expect(countRows(rows)).toEqual({ valid: 2, invalid: 1 });
  });

  it("carries the chosen status", () => {
    const { rows } = unitsFromPattern({ floorFrom: 1, floorTo: 1, unitFrom: 1, unitTo: 1, status: "inactive" });
    expect(rows[0]).toEqual({ line: 1, unit_number: "101", status: "inactive", error: null });
  });
});

describe("unitsFromRows", () => {
  it.each([
    ["one per line", "101\n102\n\n103", ["101", "102", "103"]],
    ["skips a header", "Unit number\tStatus\n101\tactive", ["101"]],
    ["tab or comma", "101\tinactive\n102, active", ["101", "102"]],
    ["quoted cells", '"PH 1",active', ["PH 1"]],
  ])("%s", (_, text, numbers) => {
    const rows = unitsFromRows(text);
    expect(rows.map((r) => r.unit_number)).toEqual(numbers);
    expect(rows.every((r) => r.error === null)).toBe(true);
  });

  it("reads status from the second column and reports bad ones by line", () => {
    const rows = unitsFromRows("101\tinactive\n102\tsold\n103");
    expect(rows.map((r) => [r.line, r.status, r.error])).toEqual([
      [1, "inactive", null],
      [2, "active", "Status must be active or inactive."],
      [3, "active", null],
    ]);
  });

  it("flags repeats within the list and against existing units", () => {
    const rows = unitsFromRows("101\n102\n101\n201", ["201"]);
    expect(rows.map((r) => r.error)).toEqual([null, null, "Listed twice (also line 1).", "Unit 201 already exists."]);
  });

  it("flags a missing number and one that is too long", () => {
    const rows = unitsFromRows(",active\n" + "x".repeat(41));
    expect(rows.map((r) => r.error)).toEqual(["Unit number is missing.", "Unit number is longer than 40 characters."]);
  });
});

describe("member rows", () => {
  const units = [
    { id: "u1", unit_number: "101" },
    { id: "u2", unit_number: "PH1" },
  ];

  it("splits cells and names", () => {
    expect(splitCells('"Doe, Jane",jane@example.com,101')).toEqual(["Doe, Jane", "jane@example.com", "101"]);
    expect(splitCells('a,"say ""hi""",c')).toEqual(["a", 'say "hi"', "c"]);
    expect(splitCells("a\tb, c\td")).toEqual(["a", "b, c", "d"]);
    expect(splitName("Jane Q. Doe")).toEqual({ firstName: "Jane Q.", lastName: "Doe" });
    expect(splitName("Cher")).toEqual({ firstName: "Cher", lastName: "" });
  });

  it("reads name, email, unit and type in order when there is no header", () => {
    const rows = membersFromRows("Jane Doe, Jane@Example.com, 101, tenant\nAl Wu\tal@example.com\tph1", { units });
    expect(rows).toEqual([
      { line: 1, firstName: "Jane", lastName: "Doe", email: "jane@example.com", unit: "101", unitId: "u1", memberType: "tenant", error: null },
      { line: 2, firstName: "Al", lastName: "Wu", email: "al@example.com", unit: "ph1", unitId: "u2", memberType: "owner", error: null },
    ]);
  });

  it("reads a CSV header in any order, with first and last name columns", () => {
    const csv = "\uFEFFEmail,Last Name,First Name,Type,Unit\r\nbo@example.com,Ng,Bo,owner,\r\n";
    const rows = membersFromRows(csv, { units });
    expect(rows).toEqual([
      { line: 2, firstName: "Bo", lastName: "Ng", email: "bo@example.com", unit: "", unitId: null, memberType: "owner", error: null },
    ]);
  });

  it.each([
    ["Cher, cher@example.com", "Needs a first and last name."],
    ["Jane Doe,", "Email is missing."],
    ["Jane Doe, jane@", '"jane@" is not an email address.'],
    ["Jane Doe, jane@example.com, 101, landlord", "Type must be owner or tenant."],
    ["Jane Doe, jane@example.com, 999", "No unit 999 in this community."],
  ])("%s → %s", (line, error) => {
    expect(membersFromRows(line, { units })[0]!.error).toBe(error);
  });

  it("flags an email listed twice and one the community already blocks", () => {
    const blocked = new Map([["taken@example.com", "Already has a pending invitation."]]);
    const rows = membersFromRows(
      "A One, a@example.com\nB Two, A@example.com\nC Three, taken@example.com",
      { blocked }
    );
    expect(rows.map((r) => r.error)).toEqual([null, "Listed twice (also line 1).", "Already has a pending invitation."]);
  });
});

describe("blockedEmails", () => {
  it("uses the single invite's gate and adds pending invitations", () => {
    const blocked = blockedEmails(
      [
        { email: "on@example.com", status: "active", user: "user-1" },
        { email: "Old@example.com", status: "archived", user: null },
        { email: "off@example.com", status: "inactive", user: null },
        // An active member with no account is exactly who to invite.
        { email: "invite-me@example.com", status: "active", user: null },
      ],
      ["pending@example.com", "ON@example.com", null]
    );
    expect(Object.fromEntries(blocked)).toEqual({
      "on@example.com": "Already a member with a portal account.",
      "old@example.com": "A former resident (archived); restore them instead.",
      "off@example.com": "A member here who is not active.",
      "pending@example.com": "Already has a pending invitation.",
    });
  });
});
