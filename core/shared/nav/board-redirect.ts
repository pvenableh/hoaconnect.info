/**
 * Old Board paths → the Board hub (docs/spec-community-simple.md §3, §7 point 8). The hub lives at
 * `/board` for every layout; Who handles what and Ledger become `?tab=handles` and `?tab=ledger`.
 * The query rides along; the tab is set last.
 */
import type { QueryIn } from "./decisions-redirect";

export type BoardTab = "roster" | "handles" | "ledger";

export function boardTarget(slug: string | undefined, tab: BoardTab, query: QueryIn = {}): { path: string; query: QueryIn } {
  return { path: `${slug ? `/${slug}` : ""}/board`, query: { ...query, tab } };
}
