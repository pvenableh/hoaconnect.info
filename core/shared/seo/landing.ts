/**
 * A community's public landing, as search engines and share cards see it
 * (plan-apple-platform-direction, session 12).
 *
 * The SEO tab in Settings → Organization saves `settings.seo`; this is where it
 * is read. Each field falls back to the branding the community already has, so a
 * community that never opens the SEO tab still gets its own title, description
 * and image, never the platform's.
 *
 * The title stands alone (the landing turns the site's title template off): on
 * its own domain the community's name is the whole title, with no
 * "| HOA Connect - Premier Property Management App" after it.
 */

type FileRef = string | { id?: string | null } | null | undefined;

export interface LandingSeoOrg {
  name?: string | null;
  logo?: FileRef;
  settings?: {
    title?: string | null;
    description?: string | null;
    logo?: FileRef;
    seo?: {
      title?: string | null;
      meta_description?: string | null;
      og_image?: FileRef;
      no_index?: boolean | null;
      no_follow?: boolean | null;
    } | null;
  } | null;
}

export interface LandingSeo {
  title: string;
  description: string;
  ogTitle: string;
  ogImage: string;
  /** Null: the site's default robots rule stands. */
  robots: string | null;
}

const fileId = (f: FileRef): string | null => (typeof f === "string" ? f || null : f?.id || null);
const text = (...vals: Array<string | null | undefined>) => vals.map((v) => v?.trim()).find(Boolean) || "";

export const LANDING_FALLBACK_DESCRIPTION = "HOA Community Portal";
export const PLATFORM_OG_IMAGE = "/og-image.jpg";

export function landingSeo(org: LandingSeoOrg | null | undefined, directusUrl: string): LandingSeo | null {
  if (!org) return null;
  const s = org.settings ?? null;
  const seo = s?.seo ?? null;
  const name = text(org.name, s?.title) || "HOA Connect";
  const title = text(seo?.title, s?.title, org.name) || name;
  const description = text(seo?.meta_description, s?.description) || LANDING_FALLBACK_DESCRIPTION;

  // A chosen share image is cropped to the card; a logo is fitted, so it is not cut.
  const og = fileId(seo?.og_image);
  const logo = fileId(s?.logo) || fileId(org.logo);
  const ogImage = og
    ? `${directusUrl}/assets/${og}?width=1200&height=630&fit=cover&format=jpg`
    : logo
      ? `${directusUrl}/assets/${logo}?width=1200&height=630&fit=contain&background=ffffff&format=jpg`
      : PLATFORM_OG_IMAGE;

  const directives = [seo?.no_index ? "noindex" : null, seo?.no_follow ? "nofollow" : null].filter(Boolean);
  return {
    title,
    description,
    ogTitle: title,
    ogImage,
    robots: directives.length ? directives.join(", ") : null,
  };
}
