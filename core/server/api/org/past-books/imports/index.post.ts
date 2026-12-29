/**
 * POST /api/org/past-books/imports (multipart) — import a bank statement
 * into Past Years (docs/spec-past-books.md §2, §13). The preview's fields,
 * plus `clientKey` (a UUID; a retry answers as the first).
 *
 * The same checks as the preview, again, then in order: the import
 * (`bank_statement_imports`, a draft), its rows (`bank_transactions`,
 * `source: upload`, each `statement_import` and an `external_id` of its own:
 * `ofx:<account>:<FITID>` or `upload:<import>:<line>`), and the import marked
 * `imported`. A retry of a draft finishes it. Refused, nothing is written:
 *
 *   400 needs_reading                a PDF sent without `pdfStatement` (read it first: read-pdf)
 *   400 needs_map / needs_balances   the columns or balances are not given
 *   422 unreadable                   rows that could not be read
 *   409 no_start                     no start date yet
 *   422 after_start                  rows dated on or after the start, named (`onlyBeforeStart` leaves them out)
 *   409 year_refused                 a year of the new rows is closed, or has another source
 *   409 month_shared                 a new row is in a month shared with owners
 *   422 does_not_add_up              the proof (rule 3) fails: the gap and the jump named
 *
 * A statement whose rows are all here already (the same file again, or a
 * period the feed holds) writes no rows; it is still recorded as the proof
 * for those months, unless the same statement is already recorded (`already`).
 * Only "Not in the bank feed" rows a person ticked are written.
 *
 * A PDF (PB.8) comes with `pdfStatement`: its rows and balances as the
 * assistant read them (read-pdf) and the board corrected them. Descriptions
 * are stripped of account and reference numbers again on the way in, and the
 * same proof decides: a PDF that does not add up is refused like any file.
 *
 * The uploaded file is kept and filed under Financial reports as a
 * `bank_statement` draft for the board (§2.6), after the rows and before the
 * import is marked `imported`, so a retry of a draft files it once.
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { createItems, updateItem } from "@directus/sdk";
import { isClientKey } from "#core/shared/receivables/record";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { uploadExternalId } from "#core/shared/bank/statement-import";
import { bankNote } from "#core/shared/bank/bank-layouts";
import { createAs } from "#core/server/utils/create-as";
import { guardBank } from "#core/server/utils/bank";
import { payeeKey } from "#core/shared/bank/payee-key";
import { classifyAfterImport } from "#core/server/utils/payee-classify";
import {
  IMPORT_FIELDS, fileStatement, importClientKey, importOut, pastBooksGate, preparedOut, prepareStatement, readStatementUpload, refusePast, statementSpecs, storedRowsOf,
} from "#core/server/utils/past-books";

/** Rows written per request. */
const CHUNK = 500;

const REFUSED = {
  needs_reading: [400, "Read the PDF first: the assistant reads its rows, then you check them."],
  needs_map: [400, "Choose which column is which first."],
  needs_balances: [400, "Enter the statement's opening and closing balance."],
  unreadable: [422, "Some rows could not be read. Check the dates and amounts."],
  no_start: [409, "Choose your books' start date first: only the months before it are uploaded."],
  after_start: [422, "This statement has rows on or after your books' start. Upload only the months before it."],
  year_refused: [409, "A year in this statement takes no more rows, so nothing was imported."],
  does_not_add_up: [422, "This statement does not add up, so nothing was imported."],
} as const;

export default defineEventHandler(async (event) => {
  const upload = await readStatementUpload(event);
  if (!upload.accountId) refusePast(400, "account_required", "Choose the account the statement is of.");
  if (!isClientKey(upload.clientKey)) refusePast(400, "client_key_required", "Send a clientKey so a retry cannot import twice.");
  const orgId = upload.orgId;
  const clientKey = importClientKey(orgId, upload.clientKey!);
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Uploading statements", {
    write: true,
    specs: statementSpecs(orgId, upload.accountId, upload.clientKey),
  });
  const account = read.account?.[0];
  if (!account || account.status === "hidden") refusePast(404, "not_found", "Not found");
  const accountId = String(account!.id);

  // The same request again: answer as the first.
  const prior = read.replay?.[0];
  if (prior && prior.state === "imported") return { import: importOut(prior), written: 0, already: true };
  if (prior && (prior.state === "removed" || String(prior.account) !== accountId)) {
    refusePast(409, "key_used", "That import key was already used. Reopen the upload and try again.");
  }

  const p = prepareStatement(upload, read);
  if (p.state !== "ready") {
    const [code, text] = REFUSED[p.state];
    refusePast(code, p.years[0]?.reason === "month_shared" ? "month_shared" : p.state, p.years[0]?.message ?? text, { preview: preparedOut(p) });
  }
  const s = p.statement!;

  // The same statement already recorded, with nothing new to write: nothing to do.
  if (!prior && !p.toWrite.length) {
    const same = (read.imports ?? []).find(
      (i) =>
        i.state === "imported" &&
        String(i.period_start).slice(0, 10) === s.periodStart &&
        String(i.period_end).slice(0, 10) === s.periodEnd &&
        Math.round(Number(i.opening_balance) * 100) === p.openingCents &&
        Math.round(Number(i.closing_balance) * 100) === p.closingCents,
    );
    if (same) return { import: importOut(same), written: 0, already: true };
  }

  // A full library refuses here, before anything is written.
  if (!prior?.file) await enforceStorageLimit(orgId, upload.bytes.length);

  const d = getTypedDirectus();
  const fields = {
    format: s.format,
    period_start: s.periodStart,
    period_end: s.periodEnd,
    opening_balance: p.openingCents! / 100,
    closing_balance: p.closingCents! / 100,
    already_here: p.alreadyHere.length,
    adds_up: true,
    gap: 0,
    column_map: s.format === "csv" ? p.columnMap : null,
  };

  // 1. The import, a draft until its rows are in.
  let row = prior;
  if (!row) {
    try {
      row = await guardBank(() =>
        createAs("bank_statement_imports", { organization: orgId, account: accountId, state: "draft", client_key: clientKey, row_count: 0, ...fields }, viewer.userId, {
          query: { fields: [...IMPORT_FIELDS] },
        }),
      );
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
      // Two of the same request at once: the other one is writing it.
      refusePast(409, "import_in_progress", "This statement is being imported already.");
    }
  }
  const importId = String(row!.id);

  // 2. Its rows. A draft's retry writes only the rows not stored yet.
  const storedIds = new Set(storedRowsOf(read.stored ?? []).map((r) => r.externalId).filter(Boolean));
  const drafts = p.toWrite
    .map((r) => ({ r, externalId: uploadExternalId({ format: s.format, accountId, importId, n: r.n, fitid: r.fitid }) }))
    .filter((x) => !storedIds.has(x.externalId))
    .map(({ r, externalId }) => ({
      organization: orgId,
      account: accountId,
      source: "upload",
      statement_import: importId,
      external_id: externalId,
      date: r.date,
      amount: r.cents / 100,
      name: r.name || null,
      payee_key: payeeKey({ name: r.name }),
      merchant: null,
      category_hint: null,
      note: bankNote(r),
      running_balance: r.balanceCents == null ? null : r.balanceCents / 100,
      pending: false,
      match_kind: "none",
    }));
  for (let i = 0; i < drafts.length; i += CHUNK) {
    const chunk = drafts.slice(i, i + CHUNK);
    await guardBank(() => d.request(createItems("bank_transactions" as any, chunk as any, { fields: ["id"] } as any)));
  }
  const already = storedRowsOf(read.stored ?? []).filter((r) => r.importId === importId).length;

  // 3. The file and its Financial reports entry.
  const filed = row!.file
    ? {}
    : await fileStatement({ orgId, userId: viewer.userId, upload, statement: s, account: account!, org: read.fiscalOrg?.[0] });

  // 4. Imported.
  const done = { ...fields, ...filed, state: "imported", row_count: already + drafts.length };
  await guardBank(() => d.request(updateItem("bank_statement_imports" as any, importId, done as any, { fields: ["id"] } as any)));
  // The assistant looks at new payees when the community set it to automatic; never fails the import.
  await classifyAfterImport(orgId, drafts.length);
  return { import: importOut({ ...row, ...done, id: importId, account: accountId }), written: drafts.length, already: false };
});
