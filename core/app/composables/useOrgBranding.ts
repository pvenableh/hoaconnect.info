// composables/useOrgBranding.ts
// Manages dynamic branding based on active organization
// Falls back to HOA Connect defaults when no org or no custom branding

import type { DirectusFile, BlockSetting, HoaOrganization } from "#core/types/directus";
import type { ThemeStyle } from "#core/app/composables/useTheme";
import { FAVICON_SIZE, appIconUrl, faviconLink, homeScreenName } from "#core/shared/pwa/app-icon";

type ID = string | number;

interface BrandingConfig {
  siteName: string;
  /** Home Screen name: the manifest's short_name (App name, org name, then companyName; never the Site Title). */
  homeScreenName: string;
  siteDescription: string;
  themeColor: string;
  /** The page's one `<link rel="icon">` (#core/shared/pwa/app-icon faviconLink). */
  favicon: ReturnType<typeof faviconLink>;
  logoUrl: string;
  appleTouchIconUrl: string;
  theme: ThemeStyle;
}

export const useOrgBranding = () => {
  const { activeHoa, isCustomDomain } = useActiveHoa();
  const config = useRuntimeConfig();
  const route = useRoute();

  // Helper to extract file ID from DirectusFile relation
  const getFileId = (file: ID | DirectusFile | null | undefined): string | null => {
    if (!file) return null;
    if (typeof file === "string") return file;
    if (typeof file === "number") return file.toString();
    return file.id?.toString() || null;
  };

  // Helper to build Directus asset URL with optional transforms
  const getDirectusAssetUrl = (
    fileId: string | null,
    options?: { width?: number; height?: number; format?: string }
  ): string | null => {
    if (!fileId) return null;
    const baseUrl = `${config.public.directus.url}/assets/${fileId}`;

    if (!options) return baseUrl;

    const params = new URLSearchParams();
    if (options.width) params.set("width", options.width.toString());
    if (options.height) params.set("height", options.height.toString());
    if (options.format) params.set("format", options.format);

    return `${baseUrl}?${params.toString()}`;
  };

  // Compute branding config with fallbacks
  const branding = computed<BrandingConfig>(() => {
    const org = activeHoa.value as HoaOrganization | null;
    const settings = org?.settings as BlockSetting | null;

    // Get file IDs - fall back to default HOA Connect assets from config
    const iconFileId =
      getFileId(settings?.icon) || config.public.defaultIconId || null;
    const logoFileId =
      getFileId(settings?.logo) ||
      getFileId(
        (org as (HoaOrganization & { logo?: ID | DirectusFile | null }) | null)
          ?.logo
      ) ||
      config.public.defaultLogoId ||
      null;

    // Extract primary color from colors array if available
    const primaryColor = settings?.colors?.[0]?.primary || "#2563eb";

    // A community without an icon of its own gets its tile (its logo on white),
    // never the platform's favicon on its own domain.
    const iconPx = { width: FAVICON_SIZE, height: FAVICON_SIZE, format: "png" };
    const favicon = faviconLink({
      ownIconUrl: getDirectusAssetUrl(getFileId(settings?.icon), iconPx),
      slug: org?.slug,
      platformIconUrl: getDirectusAssetUrl(config.public.defaultIconId || null, iconPx),
    });
    const logoUrl = logoFileId ? getDirectusAssetUrl(logoFileId)! : "/logo.png";
    // A community's touch icon is its own (icon, else logo on a tile) from
    // /api/app-icon, the same file the manifest lists.
    const appleTouchIconUrl = org?.slug
      ? appIconUrl(org.slug, 180)
      : iconFileId
      ? getDirectusAssetUrl(iconFileId, { width: 180, height: 180, format: "png" })!
      : "/apple-touch-icon.png";

    // Get theme from org settings, default to classic
    const orgTheme = (settings?.theme as ThemeStyle) || "classic";

    return {
      siteName:
        settings?.title ||
        org?.name ||
        config.public.siteTitle ||
        "HOA Connect",
      homeScreenName: homeScreenName({
        appName: settings?.app_name,
        orgName: org?.name,
        fallback: config.public.companyName,
      }),
      siteDescription:
        settings?.description ||
        settings?.seo?.meta_description ||
        config.public.siteDescription ||
        "Premier Property Management App",
      themeColor: primaryColor,
      favicon,
      logoUrl,
      appleTouchIconUrl,
      theme: orgTheme,
    };
  });

  // NOTE: theme application lives elsewhere now — the workspace owns it in
  // app/layouts/auth.vue (a single reactive useHead), and the public landing
  // forces the org theme in app/pages/[slug]/index.vue + app/pages/index.vue;
  // other surfaces use their layout's initTheme(). useOrgBranding used to ALSO
  // forceThemeStyle here, but as a global (app.vue) composable its useHead never
  // unmounted, so it left a stale theme class that fought the workspace's class
  // (e.g. broke the light/dark toggle). Branding here is now meta/favicon only.

  const manifestHref = computed(() => {
    const slug = (activeHoa.value as HoaOrganization | null)?.slug;
    return slug && !unref(isCustomDomain)
      ? `/api/manifest.webmanifest?org=${encodeURIComponent(slug)}`
      : "/api/manifest.webmanifest";
  });

  // Apply dynamic head tags
  useHead(() => {
    const b = branding.value;

    return {
      title: b.siteName,
      meta: [
        { name: "description", content: b.siteDescription },
        { name: "theme-color", content: b.themeColor },
        // Home Screen name: the same name the manifest's short_name carries.
        { name: "apple-mobile-web-app-title", content: b.homeScreenName },
        // Open Graph
        { property: "og:site_name", content: b.siteName },
        { property: "og:description", content: b.siteDescription },
      ],
      link: [
        // Favicon: one link, typed for the file it names.
        b.favicon,
        // Apple Touch Icon
        { rel: "apple-touch-icon", sizes: "180x180", href: b.appleTouchIconUrl },
        // Dynamic manifest. On its own host the community is found from the host;
        // as a path on the platform's host (app.hoaconnect.info/1033-lenox) the
        // link has to name it, or the page gets the platform's manifest.
        { rel: "manifest", href: manifestHref.value },
      ],
    };
  });

  // Expose for use in components
  return {
    branding,
    isCustomDomain,
    activeHoa,
  };
};
