/**
 * Custom sections: page sections HOA Connect builds for one community, in
 * code, that the block editor cannot express (an interactive comparison with a
 * chart, a hand-drawn map). A page holds one as a `custom` block that names a
 * key here; the page record still decides who sees it, where it is listed and
 * whether it is published.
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
  "1033-lenox/access-control-comparison": {
    label: "Access control comparison",
    orgs: ["1033-lenox"],
    files: [
      "0fc7187b-6e83-48e0-b3e3-45fdcf1bfca6",
      "ef8d28d1-7ad6-47ec-9e7a-4373ad9cb9d7",
      "aefbb2a4-cc01-460d-a79b-2a627e80df38",
      "9e63d591-d814-439a-b68f-a9de7945c979",
      "f2db37c1-82cb-48c7-b3cd-162fcfbc120b",
      "dcb739e1-93bd-4fea-b187-9e9d3263f987",
    ],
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
