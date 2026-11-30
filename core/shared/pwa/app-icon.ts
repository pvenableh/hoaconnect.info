/**
 * A community's own Home Screen name and icon (plan-apple-platform-direction, session 11).
 *
 * Name: the App name an admin set on Branding, else the org's name. The settings title is a page title ("605 Lincoln
 * Road - Premiere Office Space"), too long for the label under an icon, so it is
 * the manifest's `name` and the fallback here, not the first choice.
 *
 * Icon: every community's icon is served by `/api/app-icon/{slug}/{file}`, which
 * picks its source: the community's icon when it has one, else its logo set on a
 * white tile, else the platform's icon. One URL per community and size whatever
 * the source, so the manifest and the page's `apple-touch-icon` never disagree.
 */

/** The sizes the route renders: the manifest's set plus iOS's 180. */
export const APP_ICON_SIZES = [72, 96, 128, 144, 152, 180, 192, 384, 512] as const;
export type AppIconSize = (typeof APP_ICON_SIZES)[number];

/** Share of the tile a logo may fill. A maskable icon keeps to the 80% safe circle. */
export const LOGO_FILL = { any: 0.8, maskable: 0.6 } as const;

export function homeScreenName(input: {
  /** `settings.app_name`, set by an admin on Branding; wins when set. */
  appName?: string | null;
  orgName?: string | null;
  title?: string | null;
  fallback?: string | null;
}): string {
  return input.appName?.trim() || input.orgName?.trim() || input.title?.trim() || input.fallback?.trim() || "HOA Connect";
}

/**
 * The manifest's `name`: what Chrome on a desktop and Android call the installed
 * app (Dock, launcher, app list). An App name set on Branding wins there too, or
 * the Site Title would rename the installed app over it; without one, the Site
 * Title, then the org's name.
 */
export function installedAppName(input: {
  appName?: string | null;
  title?: string | null;
  orgName?: string | null;
}): string | undefined {
  return input.appName?.trim() || input.title?.trim() || input.orgName?.trim() || undefined;
}

export function appIconUrl(slug: string, size: AppIconSize, maskable = false): string {
  return `/api/app-icon/${encodeURIComponent(slug)}/${maskable ? "maskable-" : ""}${size}.png`;
}

/** `180.png` → { size: 180, maskable: false }; `maskable-512.png` → maskable. Null for anything else. */
export function parseAppIconFile(file: string): { size: AppIconSize; maskable: boolean } | null {
  const m = /^(maskable-)?(\d{2,3})\.png$/.exec(file);
  if (!m) return null;
  const size = Number(m[2]) as AppIconSize;
  if (!APP_ICON_SIZES.includes(size)) return null;
  return { size, maskable: !!m[1] };
}

type FileRef = string | { id?: string | null } | null | undefined;
const fileId = (f: FileRef): string | null => (typeof f === "string" ? f || null : f?.id || null);

/** Which file draws the icon: the community's icon, cropped square, else its logo, fitted. */
export function appIconSource(settings: { icon?: FileRef; logo?: FileRef } | null | undefined):
  | { fileId: string; kind: "icon" | "logo" }
  | null {
  const icon = fileId(settings?.icon);
  if (icon) return { fileId: icon, kind: "icon" };
  const logo = fileId(settings?.logo);
  if (logo) return { fileId: logo, kind: "logo" };
  return null;
}

/** The platform's own file for a size, for a community with neither icon nor logo. */
export function staticAppIcon(size: AppIconSize, maskable: boolean): string {
  if (maskable) return "/maskable-icon-512x512.png";
  if (size === 180) return "/apple-touch-icon.png";
  return `/icon-${size}x${size}.png`;
}

/** The manifest's icon list for a community: every size, plus one maskable. */
export function communityManifestIcons(slug: string) {
  return [
    ...APP_ICON_SIZES.filter((s) => s !== 180).map((size) => ({
      src: appIconUrl(slug, size),
      sizes: `${size}x${size}`,
      type: "image/png",
    })),
    { src: appIconUrl(slug, 512, true), sizes: "512x512", type: "image/png", purpose: "maskable" },
  ];
}
