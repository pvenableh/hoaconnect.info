/**
 * Who may work on a community's presentations and who may open one, decided
 * once (docs/spec-meeting-presentations.md, "Who may do what").
 *
 *   work = whoever works the `meetings` area: admin, a manager with the
 *          `meetings` grant, or a helper or committee holding it
 *   view = an active member, when the deck is published AND attached to at
 *          least one published meeting
 *
 * Work is not membership and membership is not work. A board seat on its own
 * is a member here, exactly as it is for the meetings routes. A manager with
 * no grant and no seat has nothing: the role is the same in every community
 * they work for, the grant is this community's switch.
 *
 * `target_audience` is not applied (stated in the spec, not closed).
 *
 * The hats are the caller's in the deck's own community. A deck of another
 * community is a 404 before this is asked; the server half does that.
 *
 * Pure: no Directus, no H3, no clock.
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
  /** One entry per meeting the deck is attached to. */
  readonly meetings: readonly { readonly is_published?: boolean | null }[];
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

/** Published, and on at least one published meeting: what a member may open. */
export function isDeckOpenToMembers(deck: PresentationDeckState): boolean {
  return deck.status === "published" && deck.meetings.some((m) => m.is_published === true);
}

export function decidePresentationAccess(hats: PresentationViewerHats, deck: PresentationDeckState): PresentationAccess {
  const via = presentationWorkVia(hats);
  if (via) return { canWork: true, canView: true, via };
  return { canWork: false, canView: hats.isMember && isDeckOpenToMembers(deck), via: null };
}
