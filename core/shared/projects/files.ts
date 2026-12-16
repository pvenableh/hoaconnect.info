/**
 * A project's files (hoa_projects_files): the bids, contracts, plans and
 * photos its team keeps with it. What the Files tab and its routes agree on.
 * Pure: no Directus.
 */

/** A project holds at most this many files. */
export const MAX_PROJECT_FILES = 50;
/** One upload is one Vercel request, which tops out at 4.5 MB (the browser redraws a larger photo to fit first). */
export const MAX_PROJECT_FILE_BYTES = 4 * 1024 * 1024;
/** What the file picker offers; the route checks the bytes themselves. */
export const PROJECT_FILE_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

export interface ProjectFile {
  /** The file. */
  id: string;
  filename: string | null;
  filesize: number | null;
  isImage: boolean;
  /** Through the asset proxy, never a bare Directus /assets URL. */
  url: string;
}

/** A hoa_projects_files row as the Files tab shows it; null for a link to no file. */
export function projectFileOut(row: any): ProjectFile | null {
  const file = row?.directus_files_id;
  const id = typeof file === "string" ? file : (file?.id ?? null);
  if (!id) return null;
  const meta = file && typeof file === "object" ? file : {};
  const size = Number(meta.filesize);
  return {
    id: String(id),
    filename: meta.filename_download ?? null,
    filesize: meta.filesize != null && Number.isFinite(size) ? size : null,
    isImage: String(meta.type ?? "").startsWith("image/"),
    url: `/api/directus/assets/${id}`,
  };
}
