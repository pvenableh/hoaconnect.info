/**
 * A community's own sitemap, as its custom domain serves it
 * (plan-apple-platform-direction, session 13).
 *
 * The SEO tab in Settings → Organization saves `settings.seo.sitemap`
 * ({ change_frequency, priority }) and `settings.seo.no_index`; this is where
 * they are read. On its own domain a community's only public page is its landing
 * at `/`: every other route under the slug is behind sign-in (projects, feed,
 * documents…) or is a sign-in form (signup, request-join, accept-invite), and a
 * search engine has no business listing either.
 *
 * `no_index` means "keep me out of search": the sitemap lists nothing, the same
 * thing the landing's `robots` meta already says.
 */

export const SITEMAP_CHANGE_FREQUENCIES = ["always", "hourly", "daily", "weekly", "monthly", "yearly", "never"] as const;
export type SitemapChangeFrequency = (typeof SITEMAP_CHANGE_FREQUENCIES)[number];

export const DEFAULT_CHANGE_FREQUENCY: SitemapChangeFrequency = "weekly";
export const DEFAULT_PRIORITY = 0.5;

export interface CommunitySitemapSeo {
  no_index?: boolean | null;
  sitemap?: {
    change_frequency?: string | null;
    priority?: string | number | null;
  } | null;
}

export interface CommunitySitemapEntry {
  loc: string;
  changefreq: SitemapChangeFrequency;
  priority: number;
}

/** The SEO tab's priority (saved as a string, "0.0"–"1.0"), or the default when blank or out of range. */
export function sitemapPriority(value: unknown): number {
  if (value === null || value === undefined || value === "") return DEFAULT_PRIORITY;
  const n = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (!Number.isFinite(n) || n < 0 || n > 1) return DEFAULT_PRIORITY;
  return Math.round(n * 10) / 10;
}

export function sitemapChangeFrequency(value: unknown): SitemapChangeFrequency {
  return SITEMAP_CHANGE_FREQUENCIES.includes(value as SitemapChangeFrequency)
    ? (value as SitemapChangeFrequency)
    : DEFAULT_CHANGE_FREQUENCY;
}

/** The URLs a community's own domain lists: its landing, or nothing when it asked not to be indexed. */
export function communitySitemapEntries(seo: CommunitySitemapSeo | null | undefined): CommunitySitemapEntry[] {
  if (seo?.no_index) return [];
  return [
    {
      loc: "/",
      changefreq: sitemapChangeFrequency(seo?.sitemap?.change_frequency),
      priority: sitemapPriority(seo?.sitemap?.priority),
    },
  ];
}
