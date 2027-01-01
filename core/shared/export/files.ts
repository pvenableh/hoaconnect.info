/**
 * Which of a community's stored files an export carries, and what each is
 * called in the archive.
 *
 * A file on a question about past finances goes with its question: the full
 * copy holds the questions (collections.ts, FULL_ONLY), so it holds their files;
 * the shareable copy holds neither, and its manifest and README say so. A loan's
 * documents go the same way.
 *
 * Pure: no Directus, no fs.
 */
import type { ExportTier } from "./collections";
import { NOT_LOAN_FILE, NOT_PAST_QUESTION_FILE, NOT_TRANSACTION_FILE, NOT_VENDOR_FILE, RECORD_FILE_MARKS } from "../records/files";

/** The `directus_files` filter for the files in these folders that this tier carries. */
export function exportFileFilter(tier: ExportTier, folderIds: readonly string[]) {
  const inFolders = { folder: { _in: [...folderIds] } };
  return tier === "full" ? inFolders : { _and: [inFolders, NOT_PAST_QUESTION_FILE, NOT_LOAN_FILE, NOT_TRANSACTION_FILE, NOT_VENDOR_FILE] };
}

/** The files a tier leaves out, in words, for the manifest and the README. */
export function exportFilesLeftOut(tier: ExportTier): string[] {
  return tier === "full" ? [] : ["Files on questions about past finances", "Loan documents", "Documents on past payments", "Vendor proposals and contracts"];
}

/**
 * A question's record names its file by id (`file`, `answer_file`), as a loan's
 * file record and a payment's document do (`file`), so the archived name starts with that id. Every other file keeps its own name.
 */
export function exportFileBase(file: { id: string; description?: string | null }, name: string): string {
  const namedById = file.description === RECORD_FILE_MARKS.pastQuestion || file.description === RECORD_FILE_MARKS.loan || file.description === RECORD_FILE_MARKS.transaction || file.description === RECORD_FILE_MARKS.vendor;
  return namedById ? `${file.id}-${name}` : name;
}
