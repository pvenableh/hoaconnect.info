// The Units list and record on a phone (docs/plan-ux-rollout.md W8.4, 2.9
// "Member management" and "Records"). Pure, so the page joins reads it already
// makes and the tests check the rules without mounting it.

import { matchesQuery, type AzGroup } from "#core/shared/people/az-groups";
import { OPEN_CHARGE_STATUSES } from "#core/shared/money/member-balance";
import type { TileLink } from "#core/shared/units/unit-tiles";

const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const linkUnitId = (l: TileLink) => (typeof l.unit_id === "string" ? l.unit_id : (l.unit_id?.id ?? null));
const fullName = (m: NonNullable<TileLink["member_id"]>) => [m.first_name, m.last_name].filter(Boolean).join(" ").trim();

/** Current residents' names per unit id, primary first, then by name. */
export function unitResidents(links: TileLink[], today: string): Map<string, string[]> {
  const by = new Map<string, TileLink[]>();
  for (const l of links) {
    const uid = linkUnitId(l);
    if (!uid || !l.member_id || (l.end_date && l.end_date < today)) continue;
    by.set(uid, [...(by.get(uid) ?? []), l]);
  }
  const out = new Map<string, string[]>();
  for (const [uid, ls] of by) {
    const sorted = ls.slice().sort(
      (a, b) => Number(!!b.is_primary_unit) - Number(!!a.is_primary_unit) || fullName(a.member_id!).localeCompare(fullName(b.member_id!)),
    );
    out.set(uid, [...new Set(sorted.map((l) => fullName(l.member_id!) || "Resident"))]);
  }
  return out;
}

/**
 * The heading a unit files under. A unit number of three or more digits files
 * under its floor ("101" and "118" under 1, "1203" under 12); anything else
 * under its first character ("A4" under A, "7" under 7).
 */
export function unitGroupKey(number: unknown): string {
  const n = String(number ?? "").trim().toUpperCase();
  if (/^\d{3,}$/.test(n)) return String(Number(n.slice(0, -2)));
  const c = n.charAt(0);
  return /[A-Z0-9]/.test(c) ? c : "#";
}

/** Rows grouped by `unitGroupKey`, headings and rows in natural order ("2" before "10"), "#" last. */
export function unitGroups<T>(rows: readonly T[], numberOf: (r: T) => unknown): AzGroup<T>[] {
  const sorted = [...rows].sort((a, b) => coll.compare(String(numberOf(a) ?? ""), String(numberOf(b) ?? "")));
  const by = new Map<string, T[]>();
  for (const r of sorted) {
    const k = unitGroupKey(numberOf(r));
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => (a === "#" ? 1 : b === "#" ? -1 : coll.compare(a, b)))
    .map(([letter, rows]) => ({ letter, rows }));
}

/** A unit matches when every word of the query is in its number, mailbox or a resident's name. */
export const unitMatches = (query: string, u: { number: string; mailbox?: string | null; residents: string[] }) =>
  matchesQuery(query, [u.number, u.mailbox ? `mailbox ${u.mailbox}` : "", ...u.residents]);

/** The latest `n` of a history (newest end first), and how many more there are. */
export function latest<T extends { end_date?: string | null; start_date?: string | null }>(rows: readonly T[], n = 3) {
  const sorted = [...rows].sort((a, b) =>
    String(b.end_date ?? b.start_date ?? "").localeCompare(String(a.end_date ?? a.start_date ?? "")),
  );
  return { rows: sorted.slice(0, n), more: Math.max(0, sorted.length - n), all: sorted };
}

export interface UnitCharge {
  member?: string | { id: string } | null;
  unit?: string | { id: string } | null;
  amount_remaining?: number | string | null;
}

const refId = (r: string | { id: string } | null | undefined) => (typeof r === "string" ? r : (r?.id ?? null));

/**
 * The filter for one read of a unit's open charges: those billed to the unit,
 * and those billed to its current residents with no unit named.
 */
export function unitChargesFilter(orgId: string, unitId: string, memberIds: string[]) {
  return {
    organization: { _eq: orgId },
    status: { _in: [...OPEN_CHARGE_STATUSES] },
    _or: [
      { unit: { _eq: unitId } },
      ...(memberIds.length ? [{ _and: [{ unit: { _null: true } }, { member: { _in: memberIds } }] }] : []),
    ],
  };
}

/** Dollars owed on the unit and the number of open charges, from that read. */
export function unitBalance(charges: UnitCharge[], unitId: string, memberIds: string[]) {
  const members = new Set(memberIds);
  let cents = 0;
  let count = 0;
  for (const c of charges) {
    const amount = Number(c.amount_remaining ?? 0);
    if (!(amount > 0)) continue;
    const unit = refId(c.unit);
    const member = refId(c.member);
    if (unit === unitId || (!unit && member && members.has(member))) {
      cents += Math.round(amount * 100);
      count += 1;
    }
  }
  return { owed: cents / 100, count };
}
