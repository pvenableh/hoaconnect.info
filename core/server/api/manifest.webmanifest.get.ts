// server/api/manifest.webmanifest.get.ts
// Per-host web manifest: an installed PWA on a community's own domain shows
// THAT community's name, icon, and theme colour — not the platform's.
//
// This used to resolve the org by taking the first label of the host as a slug,
// which silently never matched a real custom domain (605lincolnroad.com → slug
// "605lincolnroad", but the org's slug is "605-lincoln"), so every custom domain
// fell back to the platform defaults. It also filtered on a status list that
// didn't match the serving layer's. Both are fixed by going through the one
// cached Host → org resolver that the rest of the routing layer uses.
//
// The slug-subdomain lookup is kept as a SECONDARY strategy so nothing that
// relied on it regresses, but it now runs only after the custom-domain match
// misses.
//
// Third: a community reached as a PATH on the platform's host
// (app.hoaconnect.info/1033-lenox) has no host of its own, so the page's link
// names it, `?org={slug}` (useOrgBranding). The host always wins over the param;
// the param only fills in when the host resolved to nothing, and then the
// manifest is path-scoped (its own id and start_url under /{slug}).

import { readItem, readItems } from "@directus/sdk";
import { resolveOrgForHost } from "../utils/host-resolver";
import { normalizeHost } from "#core/shared/domains/host";
import { buildManifest, type ManifestIcon } from "#core/shared/pwa/manifest";
import { communityManifestIcons, homeScreenName } from "#core/shared/pwa/app-icon";

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  // xForwardedHost: behind Vercel/Caddy the tenant's real host arrives in
  // x-forwarded-host — same as domain-detector.global.ts and origin.ts. Reading
  // the bare Host here would see the proxy, not the community's domain.
  const host = normalizeHost(getRequestHost(event, { xForwardedHost: true }));
  const orgParam = getQuery(event).org;
  const slugParam =
    typeof orgParam === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(orgParam) ? orgParam : null;

  // Default HOA Connect branding
  const defaults = {
    name: config.public.siteTitle || "HOA Connect",
    shortName: config.public.companyName || "HOA Connect",
    description:
      config.public.siteDescription ||
      "Premier Property Management App for Property Owners and Property Managers.",
    themeColor: "#2563eb",
    backgroundColor: "#ffffff",
  };

  // Define main domains that should use defaults
  const mainDomains = [
    config.public.mainDomain,
    `www.${config.public.mainDomain}`,
    "localhost",
    "127.0.0.1",
  ];

  let orgBranding: {
    slug?: string;
    name?: string;
    /** The org's own name: the Home Screen label. */
    shortName?: string;
    description?: string;
    themeColor?: string;
    iconUrl?: string;
  } | null = null;

  const BRANDING_FIELDS = [
    "name",
    "slug",
    { settings: ["title", "app_name", "description", "colors", { icon: ["id"] }] },
  ] as const;

  type BrandingRow = {
    name?: string | null;
    slug?: string | null;
    settings?: { title?: string | null; app_name?: string | null; description?: string | null; colors?: any; icon?: { id?: string } | null } | null;
  };

  // Statuses the slug lookups accept (the serving layer's own list).
  const bySlug = async (slug: string) => {
    const directus = getTypedDirectus();
    const organizations = (await directus.request(
      readItems("hoa_organizations", {
        filter: {
          _and: [
            { slug: { _eq: slug } },
            { status: { _in: ["active", "inactive"] as unknown as ["active"] } },
          ],
        },
        fields: BRANDING_FIELDS as any,
        limit: 1,
      })
    )) as BrandingRow[];
    return toBranding(organizations?.[0]);
  };

  const toBranding = (org: BrandingRow | null | undefined) => {
    if (!org) return null;
    const settings = org.settings as any;
    return {
      slug: org.slug || undefined,
      // One name, App name else org name, for the installed app and its label;
      // the Site Title is SEO and the landing's, not the app's.
      name: homeScreenName({ appName: settings?.app_name, orgName: org.name }),
      shortName: homeScreenName({ appName: settings?.app_name, orgName: org.name }),
      description: settings?.description,
      themeColor: settings?.colors?.[0]?.primary,
      iconUrl: settings?.icon?.id
        ? `${config.public.directus.url}/assets/${settings.icon.id}`
        : undefined,
    };
  };

  // Only look up org branding if not on main domain
  if (!mainDomains.includes(host)) {
    try {
      const directus = getTypedDirectus();

      // 1. Verified custom domain — the case that actually happens.
      const resolved = await resolveOrgForHost(host);
      if (resolved) {
        const org = (await directus.request(
          readItem("hoa_organizations", resolved.id, { fields: BRANDING_FIELDS as any })
        )) as BrandingRow;
        orgBranding = toBranding(org);
      }

      // 2. Fallback: the host's first label as an org slug ({slug}.example.com).
      if (!orgBranding) {
        const potentialSlug = host.split(".")[0];
        if (potentialSlug) orgBranding = await bySlug(potentialSlug);
      }
    } catch (error) {
      // Silently fall back to defaults on error
      console.error("Failed to fetch org for manifest:", error);
    }
  }

  // 3. A community that is a path on this host: the page names it.
  let pathScoped = false;
  if (!orgBranding && slugParam) {
    try {
      orgBranding = await bySlug(slugParam);
      pathScoped = !!orgBranding;
    } catch (error) {
      console.error("Failed to fetch org for manifest:", error);
    }
  }

  // Build icon array
  const icons: ManifestIcon[] = [];
  // The two sizes browsers use (docs/plan-directus-image-presets.md), each an image preset.
  const iconSizes = [192, 512] as const;

  // Determine icon base URL - org-specific or default from config
  // A community's icons all come from /api/app-icon, which picks its icon, its
  // logo on a tile, or the platform's (session 11).
  const iconBaseUrl = orgBranding?.slug
    ? null
    : (config.public.defaultIconId
      ? `${config.public.directus.url}/assets/${config.public.defaultIconId}`
      : null);

  if (orgBranding?.slug) {
    icons.push(...communityManifestIcons(orgBranding.slug));
  } else if (iconBaseUrl) {
    // Dynamic icons from Directus (org-specific or default)
    iconSizes.forEach((size) => {
      icons.push({
        src: `${iconBaseUrl}?key=icon-${size}`,
        sizes: `${size}x${size}`,
        type: "image/png",
      });
    });
    // Maskable icon
    icons.push({
      src: `${iconBaseUrl}?key=icon-512`,
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    });
  } else {
    // Fallback to static icons only if no Directus icons configured
    iconSizes.forEach((size) => {
      icons.push({
        src: `/icon-${size}x${size}.png`,
        sizes: `${size}x${size}`,
        type: "image/png",
      });
    });
    icons.push({
      src: "/maskable-icon-512x512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    });
  }

  // Build manifest — the shape (id, start_url, shortcuts) lives in shared/pwa/manifest.
  const manifest = buildManifest({
    name: orgBranding?.name || defaults.name,
    shortName: orgBranding?.shortName || defaults.shortName,
    description: orgBranding?.description || defaults.description,
    backgroundColor: defaults.backgroundColor,
    themeColor: orgBranding?.themeColor || defaults.themeColor,
    icons,
    slug: orgBranding?.slug ?? null,
    pathScoped,
  });

  // Set proper content type
  setResponseHeader(event, "Content-Type", "application/manifest+json");

  return manifest;
});
