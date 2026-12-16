// The small drawings of the builder, as data: one per kind of section and one
// per list look, on a 96 by 60 field. LandingBuilderSketch draws them.

/** Tone, x, y, width, height, corner. "photo" also gets a sun and hills. */
export type SketchShape = readonly [tone: "ink" | "soft" | "fill" | "photo", x: number, y: number, w: number, h: number, rx?: number];

/** The kinds of section an admin adds, in the order they are offered. */
export const SECTION_KINDS = [
  { kind: "intro", label: "Opening words", hint: "Use this first: a welcome in words, no photo needed" },
  { kind: "story", label: "Story", hint: "Use this for one topic, with a photo beside it" },
  { kind: "photos", label: "Photos", hint: "A grid of pictures with captions" },
  { kind: "highlights", label: "Highlights", hint: "A few points, each with an icon" },
  { kind: "checklist", label: "Checklist", hint: "Short lines, one after another" },
  { kind: "facts", label: "Facts panel", hint: "A ruled panel of details" },
  { kind: "spaces", label: "Spaces", hint: "Rooms and amenities as tiles" },
  { kind: "numbers", label: "Numbers", hint: "Big figures, like year built or units" },
  { kind: "strip", label: "Photo strip", hint: "Pictures edge to edge" },
  { kind: "listings", label: "For sale", hint: "Homes for sale or rent" },
  { kind: "questions", label: "Questions", hint: "Common questions and answers" },
  { kind: "closing", label: "Closing", hint: "A last word and how to get in touch" },
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number]["kind"];

/** The looks of a list, in the order of the swatches. `look` is the stored value. */
export const LOOK_SWATCHES = [
  { look: "list", label: "Icons", hint: "An icon beside each line", sketch: "look-list" },
  { look: "bullets", label: "Dots", hint: "A dot before each line", sketch: "look-bullets" },
  { look: "cards", label: "Cards", hint: "A box for each, with a title and text", sketch: "look-cards" },
  { look: "tiles", label: "Tiles", hint: "Small squares with an icon", sketch: "look-tiles" },
  { look: "ruled", label: "Ruled", hint: "A panel with a line under each", sketch: "look-ruled" },
] as const;
export type ListLookKind = (typeof LOOK_SWATCHES)[number]["look"];
export type SketchKind = SectionKind | (typeof LOOK_SWATCHES)[number]["sketch"] | "contact-map";

const four = [0, 1, 2, 3];
const at = (n: number, make: (k: number) => SketchShape[]) => Array.from({ length: n }, (_, k) => make(k)).flat();

export const SKETCHES: Record<SketchKind, readonly SketchShape[]> = {
  intro: [["ink", 8, 12, 80, 8], ["ink", 8, 24, 54, 8], ["soft", 8, 41, 80, 2], ["soft", 8, 47, 62, 2]],
  story: [["ink", 8, 14, 30, 4], ["soft", 8, 24, 34, 2], ["soft", 8, 30, 34, 2], ["soft", 8, 36, 34, 2], ["soft", 8, 42, 22, 2], ["photo", 50, 10, 38, 40, 2]],
  photos: four.flatMap((k): SketchShape[] => {
    const x = 8 + (k % 2) * 42;
    const y = 6 + Math.floor(k / 2) * 26;
    return [["photo", x, y, 38, 18, 2], ["soft", x, y + 20, 20, 2]];
  }),
  highlights: [["ink", 8, 8, 34, 4], ...four.flatMap((k): SketchShape[] => {
    const x = 8 + (k % 2) * 42;
    const y = 22 + Math.floor(k / 2) * 16;
    return [["ink", x, y, 7, 7, 3.5], ["soft", x + 11, y + 2.5, 25, 2]];
  })],
  checklist: [["ink", 8, 8, 34, 4], ...at(4, (k) => [["ink", 8, 21 + k * 9, 3, 3, 1.5], ["soft", 15, 21.5 + k * 9, [50, 42, 56, 36][k]!, 2]])],
  facts: [["fill", 8, 6, 80, 48, 2], ["ink", 14, 12, 26, 2.5], ...at(6, (k) => {
    const x = 14 + (k % 2) * 37;
    const y = 21 + Math.floor(k / 2) * 11;
    return [["soft", x, y, 22, 2], ["soft", x, y + 5, 31, 0.8, 0]];
  })],
  spaces: at(4, (k) => [["fill", 6 + k * 21.5, 20, 19.5, 22, 2], ["ink", 12.5 + k * 21.5, 25, 6.5, 6.5, 3], ["soft", 10 + k * 21.5, 35, 11.5, 2]]),
  numbers: at(3, (k) => [["ink", 11 + k * 28, 18, 18, 13, 2], ["soft", 11 + k * 28, 37, 18, 2]]),
  strip: [["photo", 0, 14, 28, 32, 0], ["photo", 30, 14, 36, 32, 0], ["photo", 68, 14, 28, 32, 0]],
  listings: [["ink", 8, 8, 34, 4], ...at(3, (k) => [["fill", 8 + k * 27.5, 20, 25, 32, 2], ["ink", 17 + k * 27.5, 25, 7, 7, 3.5], ["soft", 13.5 + k * 27.5, 37, 14, 2], ["soft", 12 + k * 27.5, 42, 17, 1.5]])],
  questions: at(4, (k) => [["ink", 8, 9 + k * 12, [44, 36, 50, 40][k]!, 2.5], ["soft", 84, 8.5 + k * 12, 4, 4, 2], ["soft", 8, 16 + k * 12, 80, 0.8, 0]]),
  closing: [["fill", 0, 0, 96, 60, 0], ["ink", 24, 18, 48, 5], ["soft", 32, 28, 32, 2], ["ink", 35, 37, 26, 8, 4]],
  "contact-map": [["ink", 34, 7, 28, 4], ["soft", 22, 17, 22, 2], ["soft", 52, 17, 22, 2], ["fill", 0, 28, 96, 32, 0], ["soft", 0, 41, 96, 1, 0], ["soft", 30, 28, 1, 32, 0], ["ink", 45, 37, 7, 7, 3.5]],
  "look-list": at(3, (k) => [["ink", 14, 10 + k * 15, 9, 9, 4.5], ["soft", 30, 13 + k * 15, [50, 40, 46][k]!, 3]]),
  "look-bullets": at(4, (k) => [["ink", 16, 10 + k * 12, 4, 4, 2], ["soft", 27, 10.5 + k * 12, [50, 42, 54, 36][k]!, 3]]),
  "look-cards": at(2, (k) => [["fill", 6 + k * 43, 10, 41, 40, 3], ["ink", 12 + k * 43, 17, 9, 9, 4.5], ["ink", 12 + k * 43, 32, 20, 3], ["soft", 12 + k * 43, 39, 28, 2.5]]),
  "look-tiles": at(3, (k) => [["fill", 6 + k * 29, 17, 26, 26, 3], ["ink", 14.5 + k * 29, 22, 9, 9, 4.5], ["soft", 11 + k * 29, 35, 16, 2.5]]),
  "look-ruled": [["fill", 6, 4, 84, 52, 3], ...at(3, (k) => [["ink", 14, 13 + k * 15, [40, 52, 34][k]!, 3], ["soft", 14, 21 + k * 15, 68, 1, 0]])],
};
