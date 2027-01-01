/**
 * Which past meetings are missing an agenda or minutes, for whoever works
 * meetings (the tags and filter on Past and minutes, the "No minutes" notice,
 * the year's "Minutes on record").
 *
 * A meeting has a paper when it was posted in the app (the `agenda` / `minutes`
 * plain-text mirror) or a file labelled as that paper is attached. A file with
 * no stored label is read by its name, so files attached before labels existed
 * count without a backfill. "Not available" (`agenda_unavailable`,
 * `minutes_unavailable`) is a person saying the paper will not turn up: it
 * stops the asking and never counts as having the paper.
 *
 * Pure: no Directus, no clock. `now` is an argument.
 */
export const MEETING_FILE_KINDS = ["agenda", "minutes", "other"] as const;
export type MeetingFileKind = (typeof MEETING_FILE_KINDS)[number];
export const MEETING_FILE_KIND_LABELS: Record<MeetingFileKind, string> = { agenda: "Agenda", minutes: "Minutes", other: "Other" };

export type MeetingPaper = "agenda" | "minutes";

/** Minutes are asked for this many days after the meeting; an agenda at once. */
export const MINUTES_GRACE_DAYS = 7;
const MS_DAY = 86_400_000;

export const isMeetingFileKind = (v: unknown): v is MeetingFileKind => MEETING_FILE_KINDS.includes(v as MeetingFileKind);

/** What a file's name says it is. Something attached to the minutes is not the minutes. */
export function suggestFileKind(filename: string | null | undefined): MeetingFileKind {
  const words = String(filename ?? "").toLowerCase().replace(/\.[a-z0-9]+$/, "").split(/[^a-z]+/);
  if (words.includes("attachment") || words.includes("resolution")) return "other";
  if (words.includes("minutes")) return "minutes";
  if (words.includes("agenda")) return "agenda";
  return "other";
}

/** A link's label: the stored one, else what the file's name says. */
export function fileKindOf(link: any): MeetingFileKind {
  return isMeetingFileKind(link?.kind) ? link.kind : suggestFileKind(link?.directus_files_id?.filename_download);
}

const written = (v: unknown) => typeof v === "string" && v.trim().length > 0;

/** True when the paper was posted in the app or a file labelled as it is attached. */
export function hasPaper(meeting: any, paper: MeetingPaper): boolean {
  if (written(meeting?.[paper])) return true;
  const links = Array.isArray(meeting?.attachments) ? meeting.attachments : [];
  return links.some((l: any) => !!l?.directus_files_id && fileKindOf(l) === paper);
}

export const isPaperUnavailable = (meeting: any, paper: MeetingPaper): boolean => meeting?.[`${paper}_unavailable`] === true;

/** The papers a past meeting still needs. Empty for one ahead, undated, running or canceled. */
export function missingPapers(meeting: any, now: Date): MeetingPaper[] {
  if (!meeting || meeting.status === "canceled" || meeting.status === "in_progress") return [];
  const at = meeting.meeting_date ? new Date(meeting.meeting_date).getTime() : NaN;
  const age = now.getTime() - at;
  if (!Number.isFinite(at) || age <= 0) return [];
  const out: MeetingPaper[] = [];
  if (!hasPaper(meeting, "agenda") && !isPaperUnavailable(meeting, "agenda")) out.push("agenda");
  if (age >= MINUTES_GRACE_DAYS * MS_DAY && !hasPaper(meeting, "minutes") && !isPaperUnavailable(meeting, "minutes")) out.push("minutes");
  return out;
}

/** The tag's words; null when nothing is missing. */
export function missingPapersLabel(missing: readonly MeetingPaper[]): string | null {
  return missing.length ? `No ${missing.join(" or ")}` : null;
}
