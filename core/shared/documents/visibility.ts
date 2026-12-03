/**
 * Which documents the member Documents page lists for a viewer.
 *
 * Everyone sees what is published. A member helping with documents (a team
 * helper or committee holding the `documents` area, docs/spec-delegation.md)
 * also sees drafts: Home's queue counts them as their work ("1 draft
 * document"), and `/admin/documents` is admin-only, so without this the
 * draft it counted was nowhere they could open.
 *
 * Directus already lets a member read every document in their community; the
 * published-only filter was the page's, so this widens the page, not a policy.
 *
 * Pure: no Directus, no Vue.
 */

export function documentStatusesFor(helps: readonly string[] | null | undefined): string[] {
  return helps?.includes("documents") ? ["published", "draft"] : ["published"];
}
