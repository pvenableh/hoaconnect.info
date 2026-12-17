/**
 * Custom sections: page sections HOA Connect builds for one community, in
 * code, for the part of a page the block editor cannot express (a calculator
 * with a chart, a hand-drawn map). A page holds one as a `custom` block that
 * names a key here, among its ordinary blocks; the page record still decides
 * who sees it, where it is listed and whether it is published.
 *
 * A custom section is the community's content like any other, on its members'
 * pages and its public site alike, so it is drawn in the community's site
 * theme: the page blocks' own pieces (PageBlocksSection, `page-card`,
 * `page-btn`, the `t-*` tokens, the chart colours), never colours of its own.
 * The look audits hold app/custom to the same rules as the page blocks. A
 * colour that IS the content is tagged where it is used (`allow-color-literal`),
 * as anywhere else.
 *
 *   - This file is the list: what exists, for which communities, and which
 *     files it shows (so the files rule serves them, as for a written block).
 *   - The component is in `app/custom/<community>/`, loaded only when a page
 *     that names it is opened (`app/custom/index.ts`).
 *
 * A key that is not listed here is dropped by the normalizer, so a page can
 * never name code that does not exist. A section is drawn only for the
 * communities it lists. Nothing here is written by an admin: a custom section
 * is placed by HOA Connect, and an admin can move it, switch it off or remove
 * it, never edit it.
 *
 * Pure: no Directus, no H3, no Vue.
 */
export interface CustomSection {
  /** What the editor calls it. */
  readonly label: string;
  /** The communities (slugs) it is built for. */
  readonly orgs: readonly string[];
  /** Every file it shows, so the page's files rule serves them. */
  readonly files: readonly string[];
  /** Does it read member data? Then a public page holds none, as for a live block. */
  readonly memberData: boolean;
}

export const CUSTOM_SECTIONS = {
  "1033-lenox/access-control-costs": {
    label: "Access control cost calculator",
    orgs: ["1033-lenox"],
    files: [],
    memberData: false,
  },
} as const satisfies Record<string, CustomSection>;

export type CustomSectionKey = keyof typeof CUSTOM_SECTIONS;

export function customSectionOf(key: unknown): CustomSection | null {
  return typeof key === "string" && Object.hasOwn(CUSTOM_SECTIONS, key) ? CUSTOM_SECTIONS[key as CustomSectionKey] : null;
}

/** Is this section built for this community? An unknown community sees none. */
export function customSectionFor(key: unknown, orgSlug: string | null | undefined): CustomSection | null {
  const section = customSectionOf(key);
  return section && !!orgSlug && section.orgs.includes(orgSlug) ? section : null;
}
