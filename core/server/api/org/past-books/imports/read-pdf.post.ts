/**
 * POST /api/org/past-books/imports/read-pdf (multipart) — have the assistant
 * read a PDF bank statement (docs/spec-past-books.md §2.4, §13, PB.8). Writes
 * no row and names no account: it answers `pdf`, the statement as read (rows,
 * opening and closing, in dollars), `last4`, the last four digits it prints (or
 * null), and `credits`. The preview and the import take `pdf` back as
 * `pdfStatement` for the chosen account, so choosing or changing the account
 * costs nothing and the same proof decides.
 *
 * No account, card, routing or reference number is kept: every description is
 * stripped (`stripIdentifiers`), and only the account number's last four digits
 * are answered, to place the statement.
 *
 * Fields: `orgId`, `file` (a PDF).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the assistant (`requireAiAccess`: the feature switch, the community's
 * audience and the person's own setting, and their monthly cap), then the
 * community's AI credits. Everything that would refuse the import is refused
 * here, before any credit is spent: the QuickBooks lock and the demo (a write),
 * no start date, and full storage.
 */
import { booksStartFrom } from "#core/server/utils/bank";
import { pastBooksGate, readStatementUpload, refusePast } from "#core/server/utils/past-books";
import { readStatementPdf } from "#core/server/utils/past-books-pdf";
import { yearSpecs } from "#core/server/utils/past-year-rules";

export default defineEventHandler(async (event) => {
  const upload = await readStatementUpload(event);
  if (!upload.isPdf) refusePast(400, "not_pdf", "Choose a PDF statement.");
  const { viewer, read } = await pastBooksGate(event, upload.orgId, "canUpload", "Uploading statements", {
    write: true,
    specs: yearSpecs(upload.orgId),
  });
  if (!booksStartFrom(read)) refusePast(409, "no_start", "Choose your books' start date first: only the months before it are uploaded.");
  await enforceStorageLimit(upload.orgId, upload.bytes.length);
  await requireAiAccess(event, "assistant", upload.orgId, { spends: true });

  // allow-ai-activity: readStatementPdf records its own activity row (one per read).
  const reading = await readStatementPdf(event, { orgId: upload.orgId, userId: viewer.userId, bytes: upload.bytes });
  return { pdf: reading.statement, last4: reading.last4, credits: reading.credits };
});
