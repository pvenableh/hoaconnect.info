/**
 * The menu and who a choice rings (docs/spec-phone-line.md §6.10, §9.1).
 * Pure: the caller reads the rows and passes them in.
 */
import { isDialableNumber, toE164 } from "./numbers";
import type { BoardSeat, BoardTermRow, MemberRow, PhoneEntryRow, Reach, VoicemailFor } from "./types";

export const MENU_KEYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Keys 1 to 9 only. */
export function isMenuKey(key: unknown): key is number {
  return typeof key === "number" && Number.isInteger(key) && key >= 1 && key <= 9;
}

function createdAt(entry: PhoneEntryRow): number {
  const t = entry.date_created ? Date.parse(entry.date_created) : NaN;
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

/**
 * The spoken menu: active entries with a key from 1 to 9, one per key, lowest
 * key first. If two share a key, the older `date_created` wins (ties: lower id).
 */
export function resolveMenu(entries: readonly PhoneEntryRow[]): PhoneEntryRow[] {
  const byKey = new Map<number, PhoneEntryRow>();
  for (const entry of entries) {
    if (entry.active === false || !isMenuKey(entry.menu_key)) continue;
    const held = byKey.get(entry.menu_key);
    if (!held) {
      byKey.set(entry.menu_key, entry);
      continue;
    }
    const a = createdAt(entry);
    const b = createdAt(held);
    if (a < b || (a === b && entry.id < held.id)) byKey.set(entry.menu_key, entry);
  }
  return [...byKey.values()].sort((x, y) => x.menu_key - y.menu_key);
}

/** The entry a pressed digit chooses, or null (not a single digit 1 to 9, or no such active choice). */
export function entryForDigits(menu: readonly PhoneEntryRow[], digits: string | null | undefined): PhoneEntryRow | null {
  if (typeof digits !== "string" || !/^[1-9]$/.test(digits)) return null;
  return menu.find((e) => e.menu_key === Number(digits)) ?? null;
}

/** The lowest unused key among `used`, or null when all nine are taken. */
export function lowestFreeKey(used: Iterable<number>): number | null {
  const taken = new Set(used);
  return MENU_KEYS.find((k) => !taken.has(k)) ?? null;
}

// ---- Who is rung -----------------------------------------------------------

export interface TargetContext {
  /** The community's published and draft board rows. */
  board: readonly BoardTermRow[];
  /** Member rows by id, for whoever the entry may name (a seat's holder or a chosen member). */
  member: (id: string) => MemberRow | null | undefined;
  /** The line's own number (E.164); ringing it would call itself. */
  lineNumber: string | null;
  /** The community's date, `YYYY-MM-DD`. */
  today: string;
}

export interface ResolvedTarget {
  reach: Reach;
  /** E.164 to dial, set only when `reach` rings (`ok` or `no_account`). */
  number: string | null;
  memberId: string | null;
  boardTitle: BoardSeat | null;
  /** Person and seat choices are screened; offices are not. */
  screened: boolean;
  /** The person has a sign-in, so a voicemail can be theirs alone (§9.1). */
  hasAccount: boolean;
}

/** The current holder of a seat: published, within its term today, latest `term_start` first. */
export function seatHolder(board: readonly BoardTermRow[], title: string, today: string): BoardTermRow | null {
  const holders = board.filter(
    (b) =>
      b.title === title &&
      b.status === "published" &&
      (!b.term_start || b.term_start.slice(0, 10) <= today) &&
      (!b.term_end || b.term_end.slice(0, 10) >= today),
  );
  if (holders.length === 0) return null;
  return holders.reduce((best, b) => ((b.term_start ?? "") > (best.term_start ?? "") ? b : best));
}

function personReach(
  member: MemberRow | null | undefined,
  lineNumber: string | null,
): { reach: Reach; number: string | null; hasAccount: boolean } {
  if (!member || member.status !== "active") return { reach: "inactive", number: null, hasAccount: false };
  const hasAccount = Boolean(member.user);
  if (!member.phone || !member.phone.trim()) return { reach: "no_phone", number: null, hasAccount };
  const number = toE164(member.phone);
  if (!number || !isDialableNumber(number) || number === lineNumber) return { reach: "bad_number", number: null, hasAccount };
  return { reach: hasAccount ? "ok" : "no_account", number, hasAccount };
}

export function resolveTarget(entry: PhoneEntryRow, ctx: TargetContext): ResolvedTarget {
  const none = { number: null, memberId: null, boardTitle: null, screened: false, hasAccount: false };
  switch (entry.target_kind) {
    case "voicemail":
      return { ...none, reach: "voicemail" };
    case "number": {
      const number = toE164(entry.number ?? null);
      if (!number || !isDialableNumber(number) || number === ctx.lineNumber) return { ...none, reach: "bad_number" };
      return { ...none, reach: "ok", number };
    }
    case "board_seat": {
      const boardTitle = (entry.board_title ?? null) as BoardSeat | null;
      const term = boardTitle ? seatHolder(ctx.board, boardTitle, ctx.today) : null;
      if (!term || !term.member) return { ...none, boardTitle, screened: true, reach: "vacant" };
      const r = personReach(ctx.member(term.member), ctx.lineNumber);
      return { reach: r.reach, number: r.number, memberId: term.member, boardTitle, screened: true, hasAccount: r.hasAccount };
    }
    case "member": {
      const id = entry.member ?? null;
      if (!id) return { ...none, screened: true, reach: "inactive" };
      const r = personReach(ctx.member(id), ctx.lineNumber);
      return { reach: r.reach, number: r.number, memberId: id, boardTitle: null, screened: true, hasAccount: r.hasAccount };
    }
    default:
      return { ...none, reach: "bad_number" };
  }
}

/** Does a choice with this reach ring a phone? */
export function rings(reach: Reach): boolean {
  return reach === "ok" || reach === "no_account";
}

/**
 * Who may hear a voicemail left on this choice (§9.1): `person` for a seat or
 * member choice unless the seat is vacant or the member is inactive or has no
 * sign-in; everything else is `admins`.
 */
export function voicemailFor(target: ResolvedTarget): VoicemailFor {
  if (!target.screened) return "admins";
  if (target.reach === "vacant" || target.reach === "inactive") return "admins";
  return target.hasAccount ? "person" : "admins";
}
