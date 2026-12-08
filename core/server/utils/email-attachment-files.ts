/**
 * Which community's "Email attachments" folder is this? The folder must sit
 * directly under that community's library root. Null for any other folder.
 */
import { readFolder, readItems } from "@directus/sdk";
import { EMAIL_ATTACHMENTS_FOLDER } from "#core/shared/files/email-attachments";

export async function emailAttachmentOrgId(folderId: string | null | undefined): Promise<string | null> {
  if (!folderId) return null;
  const directus = getTypedDirectus();
  try {
    const folder = (await directus.request(readFolder(folderId, { fields: ["name", "parent"] }))) as unknown as {
      name?: string | null;
      parent?: string | null;
    };
    if (folder?.name !== EMAIL_ATTACHMENTS_FOLDER || !folder.parent) return null;
    const orgs = (await directus.request(
      readItems("hoa_organizations", { filter: { folder: { _eq: folder.parent } }, fields: ["id"], limit: 1 } as never)
    )) as unknown as Array<{ id: string }>;
    return orgs[0]?.id ?? null;
  } catch {
    return null;
  }
}
