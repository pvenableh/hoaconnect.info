/**
 * GET /api/directus/assets/:id
 *
 * Serves a Directus file to the member who is allowed to have it.
 *
 * Until now the app handed the browser a bare `admin.hoaconnect.info/assets/<id>`
 * URL and let the Directus **public** policy do the serving — which meant no
 * serving decision at all. Anonymously, that URL returned 605 Lincoln Road's
 * balance sheets, its approved meeting minutes, and a data-export archive, to
 * anyone who asked. The public grant is now filtered to `type _starts_with
 * image/`, so every PDF, zip and recording is private and reaches its own
 * community through here instead. Governing originals and page images are
 * images the grant leaves out too, by their `governing-` description
 * (scripts/lib/public-files.ts), so a draft's scan comes only through here.
 *
 * Two rules, and the split is deliberate:
 *
 *   - **Images** need only a session. They stay publicly readable by type — the
 *     logo in every already-sent email and every anonymous landing page depend
 *     on that — so requiring more here would buy nothing and only break the
 *     avatars in `ProjectCard`/`TaskItem`, which already point at this route.
 *   - **Everything else** must resolve to an owning organization and the caller
 *     must belong to it. A file nothing claims is refused, not allowed: see the
 *     fails-closed note in `file-owner.ts`. A lease's document is narrower:
 *     its owner, its tenant and the community's admins (`lease-documents.ts`);
 *     an expense's receipt is for its admins and board seats
 *     (`expense-receipts.ts`); a meeting's notice, recording and attachments
 *     follow the meeting's audience (`mayOpenMeetingFile`,
 *     docs/spec-meeting-audience.md).
 *   - **A presentation's slide** is an image, but a record's: whoever works
 *     meetings in its community, and a member who may view its deck
 *     (`presentation-access.ts`). Nothing else is asked of it. Transforms stay
 *     allowed, so the viewer can ask for a size.
 *   - **A decision's cover, option image or attachment** is a record's file
 *     too: whoever may see that decision (`mayOpenDecisionFile`,
 *     decision-files.ts): whoever runs decisions, drafts included, and a
 *     member its audience reaches once it is open. A file no option or cover
 *     names is served to no one.
 *   - **An idea's photo** (`record-idea`) is decided by `mayOpenIdeaFile`
 *     (idea-files.ts): whoever may see that idea; a hidden idea's photos only
 *     its author and whoever runs ideas. One no idea names is served to no one.
 *   - **A space map's floor plan** (`record-space-map`) is decided by
 *     `mayOpenSpaceMapFile` (space-files.ts): whoever runs spaces in its
 *     community, or a current occupant of a unit with a space on that map.
 *     One no map names is served to no one.
 *   - **A page's image** (`record-page`: a cover or a content block's image)
 *     is decided by `mayOpenPageFile` (page-files.ts): whoever may open a
 *     page of its community that names it (`canOpenPage`). One no page
 *     names is served to no one.
 *   - **A meeting's file** marked `record-meeting` (an image included, which
 *     the public file rule would otherwise serve by type) is decided by
 *     `mayOpenMeetingFile` alone; one no meeting names is served to no one
 *     (core/shared/meetings/files.ts). An unmarked meeting PDF still reaches
 *     the same rule below.
 *
 *   - **A file on a question about past finances** (`record-past-question`) is
 *     never served here: it opens only from
 *     `/api/org/past-books/questions/:id/file` (past-question-files.ts).
 *
 *   - **A project's file** (`record-project`) is decided by
 *     `mayOpenProjectFile` (project-files.ts): whoever works on projects in its
 *     community, never a resident. One no project names is served to no one.
 *
 *   - **An email's attachment** opens for whoever may open the email
 *     (email-file-access.ts). An old one that no record names is found by the
 *     link in the email's text and its folder (email-attachment-files.ts).
 *
 *   - **A financial report's PDF** (`record-financial-report`) is decided by
 *     `mayOpenFinancialReportFile` (financial-reports.ts): a published
 *     `owners` report to every member of its community; a draft, a withdrawn
 *     report and a `board` report to an admin, a board seat and a manager with
 *     the Documents grant. One no report names is served to no one.
 *
 *   - **A comment's or channel message's attachment** opens for whoever may
 *     read that comment or message, when its author uploaded the file
 *     (`mayOpenThreadFile`, thread-files.ts). Asked last, when no other rule
 *     opens the file, and never for a record's marked file.
 *
 * Deliberately NOT a general Directus passthrough. It takes a file id and the
 * image transform parameters, nothing else, so it can never be steered into
 * serving something the caller named a different way.
 */

import { readFile } from "@directus/sdk";
import { isSupportFileMarker } from "#core/shared/support/attachments";
import { RECORD_FILE_MARKS, isRecordFileMarker } from "#core/shared/records/files";
import { isOnlyOnUnpublishedDocuments, mayOpenDraftDocument } from "#core/server/utils/draft-documents";
import { mayOpenGoverningSourceFile } from "#core/server/utils/governing-sources";
import { mayOpenLeaseDocument } from "#core/server/utils/lease-documents";
import { mayOpenExpenseReceipt } from "#core/server/utils/expense-receipts";
import { mayOpenPresentationSlide } from "#core/server/utils/presentation-access";
import { mayOpenMeetingFile } from "#core/server/utils/meeting-audience";
import { mayOpenDecisionFile } from "#core/server/utils/decision-files";
import { mayOpenIdeaFile } from "#core/server/utils/idea-files";
import { mayOpenSpaceMapFile } from "#core/server/utils/space-files";
import { mayOpenProjectFile } from "#core/server/utils/project-files";
import { mayOpenPageFile } from "#core/server/utils/page-files";
import { mayOpenFinancialReportFile } from "#core/server/utils/financial-reports";
import { emailAttachmentOrgId } from "#core/server/utils/email-attachment-files";
import { mayOpenEmailAttachment, mayOpenLinkedEmailFile } from "#core/server/utils/email-file-access";
import { mayOpenThreadFile, opensInBrowser } from "#core/server/utils/thread-files";
import { streamDirectusFile } from "#core/server/utils/asset-stream";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);

  const id = getRouterParam(event, "id");
  if (!id || !UUID.test(id)) {
    throw createError({ statusCode: 400, statusMessage: "A file id is required" });
  }

  const directus = getTypedDirectus();

  let file: { id: string; type?: string | null; filename_download?: string | null; description?: string | null; folder?: string | null; uploaded_by?: unknown };
  try {
    file = (await directus.request(
      readFile(id, { fields: ["id", "type", "filename_download", "description", "folder", "uploaded_by"] })
    )) as typeof file;
  } catch {
    throw createError({ statusCode: 404, statusMessage: "File not found" });
  }

  // Support attachments are checked against the message they're on, images
  // included; this proxy would hand any image to anyone signed in.
  if (isSupportFileMarker(file.description)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Support attachments download from /api/support/attachments/:messageId/:fileId.",
    });
  }

  // A file on a question about past finances, image or not: only its own route
  // opens it, by who may read the question (past-question-files.ts).
  if (file.description === RECORD_FILE_MARKS.pastQuestion) {
    throw createError({ statusCode: 403, statusMessage: "This file opens from Past Years." });
  }

  // A document on a past payment: who may open it turns on its row, so only
  // its own route does (transaction-files.ts).
  if (file.description === RECORD_FILE_MARKS.transaction) {
    throw createError({ statusCode: 403, statusMessage: "This file opens from its payment." });
  }

  // A vendor's proposal, contract or invoice: only its own route opens it (vendor-history.ts).
  if (file.description === RECORD_FILE_MARKS.vendor) {
    throw createError({ statusCode: 403, statusMessage: "This file opens from its vendor." });
  }

  // A slide image: file → slide → deck → who may work or view it. Until a
  // slide names the file it is served to no one, and a draft's to no member.
  if (file.description === RECORD_FILE_MARKS.slide) {
    if ((await mayOpenPresentationSlide(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A decision's file: file → option or cover → decision → the See rule.
  if (file.description === RECORD_FILE_MARKS.decision) {
    if ((await mayOpenDecisionFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // An idea's photo: file → idea → the See rule (a hidden idea's: its author
  // and whoever runs ideas). A marked file no idea names is served to no one.
  if (file.description === RECORD_FILE_MARKS.idea) {
    if ((await mayOpenIdeaFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A floor plan: file → map → whoever runs spaces, or a current occupant of a
  // unit with a space on that map. A marked file no map names: no one.
  if (file.description === RECORD_FILE_MARKS.spaceMap) {
    if ((await mayOpenSpaceMapFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A page's image: file → a page of its community naming it (its cover or a
  // content block) → may the caller open that page. One no page names: no one.
  if (file.description === RECORD_FILE_MARKS.page) {
    if ((await mayOpenPageFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A meeting's notice, recording or attachment, an image too: file → meeting
  // (its notice, recording or attachment link) → its audience. A marked file
  // no meeting names is served to no one. Transforms stay allowed.
  if (file.description === RECORD_FILE_MARKS.meeting) {
    if ((await mayOpenMeetingFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A project's file: file → project → whoever works on projects there. A
  // marked file no project names is served to no one.
  if (file.description === RECORD_FILE_MARKS.project) {
    if ((await mayOpenProjectFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A financial report's PDF: file → report → its status and audience → who
  // reads the books, or any member for a published owners report. A marked file
  // no report names is served to no one.
  if (file.description === RECORD_FILE_MARKS.financialReport) {
    if ((await mayOpenFinancialReportFile(event, id)) !== true) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
    return streamDirectusFile(event, file);
  }

  // A record's file (a photo receipt) is not an ordinary image: its record's
  // rule decides, below, as for a PDF (core/shared/records/files.ts).
  const isImage = (file.type || "").startsWith("image/") && !isRecordFileMarker(file.description);

  // An original governing document, image or not: belonging to the community
  // is not enough, because a member may not open the scan of a draft.
  const governing = await mayOpenGoverningSourceFile(event, id);
  if (governing === false) {
    throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
  }

  if (!isImage && governing !== true) {
    // Export archives have their own route, which also enforces expiry.
    if (await isDataExportArchive(id)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Export archives download from /api/org/export/:id/download.",
      });
    }

    // A lease's document is its owner's, its tenant's and the admins'
    // (lease-documents.ts). The same file filed in a library is also that
    // library's community's, by the rule below.
    // An expense's receipt is for whoever reads the books: its admins and
    // board seats (expense-receipts.ts).
    const lease = await mayOpenLeaseDocument(event, String(session.user?.id ?? ""), id);
    // A meeting's notice, recording and attachments follow the meeting: whoever
    // works meetings and a board seat, and a member it reaches once published
    // (meeting-audience.ts).
    const receipt = await mayOpenExpenseReceipt(event, id);
    const meeting = await mayOpenMeetingFile(event, id);
    const owners = await fileOwnerOrgIds(id, { except: ["hoa_leases", "payment_expenses", "hoa_meetings", "hoa_meetings_files", "hoa_meeting_papers", "hoa_emails_files"] });
    // An email's attachment opens for whoever may open the email. An old one
    // that no record names is found by the link in the email's text; its
    // folder says which community's.
    let email = await mayOpenEmailAttachment(event, id);
    if (email === null && owners.size === 0 && lease !== true && receipt !== true && meeting !== true && !isRecordFileMarker(file.description)) {
      const filed = await emailAttachmentOrgId(file.folder);
      if (filed) email = await mayOpenLinkedEmailFile(event, id, filed);
    }
    let allowed = lease === true || receipt === true || meeting === true || email === true;
    for (const orgId of allowed ? [] : owners) {
      const [member, admin] = await Promise.all([
        checkMembership(event, orgId),
        checkAdminAccess(event, orgId),
      ]);
      if (admin.isAdmin) {
        allowed = true;
        break;
      }
      if (member.isMember) {
        // A draft in the library is not yet the community's to read.
        if ((await isOnlyOnUnpublishedDocuments(id)) && !(await mayOpenDraftDocument(event, orgId))) continue;
        allowed = true;
        break;
      }
    }
    if (!allowed && !isRecordFileMarker(file.description) && (await mayOpenThreadFile(event, file))) {
      return streamDirectusFile(event, file, {
        attachment: !opensInBrowser(file.type) || getQuery(event).download !== undefined,
      });
    }
    if (!allowed) {
      throw createError({ statusCode: 403, statusMessage: "Not authorized to read this file." });
    }
  }

  return streamDirectusFile(event, file);
});
