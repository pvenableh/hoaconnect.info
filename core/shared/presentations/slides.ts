/**
 * Presentation slides (docs/spec-meeting-presentations.md): the kinds a slide
 * can be, the one-thing-per-slide rule, and what a valid reorder is.
 *
 * A new kind is one entry in SLIDE_KINDS, one reader and one component: the
 * editor and the viewer render from this registry. The row shapes live here
 * until the collections exist and `pnpm generate:types` has them.
 *
 * Pure: no Directus, no H3, no clock.
 */

/** 200 slides a deck. */
export const MAX_SLIDES_PER_DECK = 200;
/** 20 decks a meeting. */
export const MAX_DECKS_PER_MEETING = 20;
/** A PDF over 100 pages is refused before any page is sent. */
export const MAX_IMPORT_PAGES = 100;
/** Checked by the route; the columns are text. */
export const MAX_DECK_TITLE_LENGTH = 300;
export const MAX_ALT_TEXT_LENGTH = 2000;

export interface SlideKindDef {
  readonly label: string;
  readonly icon: string;
  /** A live slide renders another record's current data; it stores no file. */
  readonly live: boolean;
  /** For a live kind, the collection `live_ref` is an id in. Null otherwise. */
  readonly collection: string | null;
}

export const SLIDE_KINDS = {
  image: { label: "Image", icon: "lucide:image", live: false, collection: null },
  poll: { label: "Poll", icon: "lucide:vote", live: true, collection: "hoa_polls" },
} as const satisfies Record<string, SlideKindDef>;

export type SlideKind = keyof typeof SLIDE_KINDS;
export const SLIDE_KIND_KEYS = Object.keys(SLIDE_KINDS) as SlideKind[];
export const LIVE_SLIDE_KINDS = SLIDE_KIND_KEYS.filter((k) => SLIDE_KINDS[k].live);

export function isSlideKind(value: unknown): value is SlideKind {
  return typeof value === "string" && Object.hasOwn(SLIDE_KINDS, value);
}

export function isLiveSlideKind(value: unknown): value is SlideKind {
  return isSlideKind(value) && SLIDE_KINDS[value].live;
}

export const PRESENTATION_STATUSES = ["draft", "published"] as const;
export type PresentationStatus = (typeof PRESENTATION_STATUSES)[number];

type Ref = string | { id?: string | null } | null | undefined;

const refId = (ref: Ref): string | null => (ref == null ? null : typeof ref === "string" ? ref || null : ref.id || null);

/** A row of hoa_presentations. */
export interface PresentationRow {
  id: string;
  organization: Ref;
  title: string;
  description?: string | null;
  status: PresentationStatus;
  user_created?: Ref;
  date_created?: string | null;
  user_updated?: Ref;
  date_updated?: string | null;
}

/** A row of hoa_presentation_slides. */
export interface PresentationSlideRow {
  id: string;
  presentation: Ref;
  organization: Ref;
  sort: number;
  kind: SlideKind;
  file?: Ref;
  width?: number | null;
  height?: number | null;
  alt_text?: string | null;
  live_ref?: string | null;
  live_options?: unknown;
  date_created?: string | null;
}

/** A row of hoa_meetings_presentations. */
export interface MeetingPresentationRow {
  id: string;
  hoa_meetings_id: Ref;
  hoa_presentations_id: Ref;
  sort?: number | null;
}

export type SlideShapeProblem = "unknown_kind" | "file_required" | "live_ref_not_allowed" | "live_ref_required" | "file_not_allowed";

/**
 * A slide is exactly one thing: an image slide has a file and no `live_ref`;
 * a live slide has a `live_ref` and no file. Null when the slide is sound.
 */
export function slideShapeProblem(slide: { kind: unknown; file?: Ref; live_ref?: string | null }): SlideShapeProblem | null {
  if (!isSlideKind(slide.kind)) return "unknown_kind";
  const hasFile = refId(slide.file) !== null;
  const hasRef = typeof slide.live_ref === "string" && slide.live_ref.trim() !== "";
  if (SLIDE_KINDS[slide.kind].live) {
    if (!hasRef) return "live_ref_required";
    if (hasFile) return "file_not_allowed";
    return null;
  }
  if (!hasFile) return "file_required";
  if (hasRef) return "live_ref_not_allowed";
  return null;
}

export function isValidSlideShape(slide: { kind: unknown; file?: Ref; live_ref?: string | null }): boolean {
  return slideShapeProblem(slide) === null;
}

/**
 * A reorder is valid only when it names exactly the deck's slides, once each:
 * no id missing, none repeated, none from another deck.
 */
export function isValidSlideOrder(requested: unknown, deckSlideIds: readonly string[]): requested is string[] {
  if (!Array.isArray(requested) || requested.length !== deckSlideIds.length) return false;
  const deck = new Set(deckSlideIds);
  const seen = new Set<string>();
  for (const id of requested) {
    if (typeof id !== "string" || !deck.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return seen.size === deck.size;
}
