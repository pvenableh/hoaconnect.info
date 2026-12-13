/**
 * The unit is the account (docs/spec-payments-desk.md §17). Pure: which home a
 * charge or a payment is for, who is linked to it, the held credit that sits on
 * each home, and what is owed on one home by who it is billed to.
 *
 * A sale ends the seller's link and keeps it (`end_date`, their last day as
 * owner); their rows are never rewritten, so what is unpaid stays on the home.
 */
import { responsibleLink } from "../billing/split";
import { cents } from "./charge-corrections";

type Ref = unknown;

export const refOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/** The one home these rows name; null when they name none or several. Rows with no home are ignored. */
export function oneUnit(units: ReadonlyArray<Ref>): string | null {
  const set = new Set(units.map(refOf).filter((u): u is string => !!u));
  return set.size === 1 ? [...set][0]! : null;
}

/** A `hoa_member_units` row, with ids or nested rows. */
export interface UnitLink {
  member_id?: Ref;
  unit_id?: Ref;
  start_date?: string | null;
  end_date?: string | null;
  is_primary_unit?: boolean | null;
  member_type?: string | null;
  status?: string | null;
}

/** A link that says nothing about residency is an owner's (as billing reads it). */
export const isOwnerLink = (l: UnitLink): boolean => (l.member_type ?? "owner") === "owner";

/** Whether the link holds on `day` (YYYY-MM-DD): `end_date` is the last day. */
export function linkedOn(l: UnitLink, day: string): boolean {
  if (l.status === "archived") return false;
  const start = l.start_date?.slice(0, 10);
  const end = l.end_date?.slice(0, 10);
  return !(start && start > day) && !(end && end < day);
}

const linksOf = (links: ReadonlyArray<UnitLink>, memberId: string) => links.filter((l) => refOf(l.member_id) === memberId);

/** Every home a member is or was linked to. */
export function memberUnitIds(links: ReadonlyArray<UnitLink>, memberId: string): string[] {
  return [...new Set(linksOf(links, memberId).map((l) => refOf(l.unit_id)).filter((u): u is string => !!u))];
}

/** Whether the member has ever been an owner of any home: their charges then need one. */
export const everOwned = (links: ReadonlyArray<UnitLink>, memberId: string): boolean => linksOf(links, memberId).some(isOwnerLink);

const currentOwned = (links: ReadonlyArray<UnitLink>, memberId: string, day: string) =>
  linksOf(links, memberId).filter((l) => isOwnerLink(l) && linkedOn(l, day) && refOf(l.unit_id));

/** The member's only home on `day`; null when they own none or several. */
export const soleHome = (links: ReadonlyArray<UnitLink>, memberId: string, day: string): string | null =>
  oneUnit(currentOwned(links, memberId, day).map((l) => l.unit_id));

/** The home the member answers for on `day` (billing's rule: the primary unit, else the earliest). */
export function responsibleUnit(links: ReadonlyArray<UnitLink>, memberId: string, day: string): string | null {
  const own = currentOwned(links, memberId, day).map((l) => ({
    member: memberId,
    unit: refOf(l.unit_id)!,
    start_date: l.start_date ?? null,
    is_primary_unit: l.is_primary_unit ?? null,
  }));
  return own.length ? responsibleLink(own).unit : null;
}

/** The key aging and held credit use for money that names no home. */
export const NO_HOME = "none";

export interface CreditRow {
  member?: Ref;
  payment_request?: Ref;
  transaction?: Ref;
  amount?: unknown;
}

/**
 * Held credit by home: each credit row sits on its payment's home, else the
 * household's responsible home, else `NO_HOME`. A household's parts add up to
 * what `unappliedCredit` says it holds; one with nothing left is absent.
 */
export function heldCreditByUnit(
  allocations: ReadonlyArray<CreditRow>,
  txUnits: ReadonlyMap<string, string | null>,
  links: ReadonlyArray<UnitLink>,
  day: string,
): Map<string, number> {
  const byMember = new Map<string, Map<string, number>>();
  for (const a of allocations) {
    if (refOf(a.payment_request)) continue;
    const member = refOf(a.member);
    if (!member) continue;
    const tx = refOf(a.transaction);
    const nested = a.transaction && typeof a.transaction === "object" ? refOf((a.transaction as { unit?: Ref }).unit) : null;
    const unit = (tx ? txUnits.get(tx) : null) ?? nested ?? responsibleUnit(links, member, day) ?? NO_HOME;
    const groups = byMember.get(member) ?? new Map<string, number>();
    groups.set(unit, (groups.get(unit) ?? 0) + cents(a.amount));
    byMember.set(member, groups);
  }
  const out = new Map<string, number>();
  for (const groups of byMember.values()) {
    // Credit used against another payment's home comes out of what the others hold.
    let owed = [...groups.values()].reduce((s, c) => s + Math.min(0, c), 0);
    for (const [unit, c] of [...groups].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1])) {
      const left = Math.max(0, c + owed);
      owed = Math.min(0, c + owed);
      if (left > 0) out.set(unit, (out.get(unit) ?? 0) + left);
    }
  }
  return out;
}

export interface UnitChargeRow {
  id: string;
  title?: string | null;
  status?: string | null;
  member?: Ref;
  unit?: Ref;
  amount?: unknown;
  amount_paid?: unknown;
  amount_remaining?: unknown;
  due_date?: string | null;
}

export interface UnitMoneyRow {
  memberId: string;
  name: string;
  /** Owns this home today. */
  current: boolean;
  /** Their last day as owner, when the link has one. */
  ownerUntil: string | null;
  owedCents: number;
  oldestDue: string | null;
  /** `movable`: nothing paid on it, so it may be asked to move. */
  charges: Array<{ id: string; title: string; due: string | null; remainingCents: number; movable: boolean }>;
}

export interface UnitMoney {
  unit: { id: string; label: string };
  open: UnitMoneyRow[];
  totalCents: number;
  heldCreditCents: number;
}

const OPEN = new Set(["active", "overdue", "partially_paid"]);

const remaining = (c: UnitChargeRow) =>
  Math.max(0, c.amount_remaining != null && c.amount_remaining !== "" ? cents(c.amount_remaining) : cents(c.amount) - cents(c.amount_paid));

/**
 * What is owed on one home, by who it is billed to. A current owner is listed
 * even when they owe nothing; a former owner only while something is unpaid.
 */
export function unitMoney(
  unit: { id: string; label: string },
  charges: ReadonlyArray<UnitChargeRow>,
  links: ReadonlyArray<UnitLink>,
  allocations: ReadonlyArray<CreditRow>,
  txs: ReadonlyArray<{ id: string; unit?: Ref }>,
  opts: { today: string; names: (memberId: string) => string },
): UnitMoney {
  const here = links.filter((l) => refOf(l.unit_id) === unit.id && refOf(l.member_id));
  const rows = new Map<string, UnitMoneyRow>();
  const row = (memberId: string): UnitMoneyRow => {
    let r = rows.get(memberId);
    if (!r) {
      const owned = here.filter((l) => refOf(l.member_id) === memberId && isOwnerLink(l));
      const current = owned.some((l) => linkedOn(l, opts.today));
      // An open-ended current link wins over an earlier ownership that ended.
      const ends = owned.filter((l) => (current ? linkedOn(l, opts.today) : true)).map((l) => l.end_date?.slice(0, 10) ?? null);
      const ownerUntil = !ends.length || ends.includes(null) ? null : ([...ends].sort().pop() as string);
      r = { memberId, name: opts.names(memberId), current, ownerUntil, owedCents: 0, oldestDue: null, charges: [] };
      rows.set(memberId, r);
    }
    return r;
  };

  for (const l of here) if (isOwnerLink(l) && linkedOn(l, opts.today)) row(refOf(l.member_id)!);
  for (const c of charges) {
    const member = refOf(c.member);
    const left = remaining(c);
    if (!member || refOf(c.unit) !== unit.id || !OPEN.has(String(c.status ?? "")) || left <= 0) continue;
    const r = row(member);
    const due = c.due_date?.slice(0, 10) ?? null;
    r.owedCents += left;
    if (due && (!r.oldestDue || due < r.oldestDue)) r.oldestDue = due;
    r.charges.push({ id: c.id, title: c.title || "Charge", due, remainingCents: left, movable: cents(c.amount_paid) === 0 });
  }

  const open = [...rows.values()]
    .map((r) => ({ ...r, charges: r.charges.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "")) }))
    // Former owners first: what a sale left behind is what the board came to see.
    .sort((a, b) => Number(a.current) - Number(b.current) || b.owedCents - a.owedCents || a.name.localeCompare(b.name));
  const txUnits = new Map(txs.map((t) => [String(t.id), refOf(t.unit)]));
  return {
    unit,
    open,
    totalCents: open.reduce((s, r) => s + r.owedCents, 0),
    heldCreditCents: heldCreditByUnit(allocations, txUnits, links, opts.today).get(unit.id) ?? 0,
  };
}
