/**
 * Attendance for a set of minutes (docs/plan-meeting-papers.md §4): who was
 * present and who was not, drawn from the meeting's attendee rows and never
 * retyped into the paper. Pure.
 */
export type Attendance = "present" | "absent" | "excused" | "proxy";

export interface AttendeeInput {
  attendance?: string | null;
  role_at_meeting?: string | null;
  is_board_member?: boolean | null;
  hoa_member?: { first_name?: string | null; last_name?: string | null } | string | null;
}

export interface AttendanceLine {
  name: string;
  /** The role they held that day, when it is more than "Attendee". */
  role: string | null;
}

export interface AttendanceSummary {
  present: AttendanceLine[];
  proxy: AttendanceLine[];
  excused: AttendanceLine[];
  absent: AttendanceLine[];
  total: number;
}

const nameOf = (a: AttendeeInput): string => {
  const m = a.hoa_member;
  if (!m || typeof m === "string") return "A member";
  return `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || "A member";
};

export function attendanceSummary(attendees: readonly AttendeeInput[] | null | undefined): AttendanceSummary {
  const out: AttendanceSummary = { present: [], proxy: [], excused: [], absent: [], total: 0 };
  for (const a of attendees ?? []) {
    const role = a.role_at_meeting && a.role_at_meeting !== "Attendee" ? a.role_at_meeting : null;
    const key: Attendance = a.attendance === "absent" || a.attendance === "excused" || a.attendance === "proxy" ? a.attendance : "present";
    out[key].push({ name: nameOf(a), role });
    out.total++;
  }
  for (const k of ["present", "proxy", "excused", "absent"] as const) out[k].sort((x, y) => x.name.localeCompare(y.name));
  return out;
}

/** "Jane Doe (President)", or just the name. */
export const attendanceLabel = (l: AttendanceLine): string => (l.role ? `${l.name} (${l.role})` : l.name);
