/**
 * The library folders a public gallery never shows, by the names the library
 * gives them at its top level (STORAGE_TREE in core/server/utils/org-storage.ts):
 * records, and what people attached to comments, messages and emails.
 */
const PRIVATE_FOLDERS = ["records", "uploads"];

/** True for a top-level folder the public gallery leaves out, with everything in it. */
export const isPrivateLibraryFolder = (name: unknown): boolean =>
  typeof name === "string" && PRIVATE_FOLDERS.includes(name.trim().toLowerCase());
