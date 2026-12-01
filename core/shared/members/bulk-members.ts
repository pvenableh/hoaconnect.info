/**
 * Many members at once (docs/plan-operate-first-ux.md §2 S4, Session 4).
 *
 * Pasted rows or a CSV: name, email, unit, owner or tenant. A header row is
 * read when there is one ("First name", "Last name", "Email", "Unit", "Type"
 * in any order); without one the columns are taken in that order. A tab in a
 * line makes it tab-separated (pasted from a spreadsheet), otherwise commas,
 * with quoted cells allowed.
 *
 * Each row comes back valid or with a plain-words error. Duplicates are
 * flagged within the input and against the community: an email already on the
 * portal, archived or inactive here (the single invite's gate, inviteGateFor)
 * or already holding a pending invitation.
 *
 * The same functions run in the sheet (the preview) and on the server (the
 * invitations), so the admin sees the server's answer before sending.
 */
import { inviteGateFor, type InvitableMember } from "./invitability";
import type { Residency } from "./residency";

export interface BulkMemberRow {
  /** 1-based line of the input the row came from. */
  line: number;
  firstName: string;
  lastName: string;
  email: string;
  /** As typed; empty when no unit was given. */
  unit: string;
  /** The unit's id when `unit` names one of the community's units. */
  unitId: string | null;
  memberType: Residency;
  error: string | null;
}

export interface BulkMemberContext {
  /** The community's units, to resolve "Unit" to an id. */
  units?: readonly { id: string; unit_number: string | null }[];
  /** Lower-cased email → why it cannot be invited (see `blockedEmails`). */
  blocked?: ReadonlyMap<string, string>;
}

export const MAX_BULK_MEMBERS = 500;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Col = "name" | "first" | "last" | "email" | "unit" | "type";

const HEADER_ALIASES: Record<string, Col> = {
  name: "name",
  "full name": "name",
  "first name": "first",
  first: "first",
  firstname: "first",
  first_name: "first",
  "last name": "last",
  last: "last",
  lastname: "last",
  last_name: "last",
  surname: "last",
  email: "email",
  "email address": "email",
  "e-mail": "email",
  unit: "unit",
  "unit number": "unit",
  unit_number: "unit",
  type: "type",
  "owner or tenant": "type",
  "owner/tenant": "type",
  residency: "type",
  member_type: "type",
  "member type": "type",
};

const POSITIONAL: Col[] = ["name", "email", "unit", "type"];

/** One CSV or TSV line into cells. Quotes ("a, b" and "" for a quote) are honoured. */
export function splitCells(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** "Jane Q. Doe" → Jane Q. / Doe. One word gives no last name. */
export function splitName(full: string): { firstName: string; lastName: string } {
  const parts = String(full ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] ?? "", lastName: "" };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1]! };
}

function headerMap(cells: string[]): Col[] | null {
  const cols = cells.map((c) => HEADER_ALIASES[c.trim().toLowerCase()]);
  return cols.includes("email") ? (cols as Col[]) : null;
}

function parseType(raw: string): Residency | null {
  const s = raw.trim().toLowerCase();
  if (s === "" || s === "owner" || s === "o") return "owner";
  if (s === "tenant" || s === "renter" || s === "t") return "tenant";
  return null;
}

/**
 * Why each email cannot be invited here, from the community's members and
 * outstanding invitations. Members are grouped by email and put through the
 * single invite's gate, so bulk refuses exactly what one-at-a-time refuses.
 */
export function blockedEmails(
  members: readonly (InvitableMember & { email?: string | null })[],
  pendingInvitationEmails: readonly (string | null | undefined)[]
): Map<string, string> {
  const out = new Map<string, string>();
  const byEmail = new Map<string, InvitableMember[]>();
  for (const m of members) {
    const e = String(m.email ?? "").trim().toLowerCase();
    if (!e) continue;
    byEmail.set(e, [...(byEmail.get(e) ?? []), m]);
  }
  for (const [email, rows] of byEmail) {
    const gate = inviteGateFor(rows);
    if (gate.allowed) continue;
    out.set(
      email,
      gate.code === "member_already_onboarded"
        ? "Already a member with a portal account."
        : gate.code === "member_archived"
          ? "A former resident (archived); restore them instead."
          : "A member here who is not active."
    );
  }
  for (const raw of pendingInvitationEmails) {
    const e = String(raw ?? "").trim().toLowerCase();
    if (e && !out.has(e)) out.set(e, "Already has a pending invitation.");
  }
  return out;
}

/** A row as typed, before it is checked. `type` is the raw owner/tenant cell. */
export interface RawMemberRow {
  line: number;
  firstName: string;
  lastName: string;
  email: string;
  unit: string;
  type: string;
}

/** Pasted text or a CSV into raw rows (no checking). Blank lines are skipped. */
export function parseMemberRows(text: string): RawMemberRow[] {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  let cols: Col[] | null = null;
  let seenData = false;
  const rows: RawMemberRow[] = [];

  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = splitCells(raw);
    if (!seenData && !cols) {
      const header = headerMap(cells);
      if (header) {
        cols = header;
        return;
      }
    }
    seenData = true;
    const use: Col[] = cols ?? POSITIONAL;
    const get = (c: Col) => {
      const at = use.indexOf(c);
      return at >= 0 ? (cells[at] ?? "").trim() : "";
    };
    let { firstName, lastName } =
      use.includes("first") || use.includes("last")
        ? { firstName: get("first"), lastName: get("last") }
        : splitName(get("name"));
    if (!firstName && !lastName && use.includes("name")) ({ firstName, lastName } = splitName(get("name")));
    rows.push({ line: i + 1, firstName, lastName, email: get("email"), unit: get("unit"), type: get("type") });
  });
  return rows;
}

/**
 * Check raw rows: name, email, type, unit, repeats in the list, and what the
 * community already blocks. The server runs this on what the sheet sends.
 */
export function checkMemberRows(raw: readonly RawMemberRow[], ctx: BulkMemberContext = {}): BulkMemberRow[] {
  const unitIds = new Map<string, string>();
  for (const u of ctx.units ?? []) {
    const k = String(u.unit_number ?? "").trim().toLowerCase();
    if (k && !unitIds.has(k)) unitIds.set(k, String(u.id));
  }
  const blocked = ctx.blocked ?? new Map<string, string>();
  const firstLine = new Map<string, number>();

  return raw.map((r) => {
    const firstName = String(r.firstName ?? "").trim();
    const lastName = String(r.lastName ?? "").trim();
    const email = String(r.email ?? "").trim().toLowerCase();
    const unit = String(r.unit ?? "").trim();
    const type = parseType(String(r.type ?? ""));
    const unitId = unit ? unitIds.get(unit.toLowerCase()) ?? null : null;

    let error: string | null = null;
    if (!firstName || !lastName) error = "Needs a first and last name.";
    else if (!email) error = "Email is missing.";
    else if (!EMAIL_RE.test(email)) error = `"${email}" is not an email address.`;
    else if (type === null) error = "Type must be owner or tenant.";
    else if (unit && !unitId) error = `No unit ${unit} in this community.`;
    else if (firstLine.has(email)) error = `Listed twice (also line ${firstLine.get(email)}).`;
    else if (blocked.has(email)) error = blocked.get(email)!;
    if (EMAIL_RE.test(email) && !firstLine.has(email)) firstLine.set(email, r.line);

    return { line: r.line, firstName, lastName, email, unit, unitId, memberType: type ?? "owner", error };
  });
}

export function membersFromRows(text: string, ctx: BulkMemberContext = {}): BulkMemberRow[] {
  return checkMemberRows(parseMemberRows(text), ctx);
}
