/**
 * A meeting's decks (docs/spec-meeting-presentations.md, "Routes"): what a
 * valid list of decks for one meeting is, what a save writes to the
 * `hoa_meetings_presentations` junction, and which of a meeting's decks a
 * member reading their meetings gets.
 *
 * Pure: no Directus, no H3, no clock. `now` is an argument.
 */
import { isDeckOpenToMembers, type DeckMeetingState } from "./access";
import { MAX_DECKS_PER_MEETING } from "./slides";

export type MeetingDeckListProblem = "not_a_list" | "bad_id" | "repeated" | "too_many";

/**
 * A meeting's decks, in order: a list of ids, each once, at most
 * MAX_DECKS_PER_MEETING. Empty detaches every deck. Null when sound; whether
 * each id is a deck of the meeting's community is the route's to check.
 */
export function meetingDeckListProblem(ids: unknown): MeetingDeckListProblem | null {
  if (!Array.isArray(ids)) return "not_a_list";
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !id.trim()) return "bad_id";
    if (seen.has(id)) return "repeated";
    seen.add(id);
  }
  if (seen.size > MAX_DECKS_PER_MEETING) return "too_many";
  return null;
}

export const MEETING_DECK_LIST_MESSAGES: Record<MeetingDeckListProblem, string> = {
  not_a_list: "Send the meeting's presentations as a list.",
  bad_id: "Each presentation has to be named by its id.",
  repeated: "A presentation can be on a meeting once.",
  too_many: `A meeting holds at most ${MAX_DECKS_PER_MEETING} presentations.`,
};

/** One row of the junction as the route reads it. */
export interface MeetingDeckLink {
  readonly id: string;
  readonly deck: string;
  readonly sort: number | null;
}

export interface MeetingDeckPlan {
  /** New rows: the deck and its place (1-based). */
  readonly create: ReadonlyArray<{ deck: string; sort: number }>;
  /** Rows that stay, with a place that changed. */
  readonly update: ReadonlyArray<{ id: string; sort: number }>;
  /** Rows whose deck is no longer on the meeting, and any second row of one deck. */
  readonly remove: readonly string[];
}

/** What saving `ids` as the meeting's decks writes, given its rows now. Nothing that is already right is written. */
export function planMeetingDecks(current: readonly MeetingDeckLink[], ids: readonly string[]): MeetingDeckPlan {
  const kept = new Map<string, MeetingDeckLink>();
  const remove: string[] = [];
  const wanted = new Set(ids);
  for (const link of current) {
    if (!wanted.has(link.deck) || kept.has(link.deck)) remove.push(link.id);
    else kept.set(link.deck, link);
  }
  const create: Array<{ deck: string; sort: number }> = [];
  const update: Array<{ id: string; sort: number }> = [];
  ids.forEach((deck, i) => {
    const sort = i + 1;
    const link = kept.get(deck);
    if (!link) create.push({ deck, sort });
    else if (link.sort !== sort) update.push({ id: link.id, sort });
  });
  return { create, update, remove };
}

/** A deck on a meeting, as the member read sees the junction row. */
export interface MeetingDeckRow {
  readonly meetingId: string;
  readonly sort: number | null;
  readonly deck: {
    readonly id: string;
    readonly title: string;
    readonly status: string | null | undefined;
    readonly show_before_meeting?: boolean | null;
  };
  /** The meeting as the access rule reads it, `reaches` decided by the server. */
  readonly meeting: DeckMeetingState;
}

export interface MeetingDeckOut {
  id: string;
  title: string;
  status: "draft" | "published";
  slideCount: number;
}

/**
 * The decks to list under each meeting, in the meeting's order. Whoever works
 * meetings gets every deck on it. A member gets a deck under a meeting only
 * when THAT meeting opens it to them: published deck, published meeting that
 * reaches them, started or `show_before_meeting` on. A deck opened by another
 * meeting is not listed under one that would not open it, so a deck never
 * shows on a meeting before that meeting allows it. Anyone else gets nothing.
 */
export function meetingDecksFor(
  rows: readonly MeetingDeckRow[],
  caller: { works: boolean; isMember: boolean },
  slideCounts: ReadonlyMap<string, number>,
  now: Date | string | number
): Record<string, MeetingDeckOut[]> {
  const out: Record<string, Array<MeetingDeckOut & { sort: number }>> = {};
  if (!caller.works && !caller.isMember) return {};
  for (const row of rows) {
    const { deck } = row;
    const open =
      caller.works ||
      isDeckOpenToMembers({ status: deck.status, show_before_meeting: deck.show_before_meeting, meetings: [row.meeting] }, now);
    if (!open) continue;
    const list = (out[row.meetingId] ??= []);
    if (list.some((d) => d.id === deck.id)) continue;
    list.push({
      id: deck.id,
      title: deck.title,
      status: deck.status === "published" ? "published" : "draft",
      slideCount: slideCounts.get(deck.id) ?? 0,
      sort: Number(row.sort) || 0,
    });
  }
  return Object.fromEntries(
    Object.entries(out).map(([meetingId, list]) => [meetingId, list.sort((a, b) => a.sort - b.sort).map(({ sort: _s, ...d }) => d)])
  );
}

/** A meeting's decks from the work page's read (`presentations` on MEETING_FIELDS), in order. */
export function meetingDecksOf(meeting: { presentations?: unknown } | null | undefined): Array<{ id: string; title: string; status: "draft" | "published" }> {
  const links = Array.isArray(meeting?.presentations) ? (meeting!.presentations as any[]) : [];
  return links
    .filter((l) => l && typeof l === "object" && l.hoa_presentations_id && typeof l.hoa_presentations_id === "object")
    .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0))
    .map((l) => ({
      id: String(l.hoa_presentations_id.id),
      title: String(l.hoa_presentations_id.title ?? "Untitled"),
      status: l.hoa_presentations_id.status === "published" ? ("published" as const) : ("draft" as const),
    }));
}
