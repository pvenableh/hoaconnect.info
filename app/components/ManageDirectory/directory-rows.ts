/**
 * The manager directory's rows (docs/plan-ux-rollout.md W8.6): what
 * /api/org/directory returns, shaped for the A–Z lookup. Pure, so the page
 * and its test group and search the same rows.
 */
import { azGroups, matchesQuery, type AzGroup } from "#core/shared/people/az-groups";

export interface DirectoryMember {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  /** The residency word, lower case ("owner", "tenant", "owner's property manager"). */
  member_type?: string | null;
  /** The current unit numbers, "4B" or "4B, 12". */
  unit?: string | null;
  /** The community's id: only on the "All my communities" read. */
  organization?: string | null;
}

export interface DirectoryRow {
  id: string;
  name: string;
  /** Files the row: last name, then first. */
  sortKey: string;
  unit: string | null;
  residency: string | null;
  community: string | null;
  email: string | null;
  phone: string | null;
  /** unit · residency word · community (when the list spans communities). */
  meta: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function directoryRow(m: DirectoryMember, communityName?: string | null): DirectoryRow {
  const first = (m.first_name ?? "").trim();
  const last = (m.last_name ?? "").trim();
  const name = [first, last].filter(Boolean).join(" ") || m.email?.trim() || "Unnamed member";
  const residency = m.member_type?.trim() ? cap(m.member_type.trim()) : null;
  const unit = m.unit?.trim() || null;
  const community = communityName?.trim() || null;
  return {
    id: m.id,
    name,
    sortKey: `${last || first || name} ${first}`.trim(),
    unit,
    residency,
    community,
    email: m.email?.trim() || null,
    phone: m.phone?.trim() || null,
    meta: [unit ? `Unit ${unit}` : null, residency, community].filter(Boolean).join(" · "),
  };
}

/**
 * The rows, searched over name, unit, email and phone (and community, when it
 * shows), grouped A–Z by last name.
 */
export function directoryGroups(rows: readonly DirectoryRow[], query: string): AzGroup<DirectoryRow>[] {
  const hits = rows.filter((r) => matchesQuery(query, [r.name, r.unit, r.email, r.phone, r.community]));
  return azGroups(hits, (r) => r.sortKey);
}
