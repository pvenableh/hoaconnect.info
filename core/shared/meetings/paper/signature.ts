/**
 * Signing approved minutes (docs/spec-meeting-papers.md, "Signing the minutes"): the pure parts.
 *
 * A signature is for one exact version of the facts the minutes PDF prints from this meeting: the blocks,
 * the meeting's title, time and place, the attendance, the quorum and the approval. `signedRecord` keeps the
 * facts themselves, never the wording or date formats the layout makes of them, so a change to the app's own
 * labels cannot withdraw a signature. The server hashes `facts` in one place
 * (`core/server/utils/minutes-signature.ts`). Add a fact here when the PDF starts printing a new one.
 *
 * The role printed beside a name is chosen here (`signerRole`), and the line shown on the member's
 * page, the minutes page and the PDF is `signatureLine`. Nothing here says a signature meets a
 * community's bylaws or the law, and nothing here knows an IP address or a browser.
 * Pure: no Nuxt, no Directus.
 */
import { formatBoardTitle } from "../../email/board";
import type { PaperLayoutInput } from "./layout";
import { quorumOf } from "./quorum";

/** The signature as a browser may see it: who, in what role, and when. Never an IP or a browser. */
export interface MinutesSignatureView {
  name: string;
  /** "Secretary", "Board member" or "Administrator". */
  title: string | null;
  /** When it was signed (ISO). */
  at: string;
  /** "Signed by Jane Smith, Secretary, January 14, 2027", in the community's time zone. */
  line: string;
}

/**
 * What was signed. Only `facts` is hashed. `context` is kept to read the record by: the community's name and
 * time zone are the community's, not the meeting's, and changing them does not touch what was signed.
 * Changing the shape of `facts` withdraws every standing signature, so add a field only when it has a value.
 */
export interface SignedRecord {
  facts: Record<string, unknown>;
  context: { community: string; timeZone: string };
}

/** One spelling for one instant, whichever API it was read through. A plain date stays a plain date. */
const instant = (v: string | null | undefined): string | null => {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(/(?:z|[+-]\d{2}:?\d{2})$/i.test(v) ? v : `${v}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : v;
};

/** A block without its editor id and its empty fields, so a field added to blocks later does not read as a change. */
function contentOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(contentOf);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "id" || v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    out[k] = contentOf(v);
  }
  return out;
}

/**
 * The facts these minutes print, as plain data. Attendees are put in a fixed order, so the order Directus
 * happens to return rows in never decides whether a signature stands.
 */
export function signedRecord(input: PaperLayoutInput): SignedRecord {
  const m = input.meeting;
  const attendees = input.attendees.map((a) => ({ name: a.name, attendance: a.attendance ?? "present", role: a.role ?? null }));
  const key = (a: (typeof attendees)[number]) => JSON.stringify([a.name, a.attendance, a.role]);
  return {
    facts: {
      kind: input.kind,
      status: input.status,
      title: m.title?.trim() || null,
      start: instant(m.meeting_date),
      end: instant(m.end_date),
      location: m.location?.trim() || null,
      link: m.virtual_url?.trim() || null,
      attendees: attendees.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)),
      quorum: quorumOf(input.quorum),
      blocks: contentOf(input.blocks),
      posted: instant(input.postedAt),
      revised: instant(input.revisedAt),
      approved: instant(input.approvedAt),
    },
    context: { community: input.community, timeZone: input.timeZone },
  };
}

/** JSON with object keys in a fixed order, so the same record always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export const ROLE_BOARD_MEMBER = "Board member";
export const ROLE_ADMIN = "Administrator";

/**
 * The role printed beside a signer's name, from what the app already stores: their current board
 * position (President, Secretary, …) as it is labelled elsewhere; "Board member" for a seat with no
 * position; "Administrator" for someone who holds no seat. Never taken from the request.
 */
export function signerRole(who: { position: string | null | undefined; board: boolean; admin: boolean }): string | null {
  if (who.position && who.position.trim()) return formatBoardTitle(who.position);
  if (who.board) return ROLE_BOARD_MEMBER;
  return who.admin ? ROLE_ADMIN : null;
}

/** "January 14, 2027" in the community's zone. */
export function signedDay(at: string, timeZone: string): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "";
  const fmt = (tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "long", day: "numeric" }).format(new Date(t));
  try {
    return fmt(timeZone);
  } catch {
    return fmt("America/New_York");
  }
}

/** "Signed by Jane Smith, Secretary, January 14, 2027". One helper for the page, the minutes page and the PDF. */
export function signatureLine(sig: { name: string; title?: string | null; at: string }, timeZone: string): string {
  return ["Signed by " + sig.name.trim(), sig.title?.trim(), signedDay(sig.at, timeZone)].filter(Boolean).join(", ");
}

/** A stored signature row as a browser may see it. */
export function signatureView(row: { signed_name: string; signed_title?: string | null; signed_at: string }, timeZone: string): MinutesSignatureView {
  const title = row.signed_title?.trim() || null;
  return { name: row.signed_name, title, at: row.signed_at, line: signatureLine({ name: row.signed_name, title, at: row.signed_at }, timeZone) };
}

/**
 * Does this signature still stand? Only when it has not been withdrawn, still holds its key, and what it
 * covered is exactly the facts the minutes print now. Everything that shows or draws a signature asks this,
 * so a stale one is never shown whatever failed to withdraw it.
 */
export function signatureStands(row: { content_hash?: string | null; withdrawn_at?: string | null; active_key?: string | null } | null | undefined, currentHash: string): boolean {
  return !!row && !row.withdrawn_at && !!row.active_key && row.content_hash === currentHash;
}
