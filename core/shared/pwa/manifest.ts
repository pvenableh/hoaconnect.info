/**
 * The web app manifest, as data (Phase 6) — pure, so the route stays a thin
 * resolver of "which community's host is this" and the shape is testable.
 *
 * `id` pins the app's identity (an installed app survives a `start_url` change);
 * `start_url` carries `?source=pwa` so a launch from the Home Screen is
 * distinguishable in analytics and in the page; `shortcuts` are the long-press
 * menu on the installed icon. Shortcuts need the community's slug — `/requests`
 * and the channels have no slug-less twin — so a host that doesn't resolve to a
 * community (the platform's own domain) gets none rather than links that 404.
 *
 * Two ways a community is reached, two identities. On its own host (a custom
 * domain or `{slug}.` subdomain) the app is the whole origin: `id` "/" and
 * `start_url` "/?source=pwa". On the platform's host it is a path
 * (`app.hoaconnect.info/1033-lenox`), so `pathScoped` gives it `id` "/{slug}" and
 * a `start_url` under that path: each community installs as its own app and
 * opens on its own home, not the platform's. `scope` stays "/" either way, so
 * sign-in and the other platform routes stay inside the installed window.
 */
export interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

export interface ManifestShortcut {
  name: string;
  short_name: string;
  url: string;
  description?: string;
  icons?: ManifestIcon[];
}

export interface ManifestInput {
  name: string;
  shortName: string;
  description: string;
  themeColor: string;
  backgroundColor: string;
  icons: ManifestIcon[];
  /** The community's slug when the host (or the `?org=` param) resolved to one. */
  slug?: string | null;
  /** The community is a path on a shared host, not a host of its own. Needs `slug`. */
  pathScoped?: boolean;
}

export const MANIFEST_ID = "/";
export const MANIFEST_START_URL = "/?source=pwa";

/** [name, org-relative path, description]. Messages (the inbox) is open to every role. */
export const MANIFEST_SHORTCUTS: ReadonlyArray<readonly [string, string, string]> = [
  ["Pay dues", "/payments", "See what you owe and pay"],
  ["Requests", "/requests", "Open or follow a request"],
  ["Documents", "/documents", "Governing documents and minutes"],
  ["Messages", "/inbox", "Replies, the board room and direct messages"],
];

export function manifestShortcuts(slug: string | null | undefined): ManifestShortcut[] {
  if (!slug) return [];
  return MANIFEST_SHORTCUTS.map(([name, path, description]) => ({
    name,
    short_name: name,
    description,
    url: `/${slug}${path}?source=shortcut`,
  }));
}

export function buildManifest(input: ManifestInput) {
  const shortcuts = manifestShortcuts(input.slug);
  const base = input.pathScoped && input.slug ? `/${input.slug}` : null;
  return {
    id: base ?? MANIFEST_ID,
    name: input.name,
    short_name: input.shortName,
    description: input.description,
    start_url: base ? `${base}?source=pwa` : MANIFEST_START_URL,
    scope: "/",
    display: "standalone",
    // No `orientation`: the installed app turns with the device, like Safari.
    // Layout follows the width class (#core/shared/layout/width-class), and
    // the shell clears the side safe-area insets a phone on its side has.
    background_color: input.backgroundColor,
    theme_color: input.themeColor,
    icons: input.icons,
    // A shortcut or a link reuses the open window instead of opening a second
    // one (Chrome on the Mac opened a new window per shortcut, 2026-11-30).
    launch_handler: { client_mode: ["navigate-existing", "auto"] },
    ...(shortcuts.length ? { shortcuts } : {}),
  };
}
