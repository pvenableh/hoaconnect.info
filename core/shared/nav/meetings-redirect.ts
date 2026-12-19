/**
 * The Board Room → the Meetings hub (docs/spec-community-simple.md §3, package 2.5). The room now lives inside a
 * meeting, and the whole-association plan is "Plan with the assistant" on the Meetings page (`?plan=1`). An admin
 * lands on `/admin/meetings`; a seat on the member `/meetings`, since `/admin/meetings` stays closed to seats
 * (spec §7 point 2). The query rides along; `plan` is set last.
 */
import type { QueryIn } from "./decisions-redirect";

export function boardroomTarget(slug: string | undefined, admin: boolean, query: QueryIn = {}): { path: string; query: QueryIn } {
  return { path: `${slug ? `/${slug}` : ""}${admin ? "/admin" : ""}/meetings`, query: { ...query, plan: "1" } };
}
