/**
 * Signing approved minutes (docs/spec-meeting-papers.md, "Signing the minutes"): the pure parts.
 *
 * A signature is for one exact version, and the version is what the minutes PDF prints from this
 * meeting: the blocks, the meeting's title, time and place, the attendance, the quorum and the
 * approval. `signedRecord` builds that from the same layout the PDF is drawn from, so the record and
 * the page cannot drift apart. It leaves out the community's logo and colours, and the signature
 * itself. The server hashes the record in one place (`core/server/utils/minutes-signature.ts`).
 *
 * The role printed beside a name is chosen here (`signerRole`), and the line shown on the member's
 * page, the minutes page and the PDF is `signatureLine`. Nothing here says a signature meets a
 * community's bylaws or the law, and nothing here knows an IP address or a browser.
 * Pure: no Nuxt, no Directus.
 */
import { formatBoardTitle } from "../../email/board";
import { meetingPaperLayout, type PaperLayoutInput } from "./layout";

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

/** What was signed. Bump `v` if the shape ever changes, so an old signature reads as a different version. */
export interface SignedRecord {
  v: 1;
  layout: Record<string, unknown>;
}

/**
 * Everything the PDF prints for these minutes from this meeting, as plain data. The names in the
 * attendance lists are put in a fixed order, so the order Directus happens to return rows in never
 * decides whether a signature stands (who was there is what is signed; the PDF keeps the order it was given).
 */
export function signedRecord(input: PaperLayoutInput): SignedRecord {
  const { signatures: _lines, signedLine: _signed, ...printed } = meetingPaperLayout({ ...input, signature: null, signatures: true, preview: false });
  const groups = printed.groups.map((g) => ({
    ...g,
    rows: g.rows.map((r) => (r.kind === "attendance" ? { ...r, present: [...r.present].sort(), absent: [...r.absent].sort() } : r)),
  }));
  return { v: 1, layout: { ...printed, groups } as unknown as Record<string, unknown> };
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
 * covered is exactly what the minutes print now. Everything that shows or draws a signature asks this,
 * so a stale one is never shown whatever failed to withdraw it.
 */
export function signatureStands(row: { content_hash?: string | null; withdrawn_at?: string | null; active_key?: string | null } | null | undefined, currentHash: string): boolean {
  return !!row && !row.withdrawn_at && !!row.active_key && row.content_hash === currentHash;
}
