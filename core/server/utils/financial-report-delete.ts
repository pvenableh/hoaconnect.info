/**
 * Delete a financial report that was never published, then its file, and give
 * the file's bytes back to the community's storage counter. The row goes first:
 * a failed file delete leaves an orphan served to no one, not a leak.
 */
import { deleteFiles, deleteItem } from "@directus/sdk";

export async function deleteUnpublishedReport(orgId: string, report: { id: string; fileId: string | null; filesize?: unknown }): Promise<void> {
  const directus = getTypedDirectus();
  await directus.request(deleteItem("hoa_financial_reports" as never, report.id as never));
  // Never indexed; this clears any stray chunks and never fails the request.
  await removeItemChunks("hoa_financial_reports", report.id).catch((e) => console.warn("[financial-reports] chunk cleanup failed:", e?.message ?? e));
  if (!report.fileId) return;
  try {
    await directus.request((deleteFiles as any)([report.fileId]));
    await addOrgStorageUsage(orgId, -(Number(report.filesize) || 0));
  } catch (e: any) {
    console.error("[financial-reports] file not deleted:", e?.message ?? e);
  }
}
