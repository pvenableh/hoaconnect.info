/**
 * A date with no time is a calendar day: every viewer sees the day as
 * written, whatever their time zone. A timestamp stays on the viewer's own
 * calendar. (A charge due "2026-12-01" read "Nov 30, 2026" west of UTC.)
 */
import { describe, it, expect, afterEach } from "vitest";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";

const realTZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = realTZ;
});

describe("formatCalendarDay", () => {
  it("shows a date-only value as written, west and east of UTC", () => {
    for (const tz of ["America/Los_Angeles", "America/New_York", "UTC", "Asia/Tokyo", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      expect(formatCalendarDay("2026-12-01"), tz).toBe("Dec 1, 2026");
      expect(formatCalendarDay("2027-01-01", { year: "numeric", month: "long", day: "numeric" }), tz).toBe("January 1, 2027");
    }
  });

  it("shows a timestamp on the viewer's calendar", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(formatCalendarDay("2026-12-01T03:00:00Z")).toBe("Nov 30, 2026");
    process.env.TZ = "UTC";
    expect(formatCalendarDay("2026-12-01T03:00:00Z")).toBe("Dec 1, 2026");
  });

  it("says nothing for nothing, or for nonsense", () => {
    expect(formatCalendarDay(null)).toBe("—");
    expect(formatCalendarDay("", undefined, "No due date")).toBe("No due date");
    expect(formatCalendarDay("not a date")).toBe("—");
    expect(formatCalendarDay("2026-13-45")).toBe("—");
    expect(formatCalendarDay("2026-02-30")).toBe("—");
  });
});

describe("calendarDayOf", () => {
  it("reads a day kept in a timestamp column as the day it was written", () => {
    expect(calendarDayOf("2026-11-25T00:00:00.000Z")).toBe("2026-11-25");
    expect(calendarDayOf("2026-12-01T12:00:00.000Z")).toBe("2026-12-01");
    expect(calendarDayOf("2026-12-01")).toBe("2026-12-01");
  });

  it("shows that day to every viewer, west of UTC included", () => {
    for (const tz of ["America/Los_Angeles", "America/New_York", "UTC", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      expect(formatCalendarDay(calendarDayOf("2026-11-25T00:00:00.000Z")), tz).toBe("Nov 25, 2026");
    }
  });

  it("is null for nothing or nonsense", () => {
    expect(calendarDayOf(null)).toBeNull();
    expect(calendarDayOf(undefined)).toBeNull();
    expect(calendarDayOf("")).toBeNull();
    expect(calendarDayOf("next Tuesday")).toBeNull();
    expect(calendarDayOf("2026-11-25garbage")).toBeNull();
  });
});
