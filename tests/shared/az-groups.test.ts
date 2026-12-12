import { describe, expect, it } from "vitest";
import { azGroups, azLetter, matchesQuery } from "../../core/shared/people/az-groups";

describe("azGroups", () => {
  it("files under the first letter, accents folded, others under # last", () => {
    expect(azLetter("Émile")).toBe("E");
    expect(azLetter("101")).toBe("#");
    const g = azGroups(["bennett", "Adams", "Álvarez", "101", "Cole"], (s) => s);
    expect(g.map((x) => x.letter)).toEqual(["A", "B", "C", "#"]);
    expect(g[0]!.rows).toEqual(["Adams", "Álvarez"]);
  });

  it("orders numbers naturally inside a letter", () => {
    expect(azGroups(["10", "2", "1"], (s) => s)[0]!.rows).toEqual(["1", "2", "10"]);
  });
});

describe("matchesQuery", () => {
  it("needs every word somewhere, case and accents ignored", () => {
    const f = ["Ava Bennett", "Unit 101", "ava@example.com"];
    expect(matchesQuery("", f)).toBe(true);
    expect(matchesQuery("ava 101", f)).toBe(true);
    expect(matchesQuery("ava 102", f)).toBe(false);
    expect(matchesQuery("álvarez", ["Alvarez"])).toBe(true);
  });

  it("finds a phone number however it was typed", () => {
    expect(matchesQuery("555 0142", ["(503) 555-0142"])).toBe(true);
    expect(matchesQuery("5550142", ["(503) 555-0142"])).toBe(true);
  });
});
