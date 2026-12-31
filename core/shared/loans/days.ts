/** Calendar days as `YYYY-MM-DD`, with no time zone to shift them. */

const DAY_MS = 86_400_000;
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const time = (day: string) => {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d);
};
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => iso(time(day) + n * DAY_MS);
export const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY_MS);
export const monthOf = (day: string) => day.slice(0, 7);

/**
 * The same day of the month `n` months on, or that month's last day when it is
 * shorter. `dayOfMonth` keeps a 31st from drifting to the 28th after February.
 */
export function addMonths(day: string, n: number, dayOfMonth = parts(day)[2]): string {
  const [y, m] = parts(day);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(dayOfMonth, last)));
}
