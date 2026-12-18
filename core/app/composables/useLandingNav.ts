/**
 * Shared nav model for the public landing.
 *
 * One source of truth consumed by the theme-specific nav surfaces:
 *   • LandingDock   — modern iOS dock (all viewports)
 *   • LandingDrawer — classic/luxury dark-glass slide-in side menu (all viewports)
 *
 * The model: public "explore" anchors, Resident/Member
 * wording from shared/utils/terminology, and the login/request-access/create-account
 * actions. Inputs accept refs OR getters (toValue), so callers can pass either.
 *
 * The community's own public pages on the site menu (docs/spec-pages.md,
 * "Nav" › public_menu) follow the landing's sections: /api/hoa/find answers
 * them as `page_menu`. Off the landing's own address (on a public page), the
 * section anchors point back to the landing.
 */
import type { MaybeRefOrGetter } from "vue";
import { orgMemberNoun } from "#core/shared/utils/terminology";
import { normalizeLandingConfig, enabledLandingBlocks } from "#core/shared/utils/landing";

export interface LandingNavLink {
  label: string;
  /** Lucide icon name; empty when the admin chose no icon for a content section. */
  icon?: string;
  to?: string;
  href?: string;
}

export interface LandingNavAction {
  label: string;
  icon: string;
  to?: string;
  href?: string;
}

export interface UseLandingNavOptions {
  organization: MaybeRefOrGetter<any>;
  slug: MaybeRefOrGetter<string>;
  user?: MaybeRefOrGetter<any>;
  hasAmenities?: MaybeRefOrGetter<boolean | undefined>;
  hasListings?: MaybeRefOrGetter<boolean | undefined>;
  hasFaq?: MaybeRefOrGetter<boolean | undefined>;
}

export function useLandingNav(opts: UseLandingNavOptions) {
  const route = useRoute();
  const organization = computed(() => toValue(opts.organization));
  const slug = computed(() => toValue(opts.slug));
  const user = computed(() => toValue(opts.user));
  const isSignedIn = computed(() => !!user.value);
  const memberNoun = computed(() => orgMemberNoun(organization.value?.type));

  // Public landing anchors — built FROM the admin's ordered block list so the
  // nav mirrors the page (including custom content sections). Each built-in
  // anchor only shows when its data is present; content anchors need a label.
  const landingCfg = computed(() => normalizeLandingConfig(organization.value?.settings?.landing));
  const amenitiesPresent = computed(
    () =>
      (Array.isArray(organization.value?.amenities) && organization.value.amenities.length > 0) ||
      !!toValue(opts.hasAmenities)
  );
  // On the landing itself (/[slug], or a custom domain's root) an anchor
  // scrolls; anywhere else (a public page) it goes back to the landing first.
  const onLanding = computed(() => {
    const path = route.path.replace(/\/$/, "") || "/";
    return path === "/" || path === `/${slug.value}`;
  });
  const anchor = (hash: string): Pick<LandingNavLink, "href" | "to"> =>
    onLanding.value ? { href: hash } : { to: hash === "#top" ? `/${slug.value}` : `/${slug.value}${hash}` };
  const exploreLinks = computed<LandingNavLink[]>(() => {
    const out: LandingNavLink[] = [{ label: "Home", icon: "lucide:home", ...anchor("#top") }];
    for (const b of enabledLandingBlocks(landingCfg.value)) {
      if (b.type === "amenities" && amenitiesPresent.value)
        out.push({ label: "Amenities", icon: "lucide:gem", ...anchor("#amenities") });
      else if (b.type === "listings" && landingCfg.value.listings.length)
        out.push({ label: "Listings", icon: "lucide:home", ...anchor("#listings") });
      else if (b.type === "faq" && landingCfg.value.faq.length)
        out.push({ label: "FAQ", icon: "lucide:circle-help", ...anchor("#faq") });
      else if (b.type === "board" && organization.value?.show_board !== false)
        out.push({ label: "Board", icon: "lucide:users", to: `/${slug.value}/board` });
      else if (b.type === "contact")
        out.push({ label: "Contact", icon: "lucide:mail", ...anchor("#contact") });
      else if (b.type === "content" && (b.title || b.category) && b.show_in_menu !== false)
        out.push({ label: (b.category || b.title) as string, icon: b.menu_icon || "lucide:layers", ...anchor(`#${b.id}`) });
    }
    // The community's public pages on the site menu, after its sections.
    const menu: unknown = organization.value?.page_menu;
    if (Array.isArray(menu)) {
      for (const p of menu as Array<{ slug?: unknown; title?: unknown; icon?: unknown }>) {
        if (typeof p?.slug !== "string" || !p.slug) continue;
        out.push({
          label: typeof p.title === "string" && p.title ? p.title : p.slug,
          icon: `lucide:${typeof p.icon === "string" && p.icon ? p.icon : "file-text"}`,
          to: `/${slug.value}/p/${p.slug}`,
        });
      }
    }
    return out;
  });

  // Primary CTA: signed-in → portal/dashboard; else → login.
  const primaryAction = computed<LandingNavAction>(() =>
    isSignedIn.value
      ? { label: `${memberNoun.value.singular} portal`, icon: "lucide:layout-dashboard", href: "/dashboard" }
      : { label: `${memberNoun.value.singular} login`, icon: "lucide:log-in", href: "/auth/login" }
  );

  // Secondary CTAs, only for logged-out visitors.
  const accessActions = computed<LandingNavAction[]>(() =>
    isSignedIn.value
      ? []
      : [
          { label: "Request access", icon: "lucide:key-round", to: `/${slug.value}/request-join` },
          { label: "Create account", icon: "lucide:user-plus", to: `/${slug.value}/signup` },
        ]
  );

  return {
    organization,
    slug,
    user,
    isSignedIn,
    memberNoun,
    exploreLinks,
    primaryAction,
    accessActions,
  };
}
