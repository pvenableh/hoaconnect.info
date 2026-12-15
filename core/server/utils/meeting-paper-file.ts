/**
 * A meeting paper's PDF as a file (docs/plan-meeting-papers.md §5, §6): reading
 * what the drawing needs, drawing it, and storing it as a meeting file marked
 * `record-meeting`, named by `hoa_meeting_papers.pdf_file`.
 *
 * Stored the way a meeting attachment is (private-uploads `storeRecordUpload`,
 * the community's Records › Meetings folder, counted against its storage), so
 * it follows the meeting's audience through the asset proxy (`mayOpenMeetingFile`
 * also reads the papers' `pdf_file`). Posting and approving both call
 * `storePaperPdf`, which never throws: a PDF that cannot be drawn or stored is
 * logged and the paper stays as it was posted; the PDF route draws from the
 * posted blocks when no file is stored.
 */
import { readAssetArrayBuffer, updateItem } from "@directus/sdk";
import type { PaperBlock, PaperKind, PaperStatus } from "#core/shared/meetings/paper/blocks";
import { attendeesFromRows, meetingPaperLayout } from "#core/shared/meetings/paper/layout";
import { orgTimeZone } from "#core/shared/org-timezone";
import type { ReadSpec } from "./directus-graphql";
import { renderMeetingPaperPdf } from "./meeting-paper-pdf";
import { removeMeetingFiles } from "./meeting-files";
import { PAPERS } from "./meeting-papers";
import { storeRecordUpload } from "./private-uploads";

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "string" ? v : ((v as { id?: string }).id ?? null));

/** What the drawing reads of a meeting, beyond what the audience decision reads. */
export const PAPER_PDF_MEETING_FIELDS = [
  "title", "meeting_date", "end_date", "location", "virtual_url",
  "attendees.id", "attendees.hoa_member.first_name", "attendees.hoa_member.last_name", "attendees.role_at_meeting", "attendees.attendance",
] as const;

/** The community: its name, zone, logo and accent. */
export function paperOrgSpec(orgId: string): ReadSpec {
  return {
    collection: "hoa_organizations",
    filter: { id: { _eq: orgId } },
    fields: ["id", "name", "timezone", "settings.logo", "settings.colors"],
    limit: 1,
  };
}

export interface PaperPdfSource {
  orgId: string;
  meeting: Record<string, any>;
  org: Record<string, any> | null | undefined;
  kind: PaperKind;
  status: PaperStatus;
  blocks: readonly PaperBlock[];
  postedAt?: string | null;
  revisedAt?: string | null;
  approvedAt?: string | null;
  /** The working copy for someone who works meetings, not what members see. */
  preview?: boolean;
}

const accentOf = (org: Record<string, any> | null | undefined): string | null => {
  const c = Array.isArray(org?.settings?.colors) ? org!.settings.colors[0]?.primary : null;
  return typeof c === "string" && c.trim() ? c.trim() : null;
};

/** The logo as PNG bytes, or null (no logo, or it could not be read: the name alone is drawn). */
async function logoBytes(org: Record<string, any> | null | undefined, orgId: string): Promise<Uint8Array | null> {
  const id = idOf(org?.settings?.logo);
  if (!id) return null;
  try {
    const bytes = await getTypedDirectus().request((readAssetArrayBuffer as any)(id, { width: 240, format: "png", fit: "inside" }));
    return new Uint8Array(bytes as ArrayBuffer);
  } catch (e: any) {
    console.warn("[meeting-papers] no logo on the PDF", { orgId, message: e?.message ?? String(e) });
    return null;
  }
}

/** Draw the paper. */
export async function drawPaperPdf(src: PaperPdfSource): Promise<Buffer> {
  const layout = meetingPaperLayout({
    kind: src.kind,
    status: src.status,
    blocks: src.blocks,
    meeting: {
      title: src.meeting.title ?? null,
      meeting_date: src.meeting.meeting_date ?? null,
      end_date: src.meeting.end_date ?? null,
      location: src.meeting.location ?? null,
      virtual_url: src.meeting.virtual_url ?? null,
    },
    attendees: attendeesFromRows(src.meeting.attendees),
    community: String(src.org?.name ?? "").trim(),
    timeZone: orgTimeZone(src.org),
    postedAt: src.postedAt ?? null,
    revisedAt: src.revisedAt ?? null,
    approvedAt: src.approvedAt ?? null,
    preview: src.preview === true,
  });
  return renderMeetingPaperPdf({ logo: await logoBytes(src.org, src.orgId), accent: accentOf(src.org) }, layout);
}

/** "Board-of-Directors-Meeting-agenda.pdf". */
export function paperPdfName(meeting: Record<string, any>, kind: PaperKind): string {
  const base = String(meeting.title ?? "meeting").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return `${base || "meeting"}-${kind}.pdf`;
}

/** The stored file's bytes, or null when there is no file or it cannot be read. */
export async function readStoredPaperPdf(fileId: string | null): Promise<Buffer | null> {
  if (!fileId) return null;
  try {
    return Buffer.from((await getTypedDirectus().request((readAssetArrayBuffer as any)(fileId))) as ArrayBuffer);
  } catch (e: any) {
    console.warn("[meeting-papers] stored PDF not read:", e?.message ?? String(e));
    return null;
  }
}

/**
 * Draw the posted paper, store it as the meeting's file, point `pdf_file` at
 * it, and delete the file it replaces. Returns the new file's id, or null when
 * anything failed (logged; the old file, if any, is left as it was).
 */
export async function storePaperPdf(src: PaperPdfSource & { paperId: string; userId: string; oldFileId: string | null }): Promise<string | null> {
  let newId: string | null = null;
  try {
    const bytes = await drawPaperPdf(src);
    const stored = await storeRecordUpload(
      src.orgId,
      src.userId,
      { name: "file", filename: paperPdfName(src.meeting, src.kind), type: "application/pdf", data: bytes },
      {
        record: "meeting",
        accept: ["pdf"],
        maxBytes: 4 * 1024 * 1024,
        missing: "The PDF was empty.",
        wrongKind: "The PDF was not a PDF.",
        tooBig: "The PDF is over 4 MB.",
        fallbackName: "meeting-paper",
      }
    );
    newId = stored.id;
    await addOrgStorageUsage(src.orgId, bytes.length);
    await getTypedDirectus().request((updateItem as any)(PAPERS, src.paperId, { pdf_file: newId }));
  } catch (e: any) {
    console.error("[meeting-papers] PDF not stored:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    // A file stored but not yet named by the paper is named by nothing: delete it.
    if (newId) await removeMeetingFiles(src.orgId, [newId]);
    return null;
  }
  if (src.oldFileId && src.oldFileId !== newId) await removeMeetingFiles(src.orgId, [src.oldFileId]);
  return newId;
}
