/**
 * Old Decisions paths → the Decisions hub (docs/spec-community-simple.md §3). The hub lives at the
 * polls route (§7 point 3), so the old Ideas list is `/polls?tab=ideas`. The query rides along.
 */
export type QueryIn = Record<string, string | null | (string | null)[] | undefined>;

export function ideasListTarget(slug: string | undefined, query: QueryIn = {}): { path: string; query: QueryIn } {
  return { path: `${slug ? `/${slug}` : ""}/polls`, query: { ...query, tab: "ideas" } };
}
