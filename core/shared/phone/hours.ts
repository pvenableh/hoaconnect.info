/**
 * Quiet hours on the community's wall clock (docs/spec-phone-line.md §6.2
 * check 6). Pure.
 */
import { DEFAULT_ORG_TIMEZONE, localIsoDate } from "../org-timezone";
import { validTimeZone } from "../email/recurrence";
import type { QuietHours } from "./types";

export { localIsoDate };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `HH:mm` to minutes after midnight, or null. */
export function parseClock(value: string | null | undefined): number | null {
  const m = typeof value === "string" ? HHMM.exec(value) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutes after midnight of `now` on the wall clock of `timeZone`. */
export function localMinutes(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: validTimeZone(timeZone) ?? DEFAULT_ORG_TIMEZONE,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return (num("hour") % 24) * 60 + num("minute");
}

/**
 * Are quiet hours on at `now`? The start is inside, the end is outside; a start
 * after the end runs past midnight. Off, unset, malformed, or start equal to
 * end: never quiet (the routes refuse start equal to end).
 */
export function isQuietNow(quiet: QuietHours | null | undefined, now: Date, timeZone: string): boolean {
  if (!quiet?.enabled) return false;
  const start = parseClock(quiet.start);
  const end = parseClock(quiet.end);
  if (start === null || end === null || start === end) return false;
  const minutes = localMinutes(timeZone, now);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}
