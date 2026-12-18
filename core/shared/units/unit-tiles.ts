// What a unit's tile says (plan-operate-first-ux §3.5): who lives there, as what,
// what they owe, and a status dot. Pure, so the Units page does one batched read
// each of units, occupancy links and open charges and this joins them — no read
// per tile. What is owed comes from the charges themselves (`payment_requests.
// amount_remaining`), not `hoa_members.outstanding_balance`, which nothing writes.

import { openCharges, owedCents } from "../money/summary";

export interface TileUnit {
  id: string;
  unit_number: string | number | null;
  status?: string | null;
}

/** A `hoa_member_units` row with the member's name expanded. */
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
  } | null;
}

/** An open `payment_requests` row (active, partially paid or overdue). */
export interface TileCharge {
  member?: string | { id: string } | null;
  unit?: string | { id: string } | null;
  status?: string | null;
  source?: unknown;
  amount?: number | string | null;
  amount_paid?: number | string | null;
  amount_remaining?: number | string | null;
}

const refId = (r: string | { id: string } | null | undefined) =>
  typeof r === "string" ? r : (r?.id ?? null);

export type TileStatus = "ok" | "warn" | "bad" | "neutral";

export interface UnitTile {
  id: string;
  number: string;
  /** Primary occupant's name ("Maya Chen", "Maya Chen +1"), or null when vacant. */
  occupant: string | null;
  role: "Owner" | "Tenant" | "Representative" | null;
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

/**
 * Dollars owed per unit. A charge billed to a unit counts on that unit; one billed
 * to a member alone counts on the member's primary unit (once, however many units
 * they hold), and one whose member has no current unit counts on no tile: its
 * dollars come back as `noHome`, so the page's total is still the hub's
 * outstanding. The rows are the hub's open charges (`openCharges`), with the
 * hub's QuickBooks rule: while QuickBooks leads (`leads`), the app's own charges
 * stay out.
 */
function owedByUnit(units: TileUnit[], links: TileLink[], charges: TileCharge[], today: string, leads = false) {
  const unitIds = new Set(units.map((u) => u.id));
  const home = new Map<string, string>();
  for (const [memberId, l] of balanceOwner(links, today)) {
    const uid = linkUnitId(l);
    if (uid) home.set(memberId, uid);
  }
  const owed = new Map<string, number>();
  let noHome = 0;
  for (const c of openCharges(charges, { leads })) {
    const amount = owedCents(c) / 100;
    const billed = refId(c.unit);
    const memberId = refId(c.member);
    const uid = billed && unitIds.has(billed) ? billed : memberId ? home.get(memberId) : undefined;
    if (uid) owed.set(uid, (owed.get(uid) ?? 0) + amount);
    else noHome += amount;
  }
  return { owed, noHome: Math.round(noHome * 100) / 100 };
}

/** What is owed on charges no tile carries (an owner with no current home): Aging's "No home". */
export function noHomeOwed(units: TileUnit[], links: TileLink[], today: string, charges: TileCharge[] = [], opts: { leads?: boolean } = {}): number {
  return owedByUnit(units, links, charges, today, opts.leads === true).noHome;
}

export function unitTiles(units: TileUnit[], links: TileLink[], today: string, charges: TileCharge[] = [], opts: { leads?: boolean } = {}): UnitTile[] {
  const { owed } = owedByUnit(units, links, charges, today, opts.leads === true);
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
    const role = type === "owner" ? "Owner" : type === "tenant" ? "Tenant" : type === "representative" ? "Representative" : null;
    const balance = Math.round((owed.get(u.id) ?? 0) * 100) / 100;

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

export function unitsSummary(tiles: UnitTile[], noHome = 0): UnitsSummary {
  const active = tiles.filter((t) => t.status !== "neutral");
  return {
    units: tiles.length,
    occupied: active.filter((t) => t.occupant).length,
    vacant: active.filter((t) => !t.occupant).length,
    owing: tiles.filter((t) => t.balance > 0).length,
    owed: Math.round((tiles.reduce((s, t) => s + t.balance, 0) + noHome) * 100) / 100,
  };
}

export const formatBalance = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
