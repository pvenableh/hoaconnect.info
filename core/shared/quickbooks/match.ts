/**
 * Suggest which unit (and billed member) a QuickBooks customer belongs to
 * (docs/spec-quickbooks.md §5). Pure; never confirms anything.
 *
 * Stages, first with any candidate wins: unit number in the customer name,
 * then address (the unit's address, or a unit marker in the customer address),
 * then an owner's name. A stage with more than one candidate unit is a tie and
 * stays unmatched.
 */

export interface QboCustomer {
  id: string;
  displayName: string;
  /** One-line billing address snapshot. */
  address?: string | null;
}

export interface MatchUnit {
  id: string;
  /** The unit's number or label as the community writes it ("12B", "Unit 4"). */
  unitNumber: string;
  address?: string | null;
  /** Current owners; the member is the one billed. */
  owners?: Array<{ memberId: string; name: string }>;
}

export type MatchReason = "unit_number" | "address" | "name" | "none";

export interface MatchSuggestion {
  customerId: string;
  unitId: string | null;
  memberId: string | null;
  score: number;
  reason: MatchReason;
}

export const SCORE = { unit_number: 90, address: 80, name: 60 } as const;

const FILLER = new Set(["unit", "apt", "apartment", "suite", "ste", "no", "number", "lot", "bldg"]);

function tokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .replace(/#/g, " # ")
    .split(/[^a-z0-9#]+/)
    .filter(Boolean);
}

/** Every token and every run of two or three adjacent tokens, squashed ("12","b" -> "12b"). */
function squashedRuns(toks: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < toks.length; i++) {
    let run = "";
    for (let n = 0; n < 3 && i + n < toks.length; n++) {
      run += toks[i + n];
      out.add(run);
    }
  }
  return out;
}

function unitKey(unitNumber: string): string {
  return tokens(unitNumber)
    .filter((t) => t !== "#" && !FILLER.has(t))
    .join("");
}

function inName(unit: MatchUnit, nameToks: string[]): boolean {
  const key = unitKey(unit.unitNumber);
  if (!key) return false;
  return squashedRuns(nameToks.filter((t) => t !== "#" && !FILLER.has(t))).has(key);
}

function inAddress(unit: MatchUnit, addrToks: string[], unitAddr: string[]): boolean {
  if (unitAddr.length && unitAddr.join(" ") === addrToks.join(" ")) return true;
  const key = unitKey(unit.unitNumber);
  if (!key) return false;
  // A bare number in an address is a street number; require a unit marker before it.
  for (let i = 0; i < addrToks.length - 1; i++) {
    const t = addrToks[i]!;
    if (t === "#" || (FILLER.has(t) && t !== "no" && t !== "number")) {
      const rest = addrToks.slice(i + 1, i + 3);
      if (rest[0] === key || rest.join("") === key) return true;
    }
  }
  return false;
}

function ownerOf(unit: MatchUnit, nameToks: string[]): { memberId: string; name: string } | null {
  const hit = (unit.owners ?? []).filter((o) => {
    const ot = tokens(o.name);
    return ot.length > 0 && ot.every((t) => nameToks.includes(t));
  });
  return hit.length === 1 ? hit[0]! : null;
}

export function suggestMatches(customers: QboCustomer[], units: MatchUnit[]): MatchSuggestion[] {
  return customers.map((c) => {
    const none: MatchSuggestion = { customerId: c.id, unitId: null, memberId: null, score: 0, reason: "none" };
    const nameToks = tokens(c.displayName);
    const addrToks = tokens(c.address);

    const found = (reason: Exclude<MatchReason, "none">, hits: MatchUnit[], memberId?: string): MatchSuggestion | null => {
      if (hits.length === 0) return null;
      if (hits.length > 1) return none; // tie: leave it to a person
      const u = hits[0]!;
      const owners = u.owners ?? [];
      return {
        customerId: c.id,
        unitId: u.id,
        memberId: memberId ?? (owners.length === 1 ? owners[0]!.memberId : null),
        score: SCORE[reason],
        reason,
      };
    };

    return (
      found("unit_number", units.filter((u) => inName(u, nameToks))) ??
      found(
        "address",
        addrToks.length ? units.filter((u) => inAddress(u, addrToks, tokens(u.address))) : [],
      ) ??
      (() => {
        const hits = units.map((u) => ({ u, o: ownerOf(u, nameToks) })).filter((h) => h.o);
        return found("name", hits.map((h) => h.u), hits.length === 1 ? hits[0]!.o!.memberId : undefined);
      })() ??
      none
    );
  });
}
