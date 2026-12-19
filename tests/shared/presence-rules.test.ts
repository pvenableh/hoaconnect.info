import { describe, it, expect } from "vitest";
import { EDITING_BEAT_MS, EDITING_LIFE_MS, editingLine, editingSince, isEditingNow, presenceKey } from "#core/shared/presence/rules";

const now = new Date("2026-12-18T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("editing presence rules", () => {
  it("beats every 15 s and lives 40 s", () => {
    expect(EDITING_BEAT_MS).toBe(15_000);
    expect(EDITING_LIFE_MS).toBe(40_000);
  });
  it.each([
    ["fresh", ago(0), true],
    ["one beat old", ago(15_000), true],
    ["at the edge", ago(40_000), true],
    ["just past", ago(40_001), false],
    ["slightly in the future (skew)", ago(-4_000), true],
    ["far in the future", ago(-6_000), false],
    ["null", null, false],
    ["garbage", "nope", false],
  ])("%s", (_n, at, want) => expect(isEditingNow(at as string | null, now)).toBe(want));

  it("editingSince is the oldest live stamp", () => {
    expect(editingSince(now)).toBe(ago(40_000));
  });
  it("builds the key in the order org|user|collection|id", () => {
    expect(presenceKey("o", "u", "hoa_meetings", "7")).toBe("o|u|hoa_meetings|7");
  });
  it.each([
    [[], ""],
    [["Dana"], "Dana is editing this too"],
    [["Dana", "Sam"], "Dana and Sam are editing this too"],
    [["Dana", "Sam", "Lee"], "Dana, Sam and Lee are editing this too"],
    [["Dana", "Sam", "Lee", "Ann"], "Dana, Sam and 2 others are editing this too"],
  ])("line for %j", (names, want) => expect(editingLine(names as string[])).toBe(want));
});
