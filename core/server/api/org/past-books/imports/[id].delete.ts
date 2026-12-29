/**
 * DELETE /api/org/past-books/imports/:id?orgId — take an imported statement
 * back out (docs/spec-past-books.md §2.6, §13). Body or query: `orgId`,
 * optionally `reason` and `clearLabels`.
 *
 * Refused while a row has a line (Past Years' labels) or a match (409
 * `import_in_use`, the rows named, `labelled` counted). `clearLabels` takes the
 * labels off first (needs the right to label too; a labelled row in a closed
 * year, or a matched row, is still refused). Any row in a month shared with
 * owners, labelled or not, refuses it (409 `month_shared`). Then: the import is marked
 * `removed` (with the reason), its rows are deleted, and its report and file:
 * deleted while never published, else withdrawn and kept. An import already
 * removed answers `already: true` and writes nothing.
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { deleteItems, updateItem } from "@directus/sdk";
import { bankRefId, guardBank } from "#core/server/utils/bank";
import { IMPORT_FIELDS, importOut, pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { ROW_FIELDS, rowYearOf, takeLinesOff } from "#core/server/utils/past-lines";
import { lockedMonthsIn, refuseShared, yearSpecs } from "#core/server/utils/past-year-rules";
import { deleteUnpublishedReport } from "#core/server/utils/financial-report-delete";
import { REFUSAL_TEXT } from "#core/shared/bank/row-lines";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const raw = (await readBody(event).catch(() => null)) ?? {};
  await requireUserSession(event);
  const orgId = String(q.orgId ?? raw.orgId ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 1000) || null : null;
  const clearLabels = raw.clearLabels === true;
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Removing a statement", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      import: {
        collection: "bank_statement_imports",
        fields: [...IMPORT_FIELDS.filter((f) => f !== "report"), "report.id", "report.status", "report.published_at", "report.file.id", "report.file.filesize"],
        filter: { ...org, id: { _eq: id || "-" } },
        limit: 1,
      },
      rows: { collection: "bank_transactions", fields: [...ROW_FIELDS, "match_kind"], filter: { ...org, statement_import: { _eq: id || "-" } }, limit: -1 },
      lines: { collection: "bank_row_lines", fields: ["id", "row"], filter: { ...org, row: { statement_import: { _eq: id || "-" } } }, limit: -1 },
    },
  });
  const imp = read.import?.[0];
  if (!id || !imp) return refusePast(404, "not_found", "Not found");
  if (imp.state === "removed") return { import: importOut(imp), removed: 0, already: true };

  const rows = read.rows ?? [];
  refuseShared(rows.map((r) => String(r.date).slice(0, 7)), lockedMonthsIn(read));
  const labelled = new Set((read.lines ?? []).map((l) => bankRefId(l.row)).filter(Boolean));
  const matched = rows.filter((r) => (r.match_kind ?? "none") !== "none");
  const inUse = rows.filter((r) => labelled.has(String(r.id)) || (r.match_kind ?? "none") !== "none");
  if (inUse.length && (!clearLabels || matched.length)) {
    refusePast(409, "import_in_use", "Some of this statement's rows are labelled. Clear their labels first.", {
      rows: inUse.map((r) => ({ id: String(r.id), date: String(r.date).slice(0, 10) })),
      labelled: labelled.size,
      matched: matched.length,
    });
  }
  if (inUse.length) {
    if (!viewer.access.canLabel) refusePast(403, "cannot_label", "Removing labels is for the board, admins and the bookkeeper.");
    const closed = new Set((read.years ?? []).filter((y) => y.state === "closed").map((y) => Number(y.year)));
    if (inUse.some((r) => closed.has(rowYearOf(r.date, read)))) refusePast(409, "year_closed", REFUSAL_TEXT.year_closed);
    await takeLinesOff(orgId, viewer.userId, inUse, (read.lines ?? []).map((l) => String(l.id)));
  }

  const d = getTypedDirectus();
  const report = imp.report && typeof imp.report === "object" ? (imp.report as Record<string, any>) : null;
  const unpublished = !!report && report.status === "draft" && !report.published_at;
  const patch = { state: "removed", removed_reason: reason, ...(unpublished ? { file: null, report: null } : {}) };
  await guardBank(() => d.request(updateItem("bank_statement_imports" as any, id, patch as any, { fields: ["id"] } as any)));
  const ids = rows.map((r) => String(r.id));
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await guardBank(() => d.request(deleteItems("bank_transactions" as any, chunk as any)));
  }
  if (report && unpublished) {
    await deleteUnpublishedReport(orgId, { id: String(report.id), fileId: bankRefId(report.file), filesize: report.file?.filesize });
  } else if (report) {
    await d.request(updateItem("hoa_financial_reports" as any, String(report.id), { status: "withdrawn" } as any, { fields: ["id"] } as any));
  }
  return { import: importOut({ ...imp, ...patch }), removed: ids.length, already: false };
});
