// The Members roster's sort control (it lost its column headers when the table
// became a grouped list). Pure so the order is testable.

export const ROSTER_SORTS = [
  { value: "name", label: "Name" },
  { value: "email", label: "Email" },
  { value: "type", label: "Type" },
  { value: "unit", label: "Unit" },
  { value: "status", label: "Status" },
] as const;

export type RosterSortKey = (typeof ROSTER_SORTS)[number]["value"];

interface RosterRow {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  status?: string | null;
  units?: Array<{ is_primary_unit?: boolean | null; unit_id?: { unit_number?: string | number | null } | null }> | null;
}

const text = (v: unknown) => String(v ?? "").trim().toLowerCase();

function unitOf(r: RosterRow): string {
  const u = r.units ?? [];
  return text((u.find((l) => l.is_primary_unit) ?? u[0])?.unit_id?.unit_number);
}

/** A sorted copy. Empty values sort last in either direction; ties fall back to name. */
export function sortRoster<T extends RosterRow>(
  rows: T[],
  key: RosterSortKey,
  dir: "asc" | "desc",
  typeOf: (r: T) => string,
): T[] {
  const name = (r: T) => text(`${r.last_name ?? ""} ${r.first_name ?? ""}`);
  const value = (r: T): string =>
    key === "name" ? name(r)
    : key === "email" ? text(r.email)
    : key === "type" ? text(typeOf(r))
    : key === "unit" ? unitOf(r)
    : text(r.status);
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (!x !== !y) return x ? -1 : 1;
    return sign * x.localeCompare(y, undefined, { numeric: true }) || name(a).localeCompare(name(b));
  });
}
