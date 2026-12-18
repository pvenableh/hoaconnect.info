// The links a public site offers: the landing, the board when the landing shows
// it, the community's public pages on the site menu, and the way in. Never a
// link into a member page (docs/plan-public-site-residents.md §2).
import { normalizeLandingConfig, enabledLandingBlocks } from "../utils/landing";

export interface PublicSiteLink {
  label: string;
  to: string;
}

export function publicSiteLinks(
  org: any,
  slug: string,
  viewer: { signedIn?: boolean; member?: boolean } | null = null
): PublicSiteLink[] {
  const out: PublicSiteLink[] = [{ label: "Home", to: `/${slug}` }];

  const cfg = normalizeLandingConfig(org?.settings?.landing);
  const boardOn =
    org?.show_board !== false && enabledLandingBlocks(cfg).some((b: { type: string }) => b.type === "board");
  if (boardOn) out.push({ label: "Board", to: `/${slug}/board` });

  const menu: unknown = org?.page_menu;
  if (Array.isArray(menu)) {
    for (const p of menu as Array<{ slug?: unknown; title?: unknown }>) {
      if (typeof p?.slug !== "string" || !p.slug) continue;
      out.push({ label: typeof p.title === "string" && p.title ? p.title : p.slug, to: `/${slug}/p/${p.slug}` });
    }
  }

  if (!viewer?.signedIn) out.push({ label: "Login", to: "/auth/login" });
  else if (viewer.member) out.push({ label: "My portal", to: "/dashboard" });
  else out.push({ label: "Request access", to: `/${slug}/request-join` });
  return out;
}
