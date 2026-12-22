/** Month arithmetic for the month check. Pure. `period` is `YYYY-MM`. */
export const lastDayOf = (period: string): string => {
  const [y, m] = period.split("-").map(Number);
  return `${period}-${String(new Date(Date.UTC(y!, m!, 0)).getUTCDate()).padStart(2, "0")}`;
};
export const monthName = (period: string): string => new Date(`${period}-15T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
export const prevPeriod = (period: string): string => {
  const [y, m] = period.split("-").map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, "0")}`;
};
