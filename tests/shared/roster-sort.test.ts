import { describe, expect, it } from "vitest";
import { sortRoster } from "#core/shared/members/roster-sort";

const rows = [
  { first_name: "Bo", last_name: "Zed", email: "", status: "active", units: [{ is_primary_unit: true, unit_id: { unit_number: "10" } }] },
  { first_name: "Al", last_name: "Yu", email: "al@x.test", status: "pending", units: [{ unit_id: { unit_number: "2" } }] },
  { first_name: "Cy", last_name: "Ames", email: "cy@x.test", status: "active", units: [] },
];
const type = () => "owner";
const names = (r: typeof rows) => r.map((m) => m.first_name);

describe("sortRoster", () => {
  it("sorts by name, last name first", () => expect(names(sortRoster(rows, "name", "asc", type))).toEqual(["Cy", "Al", "Bo"]));
  it("numeric unit order, vacant last in both directions", () => {
    expect(names(sortRoster(rows, "unit", "asc", type))).toEqual(["Al", "Bo", "Cy"]);
    expect(names(sortRoster(rows, "unit", "desc", type))).toEqual(["Bo", "Al", "Cy"]);
  });
  it("blank emails sort last", () => expect(names(sortRoster(rows, "email", "asc", type))).toEqual(["Al", "Cy", "Bo"]));
  it("does not mutate its input", () => {
    sortRoster(rows, "status", "desc", type);
    expect(names(rows)).toEqual(["Bo", "Al", "Cy"]);
  });
});
