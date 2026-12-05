import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meetingInputsToTimestamp, meetingTimestampToInputs } from "../../core/shared/meetings/date-fields";

describe("meeting date fields", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("reads an evening meeting back on its own day, not the UTC one", () => {
    expect(meetingTimestampToInputs("2026-02-03T00:00:00.000Z", "18:00")).toEqual({ date: "2026-02-02", time: "19:00" });
  });

  it("saves the picked time in the offset in force that day", () => {
    expect(meetingInputsToTimestamp("2026-02-02", "19:00")).toBe("2026-02-03T00:00:00.000Z");
    expect(meetingInputsToTimestamp("2026-08-12", "19:00")).toBe("2026-08-12T23:00:00.000Z");
  });

  it("has nothing to save or show without a date", () => {
    expect(meetingInputsToTimestamp("", "19:00")).toBeNull();
    expect(meetingTimestampToInputs(null, "18:00")).toEqual({ date: "", time: "18:00" });
  });
});
