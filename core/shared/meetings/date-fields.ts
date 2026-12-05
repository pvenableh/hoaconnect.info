/**
 * A meeting's `meeting_date` timestamp ↔ the admin form's date and time inputs.
 * Both sides are the viewer's time zone, which is the zone the meeting pages
 * show it in, so opening a meeting and saving it unchanged keeps its time.
 */
import { timestampToDateInput } from "../units/record-dates";

/** `YYYY-MM-DD` + `HH:mm` as picked → the timestamp to save, or null when there is no usable date. */
export function meetingInputsToTimestamp(date: string, time: string): string | null {
  if (!date) return null;
  // A date-time string with no zone is read in the viewer's zone, daylight saving included.
  const at = new Date(`${date}T${time}:00`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** A stored timestamp → the two inputs; the date is "" when empty or invalid. */
export function meetingTimestampToInputs(value: string | null | undefined, defaultTime: string): { date: string; time: string } {
  const date = timestampToDateInput(value);
  if (!date) return { date: "", time: defaultTime };
  const d = new Date(value!);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { date, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
