// What a unit's tile says (plan-operate-first-ux §3.5): who lives there, as what,
// what they owe, and a status dot. Pure, so the Units page does ONE batched read
// of units and ONE of occupancy links and this joins them — no read per tile.

export interface TileUnit {
  id: string;
  unit_number: string | number | null;
  status?: string | null;
}

/** A `hoa_member_units` row with the member's name and balance expanded. */
export interface TileLink {
  unit_id?: string | { id: string } | null;
  is_primary_unit?: boolean | null;
  member_type?: string | null;
  end_date?: string | null;
  member_id?: {
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    member_type?: string | null;
    outstanding_balance?: number | null;
  } | null;
}

export type TileStatus = "ok" | "warn" | "bad" | "neutral";

export interface UnitTile {
  id: string;
  number: string;
  /** Primary occupant's name ("Maya Chen", "Maya Chen +1"), or null when vacant. */
  occupant: string | null;
  role: "Owner" | "Tenant" | null;
  /** Dollars owed across this unit's occupants; 0 when nothing is owed. */
  balance: number;
  status: TileStatus;
  statusLabel: string;
}

const linkUnitId = (l: TileLink) =>
  typeof l.unit_id === "string" ? l.unit_id : (l.unit_id?.id ?? null);

const isCurrent = (l: TileLink, today: string) => !l.end_date || l.end_date >= today;

const fullName = (m: NonNullable<TileLink["member_id"]>) =>
  [m.first_name, m.last_name].filter(Boolean).join(" ").trim();

/**
 * A member's balance is counted once, on their primary unit (or their first, when
 * none is marked), so a member with two units does not make both read as owing.
 */
function balanceOwner(links: TileLink[], today: string) {
  const byMember = new Map<string, TileLink[]>();
  for (const l of links) {
    if (!l.member_id || !isCurrent(l, today)) continue;
    byMember.set(l.member_id.id, [...(byMember.get(l.member_id.id) ?? []), l]);
  }
  const owner = new Map<string, TileLink>();
  for (const [id, ls] of byMember) owner.set(id, ls.find((l) => l.is_primary_unit) ?? ls[0]!);
  return owner;
}

export function unitTiles(units: TileUnit[], links: TileLink[], today: string): UnitTile[] {
  const owner = balanceOwner(links, today);
  const byUnit = new Map<string, TileLink[]>();
  for (const l of links) {
    const uid = linkUnitId(l);
    if (!uid || !l.member_id || !isCurrent(l, today)) continue;
    byUnit.set(uid, [...(byUnit.get(uid) ?? []), l]);
  }

  return units.map((u) => {
    // Primary occupants first, then by name, so the tile's name is stable.
    const occ = (byUnit.get(u.id) ?? []).slice().sort(
      (a, b) =>
        Number(!!b.is_primary_unit) - Number(!!a.is_primary_unit) ||
        fullName(a.member_id!).localeCompare(fullName(b.member_id!)),
    );
    const first = occ[0];
    const name = first ? fullName(first.member_id!) : "";
    const occupant = first ? `${name || "Resident"}${occ.length > 1 ? ` +${occ.length - 1}` : ""}` : null;
    const type = first ? (first.member_type ?? first.member_id!.member_type) : null;
    const role = type === "owner" ? "Owner" : type === "tenant" ? "Tenant" : null;
    const balance = occ.reduce((sum, l) => {
      const owed = Number(l.member_id!.outstanding_balance ?? 0);
      return owner.get(l.member_id!.id) === l && owed > 0 ? sum + owed : sum;
    }, 0);

    let status: TileStatus;
    let statusLabel: string;
    if (u.status === "inactive") [status, statusLabel] = ["neutral", "Inactive"];
    else if (balance > 0) [status, statusLabel] = ["bad", "Balance owed"];
    else if (!occupant) [status, statusLabel] = ["warn", "Vacant"];
    else [status, statusLabel] = ["ok", "Active"];

    return { id: u.id, number: String(u.unit_number ?? ""), occupant, role, balance, status, statusLabel };
  });
}

export interface UnitsSummary {
  units: number;
  occupied: number;
  vacant: number;
  owing: number;
  owed: number;
}

export function unitsSummary(tiles: UnitTile[]): UnitsSummary {
  const active = tiles.filter((t) => t.status !== "neutral");
  return {
    units: tiles.length,
    occupied: active.filter((t) => t.occupant).length,
    vacant: active.filter((t) => !t.occupant).length,
    owing: tiles.filter((t) => t.balance > 0).length,
    owed: tiles.reduce((s, t) => s + t.balance, 0),
  };
}

export const formatBalance = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
