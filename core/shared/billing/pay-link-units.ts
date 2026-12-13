/**
 * The units a household's pay link covers (docs/spec-pay-link.md §5, §6.3):
 * the page's "Unit 201 · Unit 202" and the desk's Turn Off confirm read the
 * same rows the same way.
 */
import { isCurrentLink } from "#core/shared/members/residency";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export const unitLabel = (n: unknown): string => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

/** The household's unit memberships, for `linkUnits`. */
export const memberUnitsSpec = (memberId: string) => ({
  collection: "hoa_member_units",
  filter: { member_id: { id: { _eq: memberId } } },
  fields: ["unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date", "status"],
  limit: 100,
});

/** The units a household's link covers today: its home first, then by number. */
export function linkUnits(rows: readonly any[], now: Date): Array<{ id: string; label: string; home: boolean }> {
  const current = rows.filter((l) => l.unit_id && l.status !== "archived" && isCurrentLink(l, now));
  const home = current.find((l) => l.is_primary_unit) ?? (current.length === 1 ? current[0] : undefined);
  return current
    .map((l) => ({ id: String(idOf(l.unit_id)), label: unitLabel(l.unit_id?.unit_number), home: l === home }))
    .filter((u, i, all) => all.findIndex((x) => x.id === u.id) === i)
    .sort((a, b) => Number(b.home) - Number(a.home) || a.label.localeCompare(b.label, "en-US", { numeric: true }));
}

