// A library file that is only on unpublished documents is not for residents
// yet, though it sits in their community's folder.

import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";

/** True when the file is on a community document and none that carries it is published. */
export async function isOnlyOnUnpublishedDocuments(fileId: string): Promise<boolean> {
  const rows = (await getTypedDirectus().request(
    readItems("hoa_documents", { filter: { file: { _eq: fileId } }, fields: ["status"], limit: -1 })
  )) as Array<{ status?: string | null }>;
  return !!rows?.length && rows.every((r) => r.status !== "published");
}

/** May this member open such a file? Only whoever works the community's documents. */
export async function mayOpenDraftDocument(event: H3Event, orgId: string): Promise<boolean> {
  return requireAreaWork(event, orgId, "documents").then(() => true, () => false);
}
