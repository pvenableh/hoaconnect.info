// What the builder calls a section, over what the model stores. An admin picks a
// kind; the kind sets the layout and the first list's look, and never throws
// away words or photos.

import { narrativeSections, type ContentLayout, type LandingBlock, type LandingConfig, type LandingFeature, type ListLook } from "../utils/landing";
import { splitLead } from "./paste";
import { SECTION_KINDS, type SectionKind } from "./sketches";

/** The kinds a content block can be; the rest are built-in sections. */
export type ContentKind = Exclude<SectionKind, "listings" | "questions" | "closing">;

// The list kinds use `image-grid`: copy, any photos, then the list at full
// measure. `text-image` is for a list beside a photo, which is a Story.
const PRESETS: Record<ContentKind, { layout: ContentLayout; look?: ListLook; fullWidth?: boolean }> = {
  intro: { layout: "text-image", fullWidth: true },
  story: { layout: "text-image" },
  photos: { layout: "image-grid" },
  highlights: { layout: "image-grid", look: "list" },
  checklist: { layout: "image-grid", look: "bullets" },
  facts: { layout: "image-grid", look: "ruled" },
  spaces: { layout: "image-grid", look: "tiles" },
  numbers: { layout: "stats" },
  strip: { layout: "gallery" },
};
export const CONTENT_KINDS = SECTION_KINDS.filter((k): k is (typeof SECTION_KINDS)[number] & { kind: ContentKind } => k.kind in PRESETS);

const LOOK_KIND: Record<ListLook, ContentKind> = { list: "highlights", bullets: "checklist", ruled: "facts", tiles: "spaces", cards: "highlights" };
const beside = (layout?: string) => layout === "text-image" || layout === "image-text";

/** Which kind a stored content block reads as. */
export function contentKind(block: Pick<LandingBlock, "layout" | "lists" | "images" | "full_width">): ContentKind {
  if (block.layout === "stats") return "numbers";
  if (block.layout === "gallery") return "strip";
  const list = block.lists?.[0];
  if (block.full_width && beside(block.layout) && !list) return "intro";
  if (list && !(beside(block.layout) && block.images?.length)) return LOOK_KIND[list.look];
  return block.layout === "image-grid" ? "photos" : "story";
}

/** Give a block the shape of a kind, in place. Its words, photos and items stay. */
export function applyContentKind(block: LandingBlock, kind: ContentKind): void {
  const { layout, look, fullWidth } = PRESETS[kind];
  if (contentKind(block) === kind && block.layout) return;
  block.layout = layout;
  block.full_width = fullWidth === true;
  if (!block.lists) block.lists = [];
  if (!look) {
    // An empty list is only the mark of the kind it came from.
    block.lists = block.lists.filter((l) => l.items.length);
    return;
  }
  const first = block.lists[0];
  if (first) {
    first.items = itemsForLook(first.items, look);
    first.look = look;
  } else block.lists = [{ look, items: [] }];
}

/** How many photos a layout draws; the rest are kept and not shown. */
export function photoLimit(layout: ContentLayout | undefined): number {
  if (layout === "stats") return 0;
  return beside(layout) || layout === "image-below" ? 1 : Infinity;
}

const TITLED: ListLook[] = ["cards", "tiles"];
/** Does this look draw a title over its text? */
export const lookHasTitles = (look: ListLook) => TITLED.includes(look);
/** Does this look draw an icon? */
export const lookHasIcons = (look: ListLook) => look !== "bullets" && look !== "ruled";

/**
 * Items moved to where a look draws them, so a change of look never hides
 * words: dots and ruled draw only the text, cards and tiles lead with a title.
 */
export function itemsForLook(items: readonly LandingFeature[], look: ListLook): LandingFeature[] {
  return items.map((item) => {
    const title = item.title?.trim() ?? "";
    const text = item.text?.trim() ?? "";
    if (lookHasTitles(look)) {
      if (title || !text) return { ...item };
      return { ...item, ...(splitLead(text) ?? { title: text, text: "" }) };
    }
    if (!title) return { ...item };
    if (look === "list" && text) return { ...item };
    return { ...item, title: "", text: text ? `${title}: ${text}` : title };
  });
}

/**
 * The blocks whose stored number only repeats the one their place gives them.
 * Those follow the order once it changes; any other number was chosen. A
 * content section with a number and no label draws a number only because it is
 * stored, so that one counts as chosen.
 */
export function repeatedNumberIds(blocks: readonly LandingBlock[]): string[] {
  const follows = (b: LandingBlock) => b.type !== "content" || !!b.category?.trim();
  const bare = blocks.map((b) => (follows(b) ? { ...b, number_label: "" } : b));
  const numberOf = (id: string) =>
    // A hidden section is judged by the number it would take if shown.
    narrativeSections({ blocks: bare.map((b) => (b.id === id ? { ...b, enabled: true } : b)) } as LandingConfig).find((s) => s.block.id === id)?.number;
  return blocks.filter((b) => b.number_label?.trim() && follows(b) && numberOf(b.id) === b.number_label.trim()).map((b) => b.id);
}

type Joinable = { id: string; continues?: boolean };
/**
 * The order after a drag, with joined sections kept together: a section brings
 * the ones joined to it, nothing lands in the middle of a joined run, and a
 * joined section dragged out on its own stands alone. `loose` names that one,
 * for the caller to separate.
 */
export function keepJoined<T extends Joinable>(before: readonly T[], after: readonly T[], movedId: string): { blocks: T[]; loose: string | null } {
  const runOf = (id: string) => {
    let start = before.findIndex((b) => b.id === id);
    while (start > 0 && before[start]!.continues) start--;
    let end = start + 1;
    while (before[end]?.continues) end++;
    return before.slice(start, end).map((b) => b.id);
  };
  const moved = after.find((b) => b.id === movedId);
  if (!moved) return { blocks: [...after], loose: null };
  const run = runOf(movedId);
  const at = after.indexOf(moved);
  const isHead = run[0] === movedId;

  if (!isHead) {
    const above = after[at - 1];
    if (above && run.includes(above.id)) return { blocks: [...after], loose: null }; // still in its own run
  }
  const group = isHead ? run.map((id) => after.find((b) => b.id === id)!) : [moved];
  const rest = after.filter((b) => !group.includes(b));
  // Where it was dropped, counted among the others, then past any run it fell into.
  let to = after.slice(0, at).filter((b) => !group.includes(b)).length;
  while (to > 0 && rest[to]?.continues && before.findIndex((b) => b.id === rest[to]!.id) > 0) to++;
  return { blocks: [...rest.slice(0, to), ...group, ...rest.slice(to)], loose: !isHead && moved.continues ? movedId : null };
}
