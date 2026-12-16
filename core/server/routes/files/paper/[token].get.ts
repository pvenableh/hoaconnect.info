/**
 * GET /files/paper/:token — the agenda or minutes an email links to, for someone
 * who may have no account (meeting-paper-link.ts). The token is the credential.
 *
 * Answers the posted PDF; `?open=1` (the email's first button) sends a signed-in
 * member of the community to its meetings page instead. A link that has run out,
 * or whose paper is no longer open this way, goes to the file's own address, which
 * asks for sign-in and decides by the meeting's audience.
 */
import { readItems } from "@directus/sdk";
import { FILE_OPEN_PATH } from "#core/shared/domains/redirects";
import { meetingByIdSpec } from "#core/server/utils/meeting-audience";
import { PAPER_PDF_MEETING_FIELDS, paperOrgSpec, paperPdfName, postedPaperPdf } from "#core/server/utils/meeting-paper-file";
import { mayOpenByLink, readPaperLink } from "#core/server/utils/meeting-paper-link";
import { PAPER_FIELDS, PAPERS, pdfFileIdOf } from "#core/server/utils/meeting-papers";
import { sendPdf } from "#core/server/utils/money-pdf";

const idOf = (v: any): string => (v && typeof v === "object" ? String(v.id ?? "") : String(v ?? ""));

export default defineEventHandler(async (event) => {
  // The address opens the paper: never cached, indexed or passed on.
  setHeader(event, "Cache-Control", "private, no-store");
  setHeader(event, "Referrer-Policy", "no-referrer");
  setHeader(event, "X-Robots-Tag", "noindex");

  const link = readPaperLink(String(getRouterParam(event, "token") || ""));
  if (!link) throw createError({ statusCode: 404, statusMessage: "This link isn't valid. Open it from the email again." });

  const directus = getTypedDirectus();
  const first = async (collection: string, query: Record<string, unknown>) =>
    ((await directus.request(readItems(collection as never, { ...query, limit: 1 } as never))) as Array<Record<string, any>>)?.[0] ?? null;

  const paper = await first(PAPERS, { filter: { id: { _eq: link.paperId } }, fields: [...PAPER_FIELDS] });
  const orgId = idOf(paper?.organization);
  if (!paper || !orgId) throw createError({ statusCode: 404, statusMessage: "This paper is no longer available." });
  const signIn = () => {
    const file = pdfFileIdOf(paper);
    return sendRedirect(event, file ? `${FILE_OPEN_PATH}/${file}` : "/auth/login", 302);
  };
  if (link.expired) return signIn();

  const { collection: _m, ...meetingQuery } = meetingByIdSpec(orgId, idOf(paper.meeting), PAPER_PDF_MEETING_FIELDS);
  const { collection: _o, ...orgQuery } = paperOrgSpec(orgId);
  const [meeting, org] = await Promise.all([
    first("hoa_meetings", meetingQuery),
    first("hoa_organizations", orgQuery),
  ]);
  if (!meeting || !mayOpenByLink(paper, meeting)) return signIn();

  const open = String(getQuery(event).open ?? "") === "1";
  if (open && org?.slug && (await getUserSession(event)).user) {
    const { allowed } = await getRoleContext(event, orgId).catch(() => ({ allowed: false }));
    if (allowed) return sendRedirect(event, `/${org.slug}/meetings`, 302);
  }

  const pdf = await postedPaperPdf({ orgId, meeting, org, row: paper, kind: paper.kind, userId: "" });
  const name = paperPdfName(meeting, paper.kind);
  const body = sendPdf(event, pdf, name);
  if (!open) setHeader(event, "Content-Disposition", `attachment; filename="${name}"`);
  return body;
});
