/**
 * Door-access people and entries, matched to the community's own units and
 * members in HOA Connect (docs/spec-connections.md, "Units and members").
 *
 * Matched at read time, never stored:
 *   - the unit, by the door system's unit number against `hoa_units.unit_number`
 *     (trimmed, case and leading zeros ignored);
 *   - the member, by email (case ignored) against `hoa_members.email` or the
 *     member's user email.
 *
 * Flags, only for a person the door system still lets in, are what an admin
 * should look at: the door system files them under a unit, with an email no
 * member of the community has (`no_member`); the member is no longer active
 * (`member_inactive`); the member lives in another unit (`unit_differs`); the
 * door system's unit is not one of the community's (`unknown_unit`).
 *
 * Pure: no Directus, no H3.
 */
import type { AccessEvent, AccessPerson } from "./categories";

export type AccessLinkFlag = "no_member" | "member_inactive" | "unit_differs" | "unknown_unit";

export const ACCESS_LINK_FLAGS: readonly AccessLinkFlag[] = ["no_member", "member_inactive", "unit_differs", "unknown_unit"];

export interface AccessUnitLink {
  /** The HOA unit's id, or null when the community has no unit with this number. */
  readonly id: string | null;
  /** The unit number as HOA Connect writes it (as the door system does when unknown). */
  readonly number: string;
}

export interface AccessMemberLink {
  readonly id: string;
  readonly name: string | null;
  /** hoa_members.status: active, inactive, pending, archived. */
  readonly status: string;
  /** The member's current units, as HOA Connect numbers them. */
  readonly units: readonly string[];
}

export interface AccessPersonLink {
  readonly unit: AccessUnitLink | null;
  /** Admins only: null for a `security` helper, who sees the unit and the flags. */
  readonly member: AccessMemberLink | null;
  /** How the member was found ("email"), or only the unit ("unit"), or neither. */
  readonly matchedBy: "email" | "unit" | null;
  readonly flags: readonly AccessLinkFlag[];
}

export type LinkedAccessPerson = AccessPerson & { readonly link: AccessPersonLink };

/** An entry with the unit of the person who came in, when the door system knows it. */
export type LinkedAccessEvent = AccessEvent & { readonly unit: AccessUnitLink | null };

// ── The community's side, as read from Directus ─────────────────────────────

export interface RosterUnitRow {
  readonly id: string;
  readonly unit_number?: string | number | null;
  readonly status?: string | null;
}

export interface RosterMemberRow {
  readonly id: string;
  readonly email?: string | null;
  readonly first_name?: string | null;
  readonly last_name?: string | null;
  readonly status?: string | null;
  readonly user?: { readonly email?: string | null } | string | null;
}

export interface RosterHomeRow {
  readonly member_id?: string | { readonly id?: string | null } | null;
  readonly unit_id?: string | { readonly id?: string | null } | null;
  readonly end_date?: string | null;
  readonly status?: string | null;
}

interface RosterMember {
  readonly id: string;
  readonly name: string | null;
  readonly status: string;
  readonly unitIds: ReadonlySet<string>;
}

export interface Roster {
  /** Normalized unit number → the unit. */
  readonly units: ReadonlyMap<string, { readonly id: string; readonly number: string }>;
  readonly unitNumbers: ReadonlyMap<string, string>;
  /** Lower-cased email → member. */
  readonly members: ReadonlyMap<string, RosterMember>;
}

/** "Unit 012 " → "12"; "apt 4b" → "4B". Empty → "". */
export function normalizeUnitNumber(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toUpperCase()
    .replace(/^(UNIT|APT\.?|APARTMENT|SUITE|STE\.?|#)\s*/, "")
    .replace(/\s+/g, "")
    .replace(/^0+(?=[0-9A-Z])/, "");
}

const emailKey = (v: unknown) => (typeof v === "string" && v.includes("@") ? v.trim().toLowerCase() : null);
const idOf = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? ((v as { id?: unknown }).id as string | undefined) ?? null : null);

/** The roster from the three reads. A home that ended before `today` (YYYY-MM-DD) does not count. */
export function buildRoster(
  rows: { readonly units?: readonly RosterUnitRow[]; readonly members?: readonly RosterMemberRow[]; readonly homes?: readonly RosterHomeRow[] },
  today: string
): Roster {
  const units = new Map<string, { id: string; number: string }>();
  const unitNumbers = new Map<string, string>();
  for (const u of rows.units ?? []) {
    if (u.status === "archived") continue;
    const key = normalizeUnitNumber(u.unit_number);
    if (!key || units.has(key)) continue;
    const number = String(u.unit_number).trim();
    units.set(key, { id: u.id, number });
    unitNumbers.set(u.id, number);
  }
  const homes = new Map<string, Set<string>>();
  for (const h of rows.homes ?? []) {
    const m = idOf(h.member_id);
    const u = idOf(h.unit_id);
    if (!m || !u || h.status === "archived" || (h.end_date && h.end_date < today)) continue;
    if (!homes.has(m)) homes.set(m, new Set());
    homes.get(m)!.add(u);
  }
  const members = new Map<string, RosterMember>();
  for (const m of rows.members ?? []) {
    const name = [m.first_name, m.last_name].filter((x) => typeof x === "string" && x.trim()).join(" ") || null;
    const member: RosterMember = { id: m.id, name, status: m.status ?? "active", unitIds: homes.get(m.id) ?? new Set() };
    const userEmail = m.user && typeof m.user === "object" ? m.user.email : null;
    for (const e of [emailKey(m.email), emailKey(userEmail)]) {
      if (!e) continue;
      // Two rows with one email: the active one wins.
      const had = members.get(e);
      if (!had || (had.status !== "active" && member.status === "active")) members.set(e, member);
    }
  }
  return { units, unitNumbers, members };
}

/** The community's unit for a door-system unit number, or an unknown one. */
export function unitLinkOf(number: string | null | undefined, roster: Roster): AccessUnitLink | null {
  const key = normalizeUnitNumber(number);
  if (!key) return null;
  const hit = roster.units.get(key);
  return hit ? { id: hit.id, number: hit.number } : { id: null, number: String(number).trim() };
}

/** One person, matched. `withMember` is false for a viewer who may not see members (a `security` helper). */
export function linkPerson(person: AccessPerson, roster: Roster, opts: { readonly withMember: boolean }): AccessPersonLink {
  const email = emailKey(person.email);
  const member = email ? roster.members.get(email) ?? null : null;
  const memberUnits = member ? [...member.unitIds].map((id) => roster.unitNumbers.get(id)).filter((n): n is string => !!n).sort() : [];

  let unit = unitLinkOf(person.unit, roster);
  // No unit in the door system: the member's one home, if they have exactly one.
  if (!unit && member && member.unitIds.size === 1) {
    const id = [...member.unitIds][0]!;
    const number = roster.unitNumbers.get(id);
    if (number) unit = { id, number };
  }

  const flags: AccessLinkFlag[] = [];
  if (person.active) {
    if (unit && !unit.id) flags.push("unknown_unit");
    if (member) {
      if (member.status !== "active") flags.push("member_inactive");
      if (unit?.id && member.unitIds.size && !member.unitIds.has(unit.id)) flags.push("unit_differs");
    } else if (person.unit && email) {
      flags.push("no_member");
    }
  }

  return {
    unit,
    member: member && opts.withMember ? { id: member.id, name: member.name, status: member.status, units: memberUnits } : null,
    matchedBy: member ? "email" : unit?.id ? "unit" : null,
    flags,
  };
}

/** The words for a flag, as People shows them. */
export function accessLinkFlagText(flag: AccessLinkFlag, link: AccessPersonLink): string {
  switch (flag) {
    case "no_member":
      return "No member with this email";
    case "member_inactive":
      return link.member ? `Member is ${link.member.status}` : "Member no longer active";
    case "unit_differs":
      return link.member?.units.length ? `HOA Connect says unit ${link.member.units.join(", ")}` : "Lives in another unit";
    case "unknown_unit":
      return "Unit not in HOA Connect";
  }
}
