/**
 * Which of a meeting's files to mark `record-meeting` (core/shared/records/files.ts).
 *
 * A meeting's notice, recording and attachments follow the meeting's audience
 * (mayOpenMeetingFile, docs/spec-meeting-audience.md). A PDF already did, but
 * an image was public by type, so anyone holding its bare `/assets/<id>` URL
 * opened it. The mark takes it out of the public file rule and sends it to the
 * meeting's rule in the asset proxy.
 *
 * Every meeting file is marked, not only images: the rule is the same, and a
 * PDF that later turns out to be a scan saved as an image is covered too.
 *
 * Left alone, and said so:
 *   - a file already marked `record-meeting` (nothing to do);
 *   - a file with another mark (`governing-`, `support-`, another `record-`):
 *     its own rule decides it;
 *   - a file something other than a meeting names (a library document, an
 *     email, a project, a newsletter block…; file-owner.ts lists them): marking
 *     it would hand that thing's readers to the meeting's rule.
 * A free-text description is replaced by the mark, and listed, so nobody is
 * surprised it went.
 *
 * Pure: no Directus.
 */
// Relative paths: scripts/mark-meeting-files.ts loads this outside Nuxt.
import { RECORD_FILE_MARKS, RECORD_FILE_PREFIX } from "../records/files";
import { GOVERNING_FILE_PREFIX } from "../governing/files";
import { SUPPORT_FILE_PREFIX } from "../support/attachments";
import { fileKindOf, type MeetingFileKind } from "./missing-papers";

export const MEETING_FILE_MARK = RECORD_FILE_MARKS.meeting;

const OTHER_MARKS = [GOVERNING_FILE_PREFIX, SUPPORT_FILE_PREFIX, RECORD_FILE_PREFIX] as const;

export interface MeetingFileRow {
  id: string;
  description?: string | null;
}

export interface MeetingFileMarkPlan {
  /** Ids to mark now. */
  mark: string[];
  /** Of `mark`, the ones whose free-text description the mark replaces. */
  replacesDescription: Array<{ id: string; description: string }>;
  /** Already marked `record-meeting`. */
  marked: string[];
  /** Carry another mark; left alone. */
  otherMark: Array<{ id: string; description: string }>;
  /** Also named by something other than a meeting; left alone. */
  shared: Array<{ id: string; with: string[] }>;
}

/**
 * Sort a meeting's files. `sharedWith` maps a file id to the collections other
 * than the meeting tables that name it.
 */
export function planMeetingFileMarks(
  files: readonly MeetingFileRow[],
  sharedWith: ReadonlyMap<string, readonly string[]> = new Map()
): MeetingFileMarkPlan {
  const plan: MeetingFileMarkPlan = { mark: [], replacesDescription: [], marked: [], otherMark: [], shared: [] };
  const seen = new Set<string>();
  for (const file of files) {
    if (!file?.id || seen.has(file.id)) continue;
    seen.add(file.id);
    const description = typeof file.description === "string" ? file.description : "";
    if (description === MEETING_FILE_MARK) {
      plan.marked.push(file.id);
      continue;
    }
    if (OTHER_MARKS.some((prefix) => description.startsWith(prefix))) {
      plan.otherMark.push({ id: file.id, description });
      continue;
    }
    const others = sharedWith.get(file.id) ?? [];
    if (others.length) {
      plan.shared.push({ id: file.id, with: [...new Set(others)].sort() });
      continue;
    }
    plan.mark.push(file.id);
    if (description.trim()) plan.replacesDescription.push({ id: file.id, description });
  }
  return plan;
}

/** The file ids a meeting row and its attachment links name. */
export function meetingFileIds(
  meetings: ReadonlyArray<{ notice_file?: unknown; recording_file?: unknown }>,
  links: ReadonlyArray<{ directus_files_id?: unknown }> = []
): string[] {
  const id = (v: unknown): string | null =>
    typeof v === "string" ? v : ((v as { id?: unknown } | null)?.id as string | undefined) ?? null;
  const ids = [
    ...meetings.flatMap((m) => [id(m?.notice_file), id(m?.recording_file)]),
    ...links.map((l) => id(l?.directus_files_id)),
  ];
  return [...new Set(ids.filter((v): v is string => !!v))];
}

// ── Attachments uploaded in the editor ──────────────────────────────────────

/** A meeting holds at most this many attachments. */
export const MAX_MEETING_ATTACHMENTS = 20;
/**
 * An image is capped and re-encoded before it is stored. Both caps are 4 MB:
 * one upload is one Vercel request, which tops out at 4.5 MB (the browser
 * redraws a larger photo to fit first, fitForUpload).
 */
export const MAX_MEETING_IMAGE_BYTES = 4 * 1024 * 1024;
/** A PDF: the notice, an agenda packet, a budget. */
export const MAX_MEETING_PDF_BYTES = 4 * 1024 * 1024;

/** What the editor shows of an attachment. */
export interface MeetingAttachment {
  /** The hoa_meetings_files row. */
  linkId: string;
  /** The file. */
  id: string;
  type: string | null;
  filename: string | null;
  filesize: number | null;
  isImage: boolean;
  /** Agenda, minutes or other: the stored label, else what the name says. */
  kind: MeetingFileKind;
  /** Through the asset proxy, never a bare Directus /assets URL. */
  url: string;
}

/** The fields an attachment link is read with. */
export const MEETING_ATTACHMENT_FIELDS = [
  "id",
  "directus_files_id.id",
  "directus_files_id.type",
  "directus_files_id.filename_download",
  "directus_files_id.filesize",
] as const;

/** An attachment link row as the editor shows it; null for a link to no file. */
export function meetingAttachmentOut(row: any): MeetingAttachment | null {
  const file = row?.directus_files_id;
  const id = typeof file === "string" ? file : (file?.id ?? null);
  if (!row?.id || !id) return null;
  const type = typeof file === "object" ? (file?.type ?? null) : null;
  const size = typeof file === "object" ? Number(file?.filesize) : NaN;
  return {
    linkId: String(row.id),
    id: String(id),
    type,
    filename: typeof file === "object" ? (file?.filename_download ?? null) : null,
    filesize: Number.isFinite(size) ? size : null,
    isImage: (type ?? "").startsWith("image/"),
    kind: fileKindOf(row),
    url: `/api/directus/assets/${id}`,
  };
}
