<script setup lang="ts">
import { assetImageUrl, orgMarkFileId } from "#core/shared/asset-url";
import { headerImageUrl } from "#core/shared/branding/header-image";
import { toast } from "vue-sonner";
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { appLabelForPath } from "#core/shared/nav/registry";
import { activePage } from "#core/shared/nav/shell";
import { managerChip } from "#core/shared/roles/hat-badge";
import { DURATION, prefersReducedMotion } from "#core/shared/motion";

const { user, logout } = useDirectusAuth();
const router = useRouter();
const route = useRoute();
const config = useRuntimeConfig();

// HOA Connect staff (App Admin, Platform Support) get a way into /ops.
const { isAppAdmin: isStaffAppAdmin, isPlatformSupport } = useRoles();
const canOpenOps = computed(() => isStaffAppAdmin.value || isPlatformSupport.value);

// The bar's height, for what sticks under it (the section capsule first). Before
// the await below: useChromeHeight registers lifecycle hooks.
const navEl = ref<HTMLElement | null>(null);
useChromeHeight(navEl, "--app-nav-h");

// The open app and page, for the page line's "app › page" on desktop (D2). Before
// the await below, with the other composables that read the route.
const navContext = useNavContext();
const { buildOrgPath } = useOrgNavigation();
const here = computed(() => {
  const lists = navContext.appPages.value;
  const slug = route.params.slug as string | undefined;
  const rel = slug ? route.path.replace(new RegExp(`^/${slug}`), "") || "/" : route.path;
  const at = activePage(lists, { path: route.path, query: route.query }, buildOrgPath);
  const list = lists.find((a) => a.app.id === at?.app);
  const page = list && [...list.ungrouped, ...list.groups.flatMap((g) => g.entries)].find((e) => e.id === at!.entry);
  // The community's root has no eyebrow; the crumb still names its app.
  const app = lists.length ? (appLabelForPath(rel, lists) ?? list?.app.label ?? null) : null;
  return { app, page: page?.label ?? app };
});

// Check if we're on an organization page (slug route)
const isOnOrgPage = computed(() => !!route.params.slug);
const { pageWide } = usePageWidth();

// A page this role cannot open redirected here: say so once (Session 12 fix #16).
useRoleDeniedNotice((message) => toast.info(message));


// Get active HOA for public org pages (when viewing /my-org)
const { activeHoa } = useActiveHoa();

// The marketing site's links are a visitor's. Signed in, a page outside any
// community (settings, billing, account) is still the app.
const isMainMarketingDomain = computed(
  () => !isOnOrgPage.value && !user.value
);

// On a verified custom domain (an org's own domain, e.g. 605lincolnroad.com) the
// account/profile page belongs to the shared HOA Connect app — opening it inline
// is confusing because it swaps in the app chrome. When on a custom domain we
// send "My profile" to the main app domain in a new tab, so it's unmistakably
// "your HOA Connect account" rather than part of the org's branded site.
// Host-derived (domain-detector.global): true only when the browser is actually
// on the org's own domain, not when the main app host serves a /{slug} route.
const onCustomDomainHost = useState<boolean>("isCustomDomain", () => false);
const isCustomDomain = computed(
  () => onCustomDomainHost.value && isOnOrgPage.value
);
const accountUrl = computed(() => `${config.public.appUrl}/account`);

// Get current organization, role, and member details for logged-in users
const {
  currentOrg,
  savedOrg,
  isAdmin,
  isMember,
  isBoardMember,
  boardTitleDisplay,
  memberType,
  representativeTitle,
} = user.value
  ? await useSelectedOrg()
  : {
      currentOrg: ref(null),
      savedOrg: ref(null),
      isAdmin: ref(false),
      isMember: ref(false),
      isBoardMember: ref(false),
      boardTitleDisplay: ref(null),
      memberType: ref(null),
      representativeTitle: ref(null),
    };

// Get current domain access - checks if user is admin/member of the org they're VIEWING
// This is critical for security: prevents showing admin UI to users who are admins
// of a different org than the one they're currently viewing
const {
  isAdminOfCurrentDomain,
  isMemberOfCurrentDomain,
  isBoardMemberOfCurrentDomain,
  isPropertyManagerOfCurrentDomain,
  hasManagerHat,
  currentDomainOrgId,
} = useCurrentDomainAccess();

// The switcher's manager chip ("Property Manager"), so the account menu names
// the same hat instead of falling through to "Member".
const membershipHats = useMembershipHats();
onMounted(() => membershipHats.load());


// The assistant opens from the avatar's menu (App/AccountMenu.vue, plan §2.4
// "One account menu"), and its waiting actions feed the avatar's badge.
// The assistant: staff only (admin / board / property manager). Its actions
// awaiting review count toward the badge.
const aiPendingCount = useAiPendingCount();
const spotlight = useSpotlight();

// ── The page line: iOS's large-title hand-off, at every width ──────────────
// At rest the bar's centre is the community's name alone: the large title
// under the bar already names the page, and its eyebrow the hub, so the bar
// said both twice ("Setup › Members"). Past 28px of scroll (back within 12px,
// Earnest's thresholds, useTitleCollapse) the name rolls up and out and the
// page's name rolls in, in the same cell, as a back-to-top button. Outside the
// workspace (no outlet) there is no large title to hand off, so the line stays
// away. Nor while the open app's floor strip shows (1024px up): its lit tab
// already names the page under the bar, so the bar keeps the community's name.
const { pageTitle, collapsed: titleCollapsed, hasOutlet, visible: hasPageTitle } = usePageTitle();
const pageLabel = computed(() => (hasPageTitle.value ? pageTitle.value.title : here.value.page) ?? null);
const { shown: floorStripShown } = useFloorStripShown();
const showChromeTitle = computed(
  () => hasOutlet.value && titleCollapsed.value && !!pageLabel.value && !floorStripShown.value
);

// ── The leading capsule: the org switcher, or a page's way back ────────────
// One glass capsule holds either, so its box never leaves the bar and nothing
// in the page moves when a back target arrives (it used to be a line above the
// large title, mounted after hydration, that pushed the page down ~28px). The
// target is the title's `backTo`, else a `<BackLink>`'s (usePageTitle). The
// face swaps by class, as the title does (HeaderOutlet): the old face leaves
// short on the exit curve, the new one springs in from 0.9, and the capsule's
// width follows the face it measures. The bar renders before the page on the
// server, so a cold load shows the switcher and swaps once, instantly, at
// hydration; after that every swap animates.
const backTarget = useBackTarget();
const shownBack = ref<{ to: string; label: string } | null>(null);
const leadPhase = ref<"idle" | "out" | "in">("idle");
let leadReady = false;
let leadTimers: ReturnType<typeof setTimeout>[] = [];
const clearLeadTimers = () => {
  leadTimers.forEach(clearTimeout);
  leadTimers = [];
};
onNuxtReady(() => {
  leadReady = true;
});
watch(
  backTarget,
  (next) => {
    const cur = shownBack.value;
    if (next?.to === cur?.to && next?.label === cur?.label) return;
    clearLeadTimers();
    // Same kind of face (a back to another back): the label changes in place.
    if (!import.meta.client || !leadReady || prefersReducedMotion() || !!next === !!cur) {
      shownBack.value = next;
      leadPhase.value = "idle";
      return;
    }
    leadPhase.value = "out";
    leadTimers.push(
      setTimeout(() => {
        shownBack.value = backTarget.value;
        leadPhase.value = "in";
        leadTimers.push(setTimeout(() => (leadPhase.value = "idle"), DURATION.panel));
      }, DURATION.fast)
    );
  },
  { immediate: true }
);
onBeforeUnmount(clearLeadTimers);

// The capsule's width is its face's: 40px round for the switcher or a bare
// chevron, wider for the labelled back (md up). Measured, so it can spring.
const leadFace = ref<HTMLElement | null>(null);
const leadWidth = ref<number | null>(null);
let leadObserver: ResizeObserver | null = null;
onMounted(() => {
  leadObserver = new ResizeObserver(() => {
    const w = leadFace.value?.offsetWidth ?? 0;
    leadWidth.value = w || null;
  });
  watch(
    leadFace,
    (el, old) => {
      if (old) leadObserver?.unobserve(old);
      if (el) leadObserver?.observe(el);
    },
    { immediate: true }
  );
});
onBeforeUnmount(() => leadObserver?.disconnect());
const leadStyle = computed(() =>
  shownBack.value && leadWidth.value ? { width: `max(var(--chrome-btn), ${leadWidth.value}px)` } : undefined
);
const scrollToTop = () => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
};
// "⌘K" on Apple platforms, "Ctrl K" elsewhere — the hint should name the key
// the user actually has. Client-only (navigator), so SSR renders the neutral form.
const spotlightShortcut = ref("Ctrl K");
onMounted(() => {
  if (isMacPlatform()) spotlightShortcut.value = "⌘K";
});
// Messages shows in the app pill to anyone invited into a channel here
// (useNavContext); this keeps that lookup fresh.
const { refresh: refreshChannelAccess } = useChannelAccess();
onMounted(refreshChannelAccess);
watch(() => route.params.slug, refreshChannelAccess);
// Persistent "view as member" preview — an admin previewing the resident view
// sees the member UI everywhere (not just the clean root).
const { isPreviewingMember } = useViewAs();

// AI assistant launcher visibility: staff (admin / board / PM) on an org page,
// not while previewing the member view, and someone the community lets use the
// assistant or its review queue. The panel itself further hides when AI isn't
// configured for the environment.
const { can: canUseAi, load: loadAiAccess } = useAiAccess();
const showAssistant = computed(
  () =>
    !!user.value &&
    (canUseAi("assistant") || canUseAi("notices")) &&
    isOnOrgPage.value &&
    !isPreviewingMember.value &&
    (isAdminOfCurrentDomain.value ||
      isBoardMemberOfCurrentDomain.value ||
      isPropertyManagerOfCurrentDomain.value)
);

// "Search or ask" wording: only with the Ask feature on (spec 6a); with only
// Notices on the avatar menu still lists the review queue, but search says "Search".
const showAsk = computed(() => showAssistant.value && canUseAi("assistant"));

// Keep the AI-review badge fresh for staff who can act on them.
const selectedOrgIdForAi = useScreenOrgId();
const aiBadge = useAiPendingBadge();
async function refreshAiPending() {
  const org = selectedOrgIdForAi.value;
  aiBadge.claim(org);
  await loadAiAccess();
  if (!canUseAi("notices")) aiBadge.put(org, 0);
  if (!showAssistant.value || !canUseAi("notices") || !org) return;
  try {
    const r = await $fetch<{ count: number }>("/api/ai/actions/pending-count", {
      query: { orgId: org },
    });
    aiBadge.put(org, r.count ?? 0);
  } catch {
    /* leave as-is */
  }
}
onMounted(refreshAiPending);
watch([showAssistant, selectedOrgIdForAi, () => canUseAi("notices")], refreshAiPending);

// Setup (the community's settings and admin pages) for an admin of the
// community being viewed: the avatar menu's way in (AccountMenuBody).
const setupPath = computed(() =>
  isOnOrgPage.value && isAdminOfCurrentDomain.value ? buildOrgPath("/admin/settings") : null
);

// Determine the appropriate user status badge for current context
const contextAwareStatusBadge = computed(() => {
  // On org context, use current domain membership info
  if (isOnOrgPage.value) {
    if (isAdminOfCurrentDomain.value) return "Admin";
    if (isBoardMemberOfCurrentDomain.value) return "Board Member";
    if (hasManagerHat.value) {
      const hats = membershipHats.forOrg(currentDomainOrgId.value);
      return (hats && managerChip(hats)) || "Manager";
    }
    // Say which kind, as the home chip does: an owner read "Member" here and "Owner" there.
    if (isMemberOfCurrentDomain.value) {
      if (representativeTitle.value) return representativeTitle.value;
      if (memberType.value === "owner") return "Owner";
      if (memberType.value === "tenant") return "Resident";
      return "Member";
    }
    // User is not a member of this org - don't show any badge
    return null;
  }

  // On main domain, use selected org info
  if (isAdmin.value) return "Admin";
  if (isBoardMember.value && boardTitleDisplay.value) {
    return boardTitleDisplay.value;
  }
  if (representativeTitle.value) return representativeTitle.value;
  if (memberType.value === "owner") return "Owner";
  if (memberType.value === "tenant") return "Resident";
  return null;
});

// The community's mark in the centre: its square icon first, then its logo, as
// the switcher draws it (OrgSelector). The public page's record first, then the
// signed-in user's community.
const orgLogoUrl = computed(() => {
  const fileId = orgMarkFileId(activeHoa.value) ?? orgMarkFileId(currentOrg.value?.organization?.settings);
  return fileId ? assetImageUrl(config.public.directus.url, fileId, "logo-wide") : null;
});

// The Header image set on Branding, drawn for light and for dark; the mark above
// when there is none, or it does not load. The community on screen's only.
const headerImage = computed(() => {
  const org = (activeHoa.value ?? currentOrg.value?.organization) as { slug?: string | null; settings?: unknown } | null | undefined;
  const file = (org?.settings as { header_image?: string | { id?: string | null } | null } | null | undefined)?.header_image;
  const id = typeof file === "string" ? file : file?.id;
  return org?.slug && id ? { id, light: headerImageUrl(org.slug, "light", id), dark: headerImageUrl(org.slug, "dark", id) } : null;
});
const headerImageFailed = ref<string | null>(null);

// Get organization name - prefer activeHoa for public pages
const orgName = computed(() => {
  if (activeHoa.value?.name) return activeHoa.value.name;
  return currentOrg.value?.organization?.name || null;
});

// Determine if we should show org branding (on org page, but NOT on main marketing domain even if logged in)
const showOrgBranding = computed(
  () => isOnOrgPage.value
);

const handleLogout = async () => {
  try {
    await logout();
    toast.success("Logged out successfully");
    router.push("/");
  } catch {
    toast.error("Failed to logout");
  }
};

// Legacy userStatusBadge - kept for backwards compatibility but prefer contextAwareStatusBadge
const userStatusBadge = computed(() => {
  // Use context-aware badge which properly checks current domain membership
  return contextAwareStatusBadge.value;
});

// Marketing nav items (for main domain)
const marketingNavItems = [
  { label: "Features", path: "/#features" },
  { label: "Pricing", path: "/#plans" },
];

// User avatar URL - show Directus avatar if available
const userAvatarUrl = computed(() => {
  if (user.value?.avatar) {
    return assetImageUrl(config.public.directus.url, user.value.avatar, "thumb-sm");
  }
  return null;
});

</script>

<template>
  <nav
    ref="navEl"
    class="app-nav lg-edge sticky top-0 z-40"
    aria-label="Header"
    data-app-nav
  >
    <!-- The bar's padding sits outside this row, a page's inside its own
         container (PageContainer: max-w-6xl/7xl with px-6), so the row is the
         page width less that padding: the avatar lines up with the content's
         right edge, the community mark with its left. -->
    <div
      class="app-nav__inner w-full mx-auto"
      :class="isMainMarketingDomain ? 'max-w-7xl' : pageWide ? 'max-w-[calc(80rem-3rem)]' : 'max-w-[calc(72rem-3rem)]'"
    >
      <!-- `1fr auto 1fr` at every width (Earnest's .apps-shell__chrome). The
           centre is capped to what the wider side leaves (--nav-side), so it
           truncates without ever moving off the bar's midpoint. -->
      <div
        class="app-nav__grid"
        :class="{
          'app-nav__grid--off': !!user && !isOnOrgPage,
          'app-nav__grid--guest': !user,
          'app-nav__grid--marketing': isMainMarketingDomain,
        }"
      >
        <!-- Left: the community's round mark, at every width and on every
             signed-in page: it is the way to switch, and the way back. -->
        <div
          v-if="user"
          class="col-start-1 row-start-1 justify-self-start flex min-w-0 items-center gap-2"
        >
          <AppGlassCapsule
            v-if="shownBack || currentOrg || savedOrg"
            class="app-nav__lead"
            :class="{ 'app-nav__lead--back': shownBack }"
            :style="leadStyle"
            data-nav-lead
          >
            <span
              ref="leadFace"
              class="app-nav__lead-face"
              :class="`is-${leadPhase}`"
            >
              <TooltipProvider v-if="shownBack" :delay-duration="300">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <NuxtLink
                      :to="shownBack.to"
                      class="app-nav__back"
                      :aria-label="`Back to ${shownBack.label}`"
                      data-nav-back
                    >
                      <Icon name="lucide:chevron-left" class="app-nav__back-icon" aria-hidden="true" />
                      <span class="app-nav__back-label">{{ shownBack.label }}</span>
                    </NuxtLink>
                  </TooltipTrigger>
                  <AppTooltipContent side="bottom" :side-offset="6" class="app-nav__back-tip z-[70]">
                    {{ shownBack.label }}
                  </AppTooltipContent>
                </Tooltip>
              </TooltipProvider>
              <OrgSelector v-else />
            </span>
          </AppGlassCapsule>
        </div>

        <!-- Marketing links, for a visitor only -->
        <div v-if="isMainMarketingDomain" class="col-start-1 row-start-1 justify-self-start hidden md:flex gap-6">
          <a
            v-for="item in marketingNavItems"
            :key="item.path"
            :href="item.path"
            class="t-text-secondary hover:t-text transition uppercase text-xs tracking-wider"
          >
            {{ item.label }}
          </a>
        </div>

        <!-- The centre: the community's name (or logo), which hands over to the
             page title once the large title is under the bar. The two share one
             cell and roll, at every width. -->
        <div
          class="app-nav__centre col-start-2 row-start-1 justify-self-center"
          :class="{ 'app-nav__centre--title': showChromeTitle }"
          data-app-nav-centre
        >
        <NuxtLink
          :to="isOnOrgPage ? `/${route.params.slug}` : user ? '/dashboard' : '/'"
          class="app-nav__brand flex min-w-0 max-w-full items-center justify-center hover:opacity-80 transition"
          data-app-nav-brand
        >
          <template v-if="showOrgBranding && headerImage && headerImageFailed !== headerImage.id">
            <img
              v-for="ground in (['light', 'dark'] as const)"
              :key="ground"
              :src="headerImage[ground]"
              :alt="orgName || 'Organization logo'"
              :class="ground === 'light' ? 'dark:hidden' : 'hidden dark:block'"
              class="h-9 w-auto max-w-[9rem] object-contain sm:h-12 sm:max-w-[280px]"
              data-testid="nav-header-image"
              @error="headerImageFailed = headerImage.id"
            />
          </template>
          <!-- Show org logo when on org page or logged in with org logo -->
          <template v-else-if="showOrgBranding && orgLogoUrl">
            <!-- object-contain + a height bound: square logos render at the
                 height, wide ones up to the width cap, without distortion. One
                 size always: the page line takes the logo's cell, not room
                 beside it, so nothing resizes on scroll. -->
            <img
              :src="orgLogoUrl"
              :alt="orgName || 'Organization logo'"
              class="h-9 w-auto max-w-[9rem] object-contain sm:h-12 sm:max-w-[280px]"
            />
          </template>
          <!-- Show org name when on org page or logged in but no logo -->
          <template v-else-if="showOrgBranding && orgName">
            <span
              class="app-nav__org block max-w-full truncate text-xs font-semibold uppercase t-text sm:text-sm"
              >{{ orgName }}</span
            >
          </template>
          <!-- Default brand for main home page -->
          <template v-else>
            <span class="text-xl font-semibold uppercase tracking-extra-wide t-text"
              ><span class="font-light">HOA</span>Connect</span
            >
          </template>
        </NuxtLink>
        <!-- The page. Hidden (visibility, so the cell keeps its size) until the
             large title has scrolled under the bar; then a tap returns to the
             top, as a status-bar tap does on iOS. Until then, not a tab stop. -->
        <button
          v-if="showOrgBranding && pageLabel"
          type="button"
          class="app-nav__page text-xs"
          :tabindex="showChromeTitle ? undefined : -1"
          :aria-hidden="showChromeTitle ? undefined : 'true'"
          :aria-label="showChromeTitle ? `${pageLabel}, back to top` : undefined"
          data-chrome-title
          @click="scrollToTop"
        >
          {{ pageLabel }}
        </button>
        </div>

        <!-- Right: +, Search and the avatar, three circles on one gap. The
             avatar carries notifications and the assistant in one menu with one
             badge (plan §2.4, "One account menu"). -->
        <div v-if="user" class="col-start-3 row-start-1 justify-self-end flex items-center gap-2">
          <!-- "+": the create verbs this viewer may run here (useCreateVerbs).
               Renders nothing for members. -->
          <ClientOnly>
            <div v-if="isOnOrgPage" class="flex">
              <AppCreateMenu />
            </div>
          </ClientOnly>

          <!-- Spotlight (⌘K) — search records, jump anywhere in the workspace, or
               (for the assistant's audience) ask it a question. It only opens a
               dialog, so it is a glyph at every width, never a field; the
               shortcut is in its tooltip where there is a pointer to show it. -->
          <TooltipProvider v-if="isOnOrgPage" :delay-duration="300">
            <Tooltip>
              <AppGlassCapsule>
              <TooltipTrigger as-child>
                <button
                  type="button"
                  class="inline-grid place-items-center header-pill app-nav__search"
                  :aria-label="showAsk ? 'Search or ask the assistant' : 'Search'"
                  aria-keyshortcuts="Meta+K Control+K"
                  data-spotlight-trigger
                  @click="spotlight.open()"
                >
                  <Icon name="i-lucide-search" class="size-5" />
                </button>
              </TooltipTrigger>
              </AppGlassCapsule>
              <AppTooltipContent side="bottom" :side-offset="6" class="app-nav__search-tip z-[70]">
                {{ showAsk ? "Search or ask" : "Search" }}
                <kbd class="app-nav__kbd text-xs [@media(pointer:coarse)]:hidden">{{ spotlightShortcut }}</kbd>
              </AppTooltipContent>
            </Tooltip>
          </TooltipProvider>

          <ClientOnly>
            <AppAccountMenu
              :user="user"
              :avatar-url="userAvatarUrl"
              :status-badge="userStatusBadge"
              :is-on-org-page="isOnOrgPage"
              :is-custom-domain="isCustomDomain"
              :account-url="accountUrl"
              :can-open-ops="canOpenOps"
              :setup-path="setupPath"
              :show-notifications="isOnOrgPage"
              :show-assistant="showAssistant"
              :assistant-pending="aiPendingCount"
              @logout="handleLogout"
            />
          </ClientOnly>
        </div>

        <!-- Public User Menu -->
        <div v-else class="col-start-3 row-start-1 justify-self-end flex items-center gap-3 sm:gap-4">
          <NuxtLink
            to="/auth/login"
            class="t-text-secondary hover:t-text uppercase text-xs tracking-wider"
          >
            Login
          </NuxtLink>
          <!-- Hide Get Started on org pages -->
          <AppButton
            v-if="!isOnOrgPage"
            as-child
            class="uppercase font-body tracking-widest text-xs"
          >
            <NuxtLink to="/setup"> Get Started </NuxtLink>
          </AppButton>
        </div>
      </div>

      <!-- Mobile Nav (Marketing) - Show on main marketing domain (even if logged in) -->
      <div v-if="isMainMarketingDomain" class="md:hidden flex gap-4 pb-1">
        <a
          v-for="item in marketingNavItems"
          :key="item.path"
          :href="item.path"
          class="flex-1 text-center py-2 text-sm hover:t-bg-subtle rounded"
        >
          {{ item.label }}
        </a>
      </div>

    </div>
  </nav>
</template>

<style scoped>
/* Earnest's chrome at every width: a 56px band under the status bar, running
   edge to edge under a side notch, its content inside a 0.75 / 1 / 1.5rem
   gutter (useChromeHeight measures it into --app-nav-h).
   `--chrome-btn` / `--chrome-face` are the chrome contract: the org switcher,
   "+", search and the avatar share a 40px glass capsule (36 on a phone) with a 32px face
   inside it (OrgSelector, App/CreateMenu, App/AccountMenu read them). */
.app-nav {
  --chrome-btn: 40px;
  --chrome-face: 32px;
  min-height: calc(56px + var(--safe-top));
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding-top: var(--safe-top);
  padding-left: calc(0.75rem + var(--safe-left));
  padding-right: calc(0.75rem + var(--safe-right) + var(--inspector-pad, 0px));
}
@media (min-width: 640px) {
  .app-nav {
    padding-left: calc(1rem + var(--safe-left));
    padding-right: calc(1rem + var(--safe-right) + var(--inspector-pad, 0px));
  }
}
@media (min-width: 1024px) {
  .app-nav {
    padding-left: calc(1.5rem + var(--safe-left));
    padding-right: calc(1.5rem + var(--safe-right) + var(--inspector-pad, 0px));
  }
}
/* A docked inspector (≥1280, App/SlideOverStack.vue) sets --inspector-pad on
   <html>; the bar keeps running edge to edge under it, its content steps in. */
@media (prefers-reduced-motion: no-preference) {
  .app-nav {
    transition: padding-right 400ms var(--spring);
  }
}

/* The grid, and the room each side needs (--nav-side, the wider of the two):
   two controls, or three where "+" shows. The centre is capped at what is left
   once both sides are given that room, which keeps the side tracks equal. */
.app-nav__inner {
  container-type: inline-size;
}
.app-nav__grid {
  --nav-gap: 0.25rem;
  --nav-side: calc(2 * var(--chrome-btn) + 0.5rem);
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  column-gap: var(--nav-gap);
}
.app-nav__grid:has([data-create-menu]) {
  --nav-side: calc(3 * var(--chrome-btn) + 1rem);
}
/* A labelled back capsule (md up) needs more of the left side than the
   switcher it replaced; the sides stay equal, so the centre gives way. */
@media (min-width: 768px) {
  .app-nav__grid:has(.app-nav__lead--back) {
    --nav-side: 12rem;
  }
}
.app-nav__grid--off {
  --nav-side: var(--chrome-btn);
}
.app-nav__grid--guest {
  --nav-side: 3.5rem;
}
@media (min-width: 640px) {
  .app-nav__grid {
    --nav-gap: 1rem;
  }
}
/* Marketing links take the left cell from md. */
@media (min-width: 768px) {
  .app-nav__grid--guest.app-nav__grid--marketing {
    --nav-side: 13rem;
  }
}
/* A visitor's phone has Login and Get Started on the right and nothing on the
   left: no room to centre a brand between them. */
@media (max-width: 767.98px) {
  .app-nav__grid--guest.app-nav__grid--marketing {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
  .app-nav__grid--guest.app-nav__grid--marketing .app-nav__centre {
    grid-column: 1 / 3;
    justify-self: start;
    max-width: 100%;
  }
}

/* The floating bar (plan P8): no full-width pane. The wordmark sits on the
   scroll-edge fade (`.lg-edge`, earnest-ui.css); search, "+" and the avatar are
   regular-glass capsules (App/GlassCapsule.vue). The nav keeps its height in
   the flow, so --app-nav-h still clears sticky headers. */

/* The centre: the name over the page line, one column that truncates inside
   its cap, so neither line can run under the controls. */
.app-nav__centre {
  min-width: 0;
  max-width: min(36rem, calc(100cqw - 2 * var(--nav-side) - 2 * var(--nav-gap)));
  line-height: 1.25;
}
.app-nav__org {
  letter-spacing: 0.12em;
}
@media (min-width: 640px) {
  .app-nav__org {
    letter-spacing: 0.2em;
  }
}
/* The centre is one cell: the name and the page line sit on top of each other
   and hand over in turn (iOS's large title hand-over), never cross-fade: the
   line leaving goes in --motion-fast, and the line arriving waits that long
   before it starts. A cross-fade left both half-drawn on top of each other for
   a moment (8.3). Each rule's transition is the one used on the way INTO that
   state. */
.app-nav__centre {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  align-items: center;
}
.app-nav__centre > * {
  grid-area: 1 / 1;
}
.app-nav__page {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.25rem;
  color: var(--theme-text-primary);
  background: transparent;
  border: 0;
  padding: 0 0.25rem;
  border-radius: var(--shape-pill);
  cursor: pointer;
}
/* @handover — tests/components/nav-title-handover.test.ts reads from here. */
/* The name arrives (scrolled back to the top): after the page line has left. */
.app-nav__brand {
  transition:
    opacity var(--motion-base, 240ms) ease var(--motion-fast, 160ms),
    translate var(--motion-base, 240ms) ease var(--motion-fast, 160ms),
    visibility 0s linear var(--motion-fast, 160ms);
}
/* The page line leaves: at once, and fast. */
.app-nav__page {
  opacity: 0;
  visibility: hidden;
  translate: 0 0.5rem;
  transition:
    opacity var(--motion-fast, 160ms) ease,
    translate var(--motion-fast, 160ms) ease,
    visibility 0s linear var(--motion-fast, 160ms);
}
/* The page line arrives: after the name has left. */
.app-nav__centre--title .app-nav__page {
  opacity: 1;
  visibility: visible;
  translate: 0 0;
  transition:
    opacity var(--motion-base, 240ms) ease var(--motion-fast, 160ms),
    translate var(--motion-base, 240ms) ease var(--motion-fast, 160ms),
    visibility 0s linear var(--motion-fast, 160ms);
}
/* The name leaves: at once, and fast. */
.app-nav__centre--title .app-nav__brand {
  opacity: 0;
  visibility: hidden;
  translate: 0 -0.5rem;
  transition:
    opacity var(--motion-fast, 160ms) ease,
    translate var(--motion-fast, 160ms) ease,
    visibility 0s linear var(--motion-fast, 160ms);
}
/* @handover-end */
@media (max-width: 639.98px) {
  /* A phone keeps the capsules a touch smaller, so the name between them keeps
     its room (--nav-side is three of them); the hit area stays --target-min. */
  .app-nav {
    --chrome-btn: 36px;
    --chrome-face: 30px;
  }
}
.app-nav__page:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: 1px;
}
@media (prefers-reduced-motion: reduce) {
  .app-nav__brand,
  .app-nav__page {
    transition: none;
    translate: 0 0;
  }
  .app-nav__centre--title .app-nav__brand {
    translate: 0 0;
  }
}

/* The leading capsule. The glass is the box; its width springs to the face's.
   The face is the one thing that swaps (see the script). */
.app-nav__lead.app-glass-capsule {
  justify-content: start;
  max-width: 100%;
}
/* Clipped only while it holds the back, so the label never pokes past the
   glass mid-spring; the switcher's focus ring sits outside its face. */
.app-nav__lead--back.app-glass-capsule {
  overflow: hidden;
}
.app-nav__lead-face {
  display: inline-flex;
  align-items: center;
  width: max-content;
  min-width: var(--chrome-btn);
  justify-content: center;
}
@media (prefers-reduced-motion: no-preference) {
  .app-nav__lead.app-glass-capsule {
    transition: width var(--motion-panel, 460ms) var(--spring);
  }
}
.app-nav__back {
  display: inline-flex;
  align-items: center;
  gap: 0.125rem;
  height: var(--chrome-btn);
  min-width: var(--chrome-btn);
  justify-content: center;
  border-radius: 999px;
  color: var(--theme-text-primary);
  font-size: 0.875rem;
  font-weight: 500;
}
.app-nav__back:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px var(--theme-accent-primary);
}
.app-nav__back-icon {
  flex: none;
  width: 1.375rem;
  height: 1.375rem;
}
/* Below md the label is the tooltip's; from md it sits in the capsule. */
.app-nav__back-label {
  display: none;
}
@media (min-width: 768px) {
  .app-nav__back {
    padding: 0 0.875rem 0 0.375rem;
  }
  .app-nav__back-label {
    display: block;
    max-width: 9rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .app-nav__back-tip {
    display: none;
  }
}
/* The swap: out short on the exit curve, in on the spring from 0.9. */
.app-nav__lead-face.is-out {
  opacity: 0;
  transform: scale(0.9);
  transition:
    opacity var(--motion-fast, 160ms) var(--ease-exit),
    transform var(--motion-fast, 160ms) var(--ease-exit);
}
.app-nav__lead-face.is-in {
  animation: app-nav-lead-in var(--motion-panel, 460ms) var(--spring);
}
@keyframes app-nav-lead-in {
  from {
    opacity: 0;
    transform: scale(0.9);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .app-nav__lead-face.is-out {
    transition: none;
  }
  .app-nav__lead-face.is-in {
    animation: none;
  }
}

/* Search is Earnest's chrome glyph: no fill, no rim, in the shared
   --chrome-btn box, so it stays quieter than the avatar. The header pill's
   ::after keeps the --target-min hit area (44px to a finger). */
.header-pill.app-nav__search {
  width: var(--chrome-btn);
  height: var(--chrome-btn);
  background: transparent;
  box-shadow: none;
}
.header-pill.app-nav__search:hover {
  color: var(--theme-text-primary);
  background: transparent;
  box-shadow: none;
}
.header-pill.app-nav__search:focus-visible {
  box-shadow: 0 0 0 2px var(--theme-accent-primary);
}
.app-nav__kbd {
  margin-left: 0.5rem;
  padding: 0.0625rem 0.375rem;
  border-radius: 0.375rem;
  background: var(--theme-bg-secondary);
  color: var(--theme-text-tertiary);
  font-family: inherit;
  font-weight: 600;
}
</style>
