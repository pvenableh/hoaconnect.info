/**
 * A meeting paper's PDF as a file (docs/plan-meeting-papers.md §5, §6): reading
 * what the drawing needs, drawing it, and storing it as a meeting file marked
 * `record-meeting`, named by `hoa_meeting_papers.pdf_file`.
 *
 * Stored the way a meeting attachment is (private-uploads `storeRecordUpload`,
 * the community's Records › Meetings folder, counted against its storage), so
 * it follows the meeting's audience through the asset proxy (`mayOpenMeetingFile`
 * also reads the papers' `pdf_file`). Posting, approving and a refresh after a meeting edit all call
 * `storePaperPdf`, which never throws: a PDF that cannot be drawn or stored is
 * logged and the paper stays as it was posted; the PDF route draws from the
 * posted blocks when no file is stored.
 */
import { readAssetArrayBuffer, readItems, updateFile, updateItem } from "@directus/sdk";
import type { PaperKind } from "#core/shared/meetings/paper/blocks";
import { meetingPaperLayout } from "#core/shared/meetings/paper/layout";
import type { ReadSpec } from "./directus-graphql";
import { ALL_ATTENDEES } from "./meeting-audience";
import { paperLayoutInput, type PaperLayoutSource } from "./meeting-paper-layout-input";
import { reconcileSignature } from "./minutes-signature";
import { renderMeetingPaperPdf } from "./meeting-paper-pdf";
import { removeMeetingFiles } from "./meeting-files";
import { PAPER_FIELDS, PAPERS, pdfFileIdOf, storedBlocks } from "./meeting-papers";
import { storeRecordUpload } from "./private-uploads";

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "string" ? v : ((v as { id?: string }).id ?? null));

/** What the drawing reads of a meeting, beyond what the audience decision reads. */
export const PAPER_PDF_MEETING_FIELDS = [
  "title", "meeting_date", "end_date", "location", "virtual_url", "quorum",
  "attendees.id", "attendees.hoa_member.first_name", "attendees.hoa_member.last_name", "attendees.role_at_meeting", "attendees.attendance",
] as const;

/** The community: its name, address in the app, zone, logo and accent. */
export function paperOrgSpec(orgId: string): ReadSpec {
  return {
    collection: "hoa_organizations",
    filter: { id: { _eq: orgId } },
    fields: ["id", "name", "slug", "timezone", "settings.logo", "settings.colors"],
    limit: 1,
  };
}

export interface PaperPdfSource extends PaperLayoutSource {
  orgId: string;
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
  const layout = meetingPaperLayout(paperLayoutInput(src));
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

/** Replace a stored file's bytes and keep its id, folder, mark and title (so a link already emailed still opens it). */
async function replaceStoredPdf(fileId: string, bytes: Uint8Array, filename: string): Promise<void> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: "application/pdf" }), filename);
  await getTypedDirectus().request((updateFile as any)(fileId, form));
}

/**
 * Draw the posted paper and keep it as the meeting's file, named by `pdf_file`. One path for a post, a
 * repost, an approval and a refresh after the meeting is edited: when the paper already has a file its
 * bytes are replaced in place, so the id in an email already sent (`/files/<id>`) keeps opening the
 * current PDF, in the same folder, with the same `record-meeting` mark. Only when there is no file, or the
 * replace fails, is a new file stored (and the old one deleted once the paper names the new one).
 * Returns the file's id, or null when anything failed (logged; the old file, if any, is left as it was).
 */
export async function storePaperPdf(src: PaperPdfSource & { paperId: string; userId: string; oldFileId: string | null }): Promise<string | null> {
  let bytes: Buffer;
  try {
    bytes = await drawPaperPdf(src);
  } catch (e: any) {
    console.error("[meeting-papers] PDF not drawn:", e?.message ?? String(e));
    return null;
  }
  if (src.oldFileId) {
    try {
      await replaceStoredPdf(src.oldFileId, bytes, paperPdfName(src.meeting, src.kind));
      return src.oldFileId;
    } catch (e: any) {
      console.warn("[meeting-papers] PDF not replaced in place; storing a new one:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    }
  }
  let newId: string | null = null;
  try {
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

/**
 * Draw the posted papers of a meeting again, so the stored PDFs print what the meeting says now (its
 * title, date, place, video link and, for minutes, attendance) after any of those were edited
 * (docs/plan-meeting-papers.md §6). It is the same posted paper: `revised_at` is not touched, `sent_at`
 * is not touched, nobody is told, the posted blocks are not read from the working copy. The file keeps its
 * id (storePaperPdf replaces the bytes in place). Best-effort and never throws: a PDF that cannot be redrawn is logged and the old one stays.
 * Three reads, then a draw and a write per posted paper; none when nothing is posted.
 */
export async function refreshPaperPdfs(orgId: string, meetingId: string, userId: string): Promise<number> {
  try {
    const directus = getTypedDirectus();
    const papers = (await directus.request(
      (readItems as any)(PAPERS, {
        filter: { organization: { _eq: orgId }, meeting: { _eq: meetingId }, status: { _in: ["posted", "approved"] } },
        fields: [...PAPER_FIELDS],
        limit: 2,
      })
    )) as Array<Record<string, any>>;
    const posted = (papers ?? []).filter((p) => p.posted_blocks != null);
    if (!posted.length) return 0;
    const [meetings, orgs] = await Promise.all([
      directus.request((readItems as any)("hoa_meetings", { filter: { id: { _eq: meetingId }, organization: { _eq: orgId } }, fields: [...PAPER_PDF_MEETING_FIELDS], deep: ALL_ATTENDEES, limit: 1 })),
      directus.request((readItems as any)("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: paperOrgSpec(orgId).fields, limit: 1 })),
    ]);
    const meeting = (meetings as any[])?.[0];
    if (!meeting) return 0;
    let done = 0;
    for (const p of posted) {
      const src: PaperPdfSource = {
        orgId,
        meeting,
        org: (orgs as any[])?.[0],
        kind: p.kind,
        status: p.status,
        blocks: storedBlocks(p.posted_blocks),
        postedAt: p.posted_at,
        revisedAt: p.revised_at,
        approvedAt: p.status === "approved" ? p.approved_at : null,
      };
      // Signed minutes: a signature for what they used to print is withdrawn here; one that still holds is drawn.
      if (p.kind === "minutes") {
        const signed = await reconcileSignature({ ...src, paperId: String(p.id) }, { withdraw: true });
        src.signature = signed.view ? { line: signed.view.line } : null;
      }
      if (await storePaperPdf({ ...src, paperId: String(p.id), userId, oldFileId: pdfFileIdOf(p) })) done++;
    }
    return done;
  } catch (e: any) {
    console.warn("[meeting-papers] PDFs not refreshed:", e?.message ?? String(e));
    return 0;
  }
}

/**
 * The posted paper's PDF: the stored file, or one drawn now from the posted blocks when none is stored.
 * The PDF route and the emailed link (meeting-paper-link.ts) both answer with this; each has already
 * decided that the caller may have it.
 */
export async function postedPaperPdf(o: { orgId: string; meeting: Record<string, any>; org: Record<string, any> | null | undefined; row: Record<string, any>; kind: PaperKind; userId: string }): Promise<Buffer> {
  const { row } = o;
  const src: PaperPdfSource = {
    orgId: o.orgId,
    meeting: o.meeting,
    org: o.org,
    kind: o.kind,
    status: row.status,
    blocks: storedBlocks(row.posted_blocks),
    postedAt: row.posted_at,
    revisedAt: row.revised_at,
    approvedAt: row.status === "approved" ? row.approved_at : null,
  };
  // Signed minutes: only a signature that matches what they print now is drawn. A stale one is withdrawn here
  // and the stored file is drawn again without it, so a link to the file stops carrying it too.
  const signed = o.kind === "minutes" ? await reconcileSignature({ ...src, paperId: String(row.id) }, { withdraw: true }) : null;
  const signature = signed?.view ? { line: signed.view.line } : null;
  if (signed?.withdrew) await storePaperPdf({ ...src, signature, paperId: String(row.id), userId: o.userId, oldFileId: pdfFileIdOf(row) });
  return (await readStoredPaperPdf(pdfFileIdOf(row))) ?? (await drawPaperPdf({ ...src, signature }));
}
