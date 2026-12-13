/**
 * POST /api/org/past-books/imports/preview (multipart) — read a bank
 * statement and say what importing it would do (docs/spec-past-books.md §2,
 * §13). Writes nothing.
 *
 * Fields: `orgId`, `accountId`, `file` (CSV or OFX/QFX), and optionally
 * `columnMap` (JSON; a CSV's columns, else the account's last import's),
 * `opening` and `closing` (dollars, for a CSV without a balance column) and
 * `includeNotInFeed` (JSON list of the lines a person ticked).
 *
 * Answers `state`:
 *   needs_map        a CSV whose columns are not chosen: `headers`, the remembered `columnMap`
 *   unreadable       rows whose date or amount could not be read (`problems`)
 *   no_start         the community has no start date yet
 *   after_start      rows dated on or after the start (`afterStart`): only the past is uploaded
 *   needs_balances   no opening or closing balance in the file: type them
 *   does_not_add_up  the proof (rule 3) fails: `proof.gap`, and `proof.jump` where the balance column jumps
 *   ready            `create` new rows, `alreadyHere`, `notInFeed` (tick to add), `notOnStatement`
 *
 * Who: admins and the Treasurer (`money:bill`), then payments or funds.
 */
import { pastBooksGate, preparedOut, prepareStatement, readStatementUpload, refusePast, statementSpecs } from "#core/server/utils/past-books";

export default defineEventHandler(async (event) => {
  const upload = await readStatementUpload(event);
  if (!upload.accountId) refusePast(400, "account_required", "Choose the account the statement is of.");
  const { read } = await pastBooksGate(event, upload.orgId, "canUpload", "Uploading statements", {
    write: false,
    specs: statementSpecs(upload.orgId, upload.accountId),
  });
  const account = read.account?.[0];
  if (!account || account.status === "hidden") refusePast(404, "not_found", "Not found");
  const prepared = prepareStatement(upload, read);
  return { account: { id: String(account!.id), name: account!.name ?? null, mask: account!.mask ?? null }, ...preparedOut(prepared) };
});
