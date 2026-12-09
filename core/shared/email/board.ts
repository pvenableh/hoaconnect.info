/**
 * The board of directors an email signs with: the people in office on the
 * email's date. A port of the legacy site's `boardAsOf`; pure, so the rule is
 * unit-tested without Directus. The server loader is
 * `core/server/utils/email-board.ts`.
 */

export interface BoardTerm {
  id: string;
  status?: string | null;
  sort?: number | null;
  title?: string | null;
  icon?: string | null;
  term_start?: string | null;
  term_end?: string | null;
  /** The person (hoa_members id), for one row per person. */
  personId?: string | null;
  name: string;
}

export interface EmailBoardMember {
  name: string;
  /** Display title ("Vice President"). */
  title: string;
  icon: string;
}

const TITLE_MAP: Record<string, string> = {
  president: "President",
  "vice president": "Vice President",
  secretary: "Secretary",
  treasurer: "Treasurer",
  director: "Director",
  "board member": "Board Member",
  "borad member": "Board Member",
};

/** `vice_president` -> "Vice President"; unknown titles pass through. */
export function formatBoardTitle(title: string | null | undefined): string {
  const raw = (title || "").trim();
  if (!raw) return "Board Member";
  const key = raw.replace(/_/g, " ").toLowerCase();
  return TITLE_MAP[key] || raw;
}

const OFFICER_RANK: Record<string, number> = {
  President: 0,
  "Vice President": 1,
  Secretary: 2,
  Treasurer: 3,
};

const dayOf = (d: string | Date): string => (d instanceof Date ? d.toISOString() : d).slice(0, 10);

/**
 * - terms covering `asOf` (a missing start/end is open); draft terms ignored;
 * - overlapping boards: the newest cohort (the year its terms end) wins;
 * - one row per person, their newest term;
 * - officers first (president, VP, secretary, treasurer), then by `sort`;
 * - no term covers the date: the currently published board.
 */
export function selectBoardAsOf(
  terms: BoardTerm[] | null | undefined,
  asOfDate: string | Date = new Date()
): EmailBoardMember[] {
  const asOf = dayOf(asOfDate);
  const usable = (terms || []).filter((t) => t.name && (t.status === "published" || t.status === "archived"));
  const inOffice = (t: BoardTerm) =>
    (!t.term_start || dayOf(t.term_start) <= asOf) && (!t.term_end || dayOf(t.term_end) >= asOf);
  // A board is the set of terms ending together. Start year can't tell boards apart:
  // a board seated in December starts in the same year the outgoing one ends, and the
  // outgoing terms often still run to Dec 31. Open-ended terms belong to every board.
  const cohort = (t: BoardTerm) => (t.term_end ? dayOf(t.term_end).slice(0, 4) : "");

  let picked = usable.filter(inOffice);
  if (!picked.length) picked = usable.filter((t) => t.status === "published");
  const newest = picked.reduce((max, t) => (cohort(t) > max ? cohort(t) : max), "");
  if (newest) picked = picked.filter((t) => !t.term_end || cohort(t) === newest);

  // One row per person, newest term (latest start) kept.
  const byPerson = new Map<string, BoardTerm>();
  for (const t of picked) {
    const key = t.personId || `name:${t.name.toLowerCase()}`;
    const prev = byPerson.get(key);
    if (!prev || (t.term_start || "") > (prev.term_start || "")) byPerson.set(key, t);
  }

  return [...byPerson.values()]
    .map((t) => {
      const title = formatBoardTitle(t.title);
      return { t, title, rank: OFFICER_RANK[title] ?? 99 };
    })
    .sort((a, b) => a.rank - b.rank || (a.t.sort ?? 0) - (b.t.sort ?? 0))
    .map(({ t, title }) => ({ name: t.name, title, icon: t.icon?.trim() || "" }));
}

/**
 * The icon to draw next to a person: an emoji/glyph only. A stored icon name
 * (letters, digits, `:` `-` `_`) is not drawable in email, so it is skipped.
 */
export function boardIconGlyph(icon: string | null | undefined): string {
  const v = (icon || "").trim();
  if (!v || v.length > 8 || /^[\w:.\- ]+$/.test(v)) return "";
  return v;
}

/** People in rows of `per` (2 at desktop width). */
export function boardRows<T>(members: T[], per = 2): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < members.length; i += per) rows.push(members.slice(i, i + per));
  return rows;
}
