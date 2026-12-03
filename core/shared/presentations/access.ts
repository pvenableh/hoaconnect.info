/**
 * Who may work on a community's presentations and who may open one, decided
 * once (docs/spec-meeting-presentations.md, "Who may do what").
 *
 *   work = whoever works the `meetings` area: admin, a manager with the
 *          `meetings` grant, or a helper or committee holding it
 *   view = an active member, when the deck is published AND attached to at
 *          least one published meeting that has started (`meeting_date <= now`;
 *          no date means not started). With the deck's `show_before_meeting`
 *          on, the meeting need not have started. The meeting must also reach
 *          the caller (its audience, docs/spec-meeting-audience.md).
 *
 * Work is not membership and membership is not work. A board seat on its own
 * is a member here, exactly as it is for the meetings routes. A manager with
 * no grant and no seat has nothing: the role is the same in every community
 * they work for, the grant is this community's switch.
 *
 * Whether a meeting reaches the caller is decided by whoever assembles the
 * deck state (`reaches`); this file only requires it. Absent counts as true:
 * until the audience spec is built, every published meeting reaches every
 * member. Work is never limited by it.
 *
 * The hats are the caller's in the deck's own community. A deck of another
 * community is a 404 before this is asked; the server half does that.
 *
 * Pure: no Directus, no H3, no clock. `now` is an argument.
 */

/** The hats a caller wears in ONE organization. Assembled by the server util. */
export interface PresentationViewerHats {
  readonly isAdmin: boolean;
  /** Has an active seat in this community. */
  readonly isMember: boolean;
  /** An active property manager holding THIS community's `meetings` grant. */
  readonly hasMeetingsGrant: boolean;
  /** A helper, or a member of a committee, holding the `meetings` area. */
  readonly helpsMeetings: boolean;
}

/** What the decision needs to know about a deck. */
export interface PresentationDeckState {
  readonly status: string | null | undefined;
  /** "Let members see this before the meeting". Off unless it is `true`. */
  readonly show_before_meeting?: boolean | null;
  /** One entry per meeting the deck is attached to. */
  readonly meetings: readonly DeckMeetingState[];
}

export interface DeckMeetingState {
  readonly is_published?: boolean | null;
  readonly meeting_date?: string | null;
  /**
   * Whether the meeting's audience includes the caller (`meetingReaches`,
   * docs/spec-meeting-audience.md). Only `false` keeps a member out.
   */
  readonly reaches?: boolean | null;
}

type Instant = Date | string | number;

const ms = (at: Instant): number => (at instanceof Date ? at.getTime() : new Date(at).getTime());

/** Started: its date is at or before `now`. No date, or one that does not parse, has not started. */
export function hasMeetingStarted(meeting: DeckMeetingState, now: Instant): boolean {
  if (!meeting.meeting_date) return false;
  const at = ms(meeting.meeting_date);
  const nowMs = ms(now);
  return Number.isFinite(at) && Number.isFinite(nowMs) && at <= nowMs;
}

export interface PresentationAccess {
  /** Create, edit, import, attach, delete; read drafts and unattached decks. */
  readonly canWork: boolean;
  /** May open this deck, by work or as a member. */
  readonly canView: boolean;
  /** How `canWork` was reached, in the gate's own order. Null without it. */
  readonly via: "admin" | "manager" | "helper" | null;
}

export const NO_PRESENTATION_ACCESS: PresentationAccess = { canWork: false, canView: false, via: null };

/** Whoever works the `meetings` area. The same answer as `requireAreaWork`. */
export function presentationWorkVia(hats: PresentationViewerHats): PresentationAccess["via"] {
  if (hats.isAdmin) return "admin";
  if (hats.hasMeetingsGrant) return "manager";
  if (hats.helpsMeetings) return "helper";
  return null;
}

export function canWorkPresentations(hats: PresentationViewerHats): boolean {
  return presentationWorkVia(hats) !== null;
}

/**
 * What a member may open: a published deck on at least one published meeting
 * that reaches them and has started, or need not have (`show_before_meeting`).
 */
export function isDeckOpenToMembers(deck: PresentationDeckState, now: Instant): boolean {
  if (deck.status !== "published") return false;
  const early = deck.show_before_meeting === true;
  return deck.meetings.some((m) => m.is_published === true && m.reaches !== false && (early || hasMeetingStarted(m, now)));
}

export function decidePresentationAccess(hats: PresentationViewerHats, deck: PresentationDeckState, now: Instant): PresentationAccess {
  const via = presentationWorkVia(hats);
  if (via) return { canWork: true, canView: true, via };
  return { canWork: false, canView: hats.isMember && isDeckOpenToMembers(deck, now), via: null };
}
