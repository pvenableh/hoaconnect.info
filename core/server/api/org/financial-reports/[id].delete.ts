/**
 * DELETE /api/org/financial-reports/[id]?orgId= — a draft only, by the person
 * who uploaded it or an admin (docs/spec-finance-levels.md §3). A published or
 * withdrawn report stays on record. Removes the row, then its file, and gives
 * the file's bytes back to the community's storage counter. A draft was never
 * indexed, so it has no Ask the HOA chunks.
 */
import { deleteFiles, deleteItem } from "@directus/sdk";

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : ((v as { id?: unknown } | null)?.id as string | undefined) ?? null;

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const { rows, viewer } = await readReportContext(event, orgId, {
    report: { collection: "hoa_financial_reports", filter: { _and: [{ id: { _eq: id } }, { organization: { _eq: orgId } }] }, fields: ["id", "status", "user_created", "file.id", "file.filesize"], limit: 1 },
  });
  requireReportWriter(viewer);
  const row = rows.report?.[0];
  if (!row) throw createError({ statusCode: 404, message: "Report not found." });
  if (row.status !== "draft") throw createError({ statusCode: 409, message: "Only a draft can be deleted. A published report is withdrawn and stays on record." });
  if (!viewer.isAdmin && idOf(row.user_created) !== viewer.userId) {
    throw createError({ statusCode: 403, message: "Only whoever uploaded a draft, or an admin, can delete it." });
  }

  const directus = getTypedDirectus();
  await directus.request(deleteItem("hoa_financial_reports" as never, id as never));
  // A draft was never indexed; this clears any stray chunks and never fails the request.
  await removeItemChunks("hoa_financial_reports", id).catch((e) => console.warn("[financial-reports] chunk cleanup failed:", e?.message ?? e));
  const fileId = idOf(row.file);
  if (fileId) {
    // The row is gone and nothing names the file (served to no one): a failed delete leaves an orphan, not a leak.
    try {
      await directus.request((deleteFiles as any)([fileId]));
      await addOrgStorageUsage(orgId, -(Number(row.file?.filesize) || 0));
    } catch (e: any) {
      console.error("[financial-reports] file not deleted:", e?.message ?? e);
    }
  }
  return { deleted: true };
});
