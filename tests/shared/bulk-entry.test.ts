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
  bulkWeightsNote,
  checkUnitRows,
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
    expect(rows[0]).toEqual({ line: 1, unit_number: "101", status: "inactive", voting_weight: null, error: null });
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

describe("voting weight column (docs/spec-decisions.md, Voting weight)", () => {
  it("reads it from the third column, or the second when that is a number", () => {
    const rows = unitsFromRows("Unit\tStatus\tVoting weight %\n101\tactive\t3.5714\n102, 2.5%\n103, inactive, 1\n104\n105\t\t4");
    expect(rows.map((r) => [r.unit_number, r.status, r.voting_weight, r.error])).toEqual([
      ["101", "active", 3.5714, null],
      ["102", "active", 2.5, null],
      ["103", "inactive", 1, null],
      ["104", "active", null, null],
      ["105", "active", 4, null],
    ]);
  });

  it("refuses a weight the weights sheet would refuse, by line", () => {
    const msg = "A voting weight is a percentage above 0 and at most 100, with up to four decimal places.";
    const rows = unitsFromRows("101, 0\n102, 100.5\n103, 1.23456\n104, active, lots\n105, -2\n106, 100");
    expect(rows.map((r) => [r.line, r.voting_weight, r.error])).toEqual([
      [1, null, msg],
      [2, null, msg],
      [3, null, msg],
      [4, null, msg],
      [5, null, msg],
      [6, 100, null],
    ]);
  });

  it("a word in the second column is still a status, and a bad one says so first", () => {
    expect(unitsFromRows("101, sold, 3")[0]).toMatchObject({ status: "active", error: "Status must be active or inactive." });
  });

  it("a pattern gives every unit the same weight, or none when left blank", () => {
    const p = { floorFrom: 1, floorTo: 1, unitFrom: 1, unitTo: 2 };
    expect(unitsFromPattern({ ...p, votingWeight: "12.5" }).rows.map((r) => r.voting_weight)).toEqual([12.5, 12.5]);
    expect(unitsFromPattern({ ...p, votingWeight: "" }).rows.map((r) => r.voting_weight)).toEqual([null, null]);
    expect(unitsFromPattern({ ...p, votingWeight: "200" }).rows.every((r) => r.error?.startsWith("A voting weight"))).toBe(true);
  });

  it("the server's check takes a number or a string, and absent is none", () => {
    const rows = checkUnitRows(
      [
        { line: 1, unit_number: "A", status: "active", voting_weight: 50 },
        { line: 2, unit_number: "B", status: "active", voting_weight: "50" },
        { line: 3, unit_number: "C", status: "active" },
        { line: 4, unit_number: "D", status: "active", voting_weight: null },
      ],
      []
    );
    expect(rows.map((r) => [r.voting_weight, r.error])).toEqual([[50, null], [50, null], [null, null], [null, null]]);
  });
});

describe("bulkWeightsNote: one unit, one vote unless every unit has a weight", () => {
  const unit = (id: string, w: string | null, status = "active") => ({ id, unit_number: id, status, voting_weight: w });

  it("says nothing when no unit, old or new, has a weight", () => {
    expect(bulkWeightsNote([unit("1", null)], unitsFromRows("2\n3"))).toBeNull();
  });

  it("warns that a partial set blocks a ballot: some new rows weighted", () => {
    const note = bulkWeightsNote([], unitsFromRows("101, 50\n102"));
    expect(note).toMatchObject({ blocks: true, tone: "warn" });
    expect(note!.sentence).toMatch(/^Once these are added: 1 of 2 active units have a weight, so a ballot cannot open/);
  });

  it("warns when unweighted units join a weighted community", () => {
    expect(bulkWeightsNote([unit("1", "50"), unit("2", "50")], unitsFromRows("3"))).toMatchObject({ blocks: true });
  });

  it("is plain when every active unit ends up weighted to 100%; inactive units and skipped rows do not count", () => {
    const note = bulkWeightsNote([unit("1", "50"), unit("9", null, "inactive")], unitsFromRows("2, 50\n1, 10\n3, inactive", ["1", "9"]));
    expect(note).toMatchObject({ blocks: false, tone: "plain" });
    expect(note!.sentence).toContain("total 100.0000%");
  });

  it("does not block when all are weighted but the total is off", () => {
    expect(bulkWeightsNote([], unitsFromRows("1, 30\n2, 30"))).toMatchObject({ blocks: false, tone: "warn" });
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
