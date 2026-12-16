/**
 * A community's social media pages (`block_settings.social_links`): what may be
 * typed, what is stored, and the links an email draws. Pure.
 *
 * Every stored link is that site's own https address, checked on the way in and
 * again on the way out, so an icon never leads anywhere but the site it shows.
 */
export const SOCIAL_SITES = [
  { key: "facebook", label: "Facebook", hosts: ["facebook.com", "fb.com"], at: "https://www.facebook.com/", placeholder: "facebook.com/yourbuilding" },
  { key: "instagram", label: "Instagram", hosts: ["instagram.com"], at: "https://www.instagram.com/", placeholder: "@yourbuilding" },
  { key: "x", label: "X", hosts: ["x.com", "twitter.com"], at: "https://x.com/", placeholder: "@yourbuilding" },
  { key: "linkedin", label: "LinkedIn", hosts: ["linkedin.com"], at: null, placeholder: "linkedin.com/company/yourbuilding" },
  { key: "youtube", label: "YouTube", hosts: ["youtube.com", "youtu.be"], at: "https://www.youtube.com/@", placeholder: "@yourbuilding" },
] as const;

export type SocialKey = (typeof SOCIAL_SITES)[number]["key"];
export type SocialLinks = Partial<Record<SocialKey, string>>;

const site = (key: SocialKey) => SOCIAL_SITES.find((s) => s.key === key)!;

/** The address to store for what was typed: a full address, one without https://, or an @name. Null when it is not that site's page. */
export function socialUrl(key: SocialKey, typed: unknown): string | null {
  const text = typeof typed === "string" ? typed.trim() : "";
  if (!text || text.length > 300) return null;
  const { hosts, at } = site(key);
  const name = /^@([\w.-]{1,60})$/.exec(text)?.[1];
  if (name) return at ? `${at}${name}` : null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  if (!hosts.some((h) => host === h || host.endsWith(`.${h}`)) || url.pathname === "/") return null;
  url.protocol = "https:";
  url.hash = "";
  return url.toString();
}

/** The stored value read safely: only known sites, only their own addresses. */
export function readSocialLinks(stored: unknown): SocialLinks {
  const from = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const out: SocialLinks = {};
  for (const { key } of SOCIAL_SITES) {
    const url = socialUrl(key, from[key]);
    if (url) out[key] = url;
  }
  return out;
}

/** What to store for the typed values, or the sites whose value is not one of their pages. */
export function socialLinksToStore(typed: Partial<Record<SocialKey, string>>): { links: SocialLinks | null; wrong: SocialKey[] } {
  const links = readSocialLinks(typed);
  const wrong = SOCIAL_SITES.map((s) => s.key).filter((k) => typed[k]?.trim() && !links[k]);
  return { links: Object.keys(links).length ? links : null, wrong };
}

export interface EmailSocialLink {
  iconUrl: string;
  label: string;
  href: string;
}

/** The icons an email draws, in the list's order (PNGs from scripts/build-email-icons.ts). */
export function emailSocialLinks(stored: unknown, appUrl: string): EmailSocialLink[] {
  const base = appUrl.replace(/\/+$/, "");
  if (!base) return [];
  const links = readSocialLinks(stored);
  return SOCIAL_SITES.filter((s) => links[s.key]).map((s) => ({ iconUrl: `${base}/images/email/${s.key}.png`, label: s.label, href: links[s.key]! }));
}
