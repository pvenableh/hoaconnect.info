/**
 * POST /api/org/past-books/imports/read-pdf (multipart) — have the assistant
 * read a PDF bank statement (docs/spec-past-books.md §2.4, §13, PB.8). Writes
 * no row: it answers what the preview answers, plus `pdf`, the statement as
 * read (rows, opening and closing, in dollars), for the board to check and
 * correct on the fix screen and send back as `pdfStatement` to the preview
 * and the import. The same proof decides there: a PDF that does not add up
 * never imports; `doubt` names the rows where its running balance jumps.
 *
 * No account, card, routing or reference number is answered or kept: every
 * description is stripped (`stripIdentifiers`), and the last four digits the
 * statement prints are only compared with the account's mask.
 *
 * Fields: `orgId`, `accountId`, `file` (a PDF).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the assistant (`requireAiAccess`: the feature switch, the community's
 * audience and the person's own setting, and their monthly cap), then the
 * community's AI credits.
 */
import { pastBooksGate, preparedOut, prepareStatement, readStatementUpload, refusePast, statementSpecs } from "#core/server/utils/past-books";
import { readStatementPdf } from "#core/server/utils/past-books-pdf";

export default defineEventHandler(async (event) => {
  const upload = await readStatementUpload(event);
  if (!upload.accountId) refusePast(400, "account_required", "Choose the account the statement is of.");
  if (!upload.isPdf) refusePast(400, "not_pdf", "Choose a PDF statement.");
  const { viewer, read } = await pastBooksGate(event, upload.orgId, "canUpload", "Uploading statements", {
    write: false,
    specs: statementSpecs(upload.orgId, upload.accountId),
  });
  const account = read.account?.[0];
  if (!account || account.status === "hidden") refusePast(404, "not_found", "Not found");
  await requireAiAccess(event, "assistant", upload.orgId, { spends: true });

  // allow-ai-activity: readStatementPdf records its own activity row (one per read).
  const reading = await readStatementPdf(event, { orgId: upload.orgId, userId: viewer.userId, bytes: upload.bytes });
  const prepared = prepareStatement({ ...upload, pdf: reading.statement }, read);
  if (reading.last4 && account!.mask && String(account!.mask).slice(-4) !== reading.last4) prepared.warnings.push("mask_differs");
  return {
    account: { id: String(account!.id), name: account!.name ?? null, mask: account!.mask ?? null },
    ...preparedOut(prepared),
    pdf: reading.statement,
    credits: reading.credits,
  };
});
