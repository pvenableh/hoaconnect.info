/**
 * Old Library paths → the Library hub (docs/spec-community-simple.md §3, §7 point 3). The hub lives at
 * the documents route: `/admin/documents` for an admin, `/documents` for everyone else. The query rides
 * along; the tab is set last.
 */
import type { QueryIn } from "./decisions-redirect";

export type LibraryTab = "documents" | "governing" | "rules" | "files";

export function libraryTarget(
  slug: string | undefined,
  tab: LibraryTab,
  admin: boolean,
  query: QueryIn = {},
): { path: string; query: QueryIn } {
  return { path: `${slug ? `/${slug}` : ""}${admin ? "/admin" : ""}/documents`, query: { ...query, tab } };
}
