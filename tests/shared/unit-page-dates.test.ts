/**
 * The admin unit page shows vehicle, pet, lease and space start dates. They
 * are calendar days: parsed with `new Date("2026-06-01")` they are midnight
 * UTC, and a viewer west of UTC saw "May 31" for a car registered Jun 1.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";

const page = readFileSync(resolve(process.cwd(), "app/pages/[slug]/admin/units/[id].vue"), "utf8");

describe("admin unit page dates", () => {
  it("formats record dates as calendar days, not moments", () => {
    expect(page).toMatch(/from "#core\/shared\/calendar-day"/);
    expect(page).not.toMatch(/new Date\(v\)/);
    expect(page).not.toMatch(/T00:00:00`/);
  });

  it("shows a Jun 1 start as Jun 1 west of UTC", () => {
    const tz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(formatCalendarDay(calendarDayOf("2026-06-01"))).toBe("Jun 1, 2026");
      expect(formatCalendarDay(calendarDayOf("2026-06-01T00:00:00.000Z"))).toBe("Jun 1, 2026");
    } finally {
      process.env.TZ = tz;
    }
  });
});
