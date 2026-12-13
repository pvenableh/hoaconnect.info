/**
 * DELETE /api/org/past-books/imports/:id?orgId — take an imported statement
 * back out (docs/spec-past-books.md §2.6, §13). Body or query: `orgId`,
 * optionally `reason`.
 *
 * Allowed only while none of its rows has a line (Past Years' labels), a
 * confirmed unit or vendor, or a match (409 `import_in_use`, the rows named).
 * Then: the import is marked `removed` (with the reason), its rows are deleted,
 * and its Financial reports entry, if any, is withdrawn. An import already
 * removed answers `already: true` and writes nothing.
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { deleteItems, updateItem } from "@directus/sdk";
import { bankRefId, guardBank } from "#core/server/utils/bank";
import { IMPORT_FIELDS, importOut, pastBooksGate, refusePast } from "#core/server/utils/past-books";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const raw = (await readBody(event).catch(() => null)) ?? {};
  await requireUserSession(event);
  const orgId = String(q.orgId ?? raw.orgId ?? "").trim();
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId is required" });
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 1000) || null : null;
  const org = { organization: { _eq: orgId } };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Removing a statement", {
    write: true,
    specs: {
      import: { collection: "bank_statement_imports", fields: [...IMPORT_FIELDS], filter: { ...org, id: { _eq: id || "-" } }, limit: 1 },
      rows: { collection: "bank_transactions", fields: ["id", "date", "unit", "vendor", "match_kind"], filter: { ...org, statement_import: { _eq: id || "-" } }, limit: -1 },
      lines: { collection: "bank_row_lines", fields: ["id", "row"], filter: { ...org, row: { statement_import: { _eq: id || "-" } } }, limit: -1 },
    },
  });
  const imp = read.import?.[0];
  if (!id || !imp) return refusePast(404, "not_found", "Not found");
  if (imp.state === "removed") return { import: importOut(imp), removed: 0, already: true };

  const rows = read.rows ?? [];
  const labelled = new Set((read.lines ?? []).map((l) => bankRefId(l.row)).filter(Boolean));
  const inUse = rows.filter((r) => labelled.has(String(r.id)) || bankRefId(r.unit) || bankRefId(r.vendor) || (r.match_kind ?? "none") !== "none");
  if (inUse.length) {
    refusePast(409, "import_in_use", "Some of this statement's rows are labelled. Clear their labels first.", {
      rows: inUse.map((r) => ({ id: String(r.id), date: String(r.date).slice(0, 10) })),
    });
  }

  const d = getTypedDirectus();
  const patch = { state: "removed", removed_reason: reason };
  await guardBank(() => d.request(updateItem("bank_statement_imports" as any, id, patch as any, { fields: ["id"] } as any)));
  const ids = rows.map((r) => String(r.id));
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await guardBank(() => d.request(deleteItems("bank_transactions" as any, chunk as any)));
  }
  const report = bankRefId(imp.report);
  if (report) await d.request(updateItem("hoa_financial_reports" as any, report, { status: "withdrawn" } as any, { fields: ["id"] } as any));
  return { import: importOut({ ...imp, ...patch }), removed: ids.length, already: false };
});
