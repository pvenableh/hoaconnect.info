// Charges an owner's representative may see and pay for the owner.
//
// The board turns it on per unit link (`hoa_member_units.can_manage_billing`),
// and it reaches only that unit: a charge of one of its current owners that
// names the unit, or that names no unit while the unit is that owner's home
// (chargeHome's rule). The owner's other units, the unit's tenants' own charges
// and the owner's saved payment methods stay out of reach. The charge stays the
// owner's: only who may read and pay it changes. Pure; the reads are in
// core/server/utils/managed-billing.ts.
import { isCurrentLink, normalizeResidency, representedLinks } from "../members/residency";

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v);

/** One of the caller's own unit links, as stored. */
export interface OwnLink {
  unit_id?: unknown;
  member_type?: unknown;
  end_date?: string | null;
  can_manage_billing?: boolean | null;
}

/** Any link of a member who has one on a managed unit, with the member and unit expanded. */
export interface HouseholdLink {
  unit_id?: { id?: string; unit_number?: string | null } | string | null;
  member_type?: unknown;
  is_primary_unit?: boolean | null;
  end_date?: string | null;
  member_id?: { id?: string; first_name?: string | null; last_name?: string | null; member_type?: unknown } | string | null;
}

export interface ManagedOwner {
  memberId: string;
  name: string;
  /** The managed units this person owns now: id and number. */
  units: Array<{ id: string; number: string | null }>;
  /** The managed unit that is their home, so charges with no unit belong to it. */
  home: { id: string; number: string | null } | null;
}

/** The units whose billing the caller manages now. */
export function managedUnitIds(links: OwnLink[], asOf: Date = new Date()): string[] {
  const mine = representedLinks({ units: links }, { asOf }) as OwnLink[];
  return [...new Set(mine.filter((l) => l.can_manage_billing === true).map((l) => idOf(l.unit_id)).filter((id): id is string => !!id))];
}

/** Those units' current owners, never the caller (their own charges are theirs already). */
export function managedOwners(unitIds: string[], links: HouseholdLink[], callerId: string, asOf: Date = new Date()): ManagedOwner[] {
  const managed = new Set(unitIds);
  const byMember = new Map<string, HouseholdLink[]>();
  for (const l of links) {
    const member = idOf(l.member_id);
    if (!member || member === callerId || !isCurrentLink(l, asOf)) continue;
    byMember.set(member, [...(byMember.get(member) ?? []), l]);
  }
  const unitOf = (l: HouseholdLink) => {
    const id = idOf(l.unit_id);
    return id && managed.has(id) ? { id, number: typeof l.unit_id === "object" ? (l.unit_id?.unit_number ?? null) : null } : null;
  };
  const out: ManagedOwner[] = [];
  for (const [memberId, mine] of byMember) {
    const m = typeof mine[0]!.member_id === "object" ? mine[0]!.member_id : null;
    // A link that says nothing falls back to the person's own row, as residencyFor does.
    const owns = (l: HouseholdLink) => (l.member_type == null ? normalizeResidency(m?.member_type) : normalizeResidency(l.member_type)) === "owner";
    const units = mine.filter(owns).map(unitOf).filter((u): u is { id: string; number: string | null } => !!u);
    if (!units.length) continue;
    const homeLink = mine.find((l) => l.is_primary_unit) ?? (mine.length === 1 ? mine[0] : undefined);
    const home = homeLink && owns(homeLink) ? unitOf(homeLink) : null;
    out.push({ memberId, name: [m?.first_name, m?.last_name].filter(Boolean).join(" ").trim() || "The owner", units, home });
  }
  return out;
}

/** Whose charge this is and for which managed unit; null when the caller does not manage it. */
export function managedChargeFor(
  owners: ManagedOwner[],
  charge: { member?: unknown; unit?: unknown }
): { owner: ManagedOwner; unit: { id: string; number: string | null } } | null {
  const owner = owners.find((o) => o.memberId === idOf(charge.member));
  if (!owner) return null;
  const unitId = idOf(charge.unit);
  const unit = unitId ? owner.units.find((u) => u.id === unitId) : owner.home;
  return unit ? { owner, unit } : null;
}

/** What a page says about it: "For Jane Ames · Unit 201". */
export interface ChargeForOwner {
  name: string;
  unit: string | null;
  /** The owner's member id: the pay sheet's `payerKey` (spec §2.5). */
  memberId?: string;
}
export const forOwner = (m: NonNullable<ReturnType<typeof managedChargeFor>>): ChargeForOwner => ({ name: m.owner.name, unit: m.unit.number });
export const forOwnerWords = (f: ChargeForOwner): string => [`For ${f.name}`, f.unit ? `Unit ${f.unit}` : null].filter(Boolean).join(" · ");
