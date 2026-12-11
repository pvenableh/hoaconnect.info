/**
 * Image URLs for Directus assets.
 *
 * `?key=<name>` only works for a storage asset preset the Directus instance
 * defines, and answers HTTP 400 (a broken image) otherwise: `small` is not
 * defined here. Spelling the size out does not depend on instance settings.
 */
export const ASSET_IMAGE = {
  /** Square user avatar, sharp up to 48px on screen. */
  avatar: "width=96&height=96&fit=cover",
  /** The account page's 96px avatar. */
  avatarLarge: "width=256&height=256&fit=cover&format=webp",
  /** Logos keep their shape: fitted inside the box, never cropped. */
  logo: "width=200&height=200&fit=inside&format=webp",
  logoWide: "width=600&height=200&fit=inside&format=webp",
  /** A 4:3 card photo. */
  card: "width=800&height=600&fit=cover&quality=80&format=webp",
} as const;

export function assetImageUrl(
  directusUrl: string,
  fileId: string,
  size: keyof typeof ASSET_IMAGE,
): string {
  return `${directusUrl}/assets/${fileId}?${ASSET_IMAGE[size]}`;
}

type FileRef = string | { id?: string | null } | null | undefined;

/**
 * The file id of a community's mark: its square icon first, then its logo.
 * The header and the switcher draw it small, where a wide logo shrinks to a
 * sliver and the icon reads. Directus may return a file as its id or expanded.
 */
export function orgMarkFileId(settings: { icon?: FileRef; logo?: FileRef } | null | undefined): string | null {
  const file = settings?.icon || settings?.logo;
  if (!file) return null;
  return (typeof file === "string" ? file : file.id) || null;
}
