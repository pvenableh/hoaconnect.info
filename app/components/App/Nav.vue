<script setup lang="ts">
import { assetImageUrl, orgMarkFileId } from "#core/shared/asset-url";
import { toast } from "vue-sonner";
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { appLabelForPath } from "#core/shared/nav/registry";
import { activePage } from "#core/shared/nav/shell";
import { managerChip } from "#core/shared/roles/hat-badge";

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

// A page this role cannot open redirected here: say so once (Session 12 fix #16).
useRoleDeniedNotice((message) => toast.info(message));


// Get active HOA for public org pages (when viewing /my-org)
const { activeHoa } = useActiveHoa();

// Check if we're on the main marketing domain (not org page)
const isMainMarketingDomain = computed(
  () => !isOnOrgPage.value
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

// Per-org module toggles (gate optional member-facing nav links).
const { isEnabled: isModuleEnabled } = useModules();

// Messages is its own button in the header below 1024px, with its own badge
// (Session 18, option A), and a rail app above it; the assistant opens from the avatar's menu (App/AccountMenu.vue,
// plan §2.4 "One account menu"), and its waiting actions feed the avatar's
// badge. Channels: admins, active board members, and any member invited into
// at least one channel.
const channelUnread = useChannelUnread();
channelUnread.watchLive();
onMounted(() => channelUnread.refresh());
const channelsPanel = useChannelsPanel();
const messagesBadge = computed(() => {
  const n = channelUnread.total.value;
  return n > 0 ? (n > 9 ? "9+" : String(n)) : null;
});
const messagesLabel = computed(() => {
  const n = channelUnread.total.value;
  return n > 0 ? `Messages, ${n} unread` : "Messages";
});
// The assistant: staff only (admin / board / property manager). Its actions
// awaiting review count toward the badge.
const aiPendingCount = useAiPendingCount();
const spotlight = useSpotlight();

// ── The page line, under the community's name (D2, plan §3.3) ──────────────
// The bar's centre is two lines: the community's name, and the page's title
// under it in smaller text; from sm it reads hub › page. Both lines are always
// there, so the bar never changes height. Scrolling still hands the title up:
// past 28px of scroll (back within 12px, Earnest's thresholds, useTitleCollapse)
// the page line takes the ink (colour only, nothing moves), becomes a back-to-top
// button, and the bar earns its bottom hairline — a static rule under an
// unscrolled page is chrome for its own sake. Outside the workspace (no
// outlet) the bar keeps its permanent rule.
const { pageTitle, collapsed: titleCollapsed, hasOutlet, visible: hasPageTitle } = usePageTitle();
const pageLabel = computed(() => (hasPageTitle.value ? pageTitle.value.title : here.value.page) ?? null);
const hubCrumb = computed(() => {
  const hub = here.value.app;
  return hub && pageLabel.value && hub !== pageLabel.value ? hub : null;
});
const showChromeTitle = computed(() => hasOutlet.value && titleCollapsed.value && !!pageLabel.value);
const earnedRule = computed(() => hasOutlet.value);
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
const { hasChannelMembership, refresh: refreshChannelAccess } = useChannelAccess();
onMounted(refreshChannelAccess);
watch(() => route.params.slug, refreshChannelAccess);
const showChat = computed(
  () =>
    !!user.value &&
    isOnOrgPage.value &&
    isModuleEnabled("channels") &&
    (isAdminOfCurrentDomain.value ||
      isBoardMemberOfCurrentDomain.value ||
      hasChannelMembership.value)
);

// Persistent "view as member" preview — an admin previewing the resident view
// sees the member UI everywhere (not just the clean root).
const { isPreviewingMember } = useViewAs();

// AI assistant launcher visibility: staff (admin / board / PM) on an org page,
// not while previewing the member view. The panel itself further hides when AI
// isn't configured for the environment.
const showAssistant = computed(
  () =>
    !!user.value &&
    (isModuleEnabled("ai_ask") || isModuleEnabled("ai_notices")) &&
    isOnOrgPage.value &&
    !isPreviewingMember.value &&
    (isAdminOfCurrentDomain.value ||
      isBoardMemberOfCurrentDomain.value ||
      isPropertyManagerOfCurrentDomain.value)
);

// "Search or ask" wording: only with the Ask feature on (spec 6a); with only
// Notices on the avatar menu still lists the review queue, but search says "Search".
const showAsk = computed(() => showAssistant.value && isModuleEnabled("ai_ask"));

// Keep the AI-review badge fresh for staff who can act on them.
const selectedOrgIdForAi = useState<string | null>("selectedOrgId", () => null);
async function refreshAiPending() {
  if (!showAssistant.value || !isModuleEnabled("ai_notices") || !selectedOrgIdForAi.value) return;
  try {
    const r = await $fetch<{ count: number }>("/api/ai/actions/pending-count", {
      query: { orgId: selectedOrgIdForAi.value },
    });
    aiPendingCount.value = r.count ?? 0;
  } catch {
    /* leave as-is */
  }
}
onMounted(refreshAiPending);
watch([showAssistant, selectedOrgIdForAi], refreshAiPending);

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
  return fileId ? assetImageUrl(config.public.directus.url, fileId, "logoWide") : null;
});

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
  } catch (error) {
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
    return assetImageUrl(config.public.directus.url, user.value.avatar, "avatar");
  }
  return null;
});

</script>

<template>
  <nav
    ref="navEl"
    class="app-nav glass-bar sticky top-0 z-40 border-b"
    :class="earnedRule ? ['app-nav--earned', { 'app-nav--ruled': titleCollapsed }] : 't-border'"
    aria-label="Header"
    data-app-nav
  >
    <div class="app-nav__inner w-full max-w-7xl mx-auto py-2.5 sm:py-4 lg:py-0">
      <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
        <!-- The centre: the community's name (or logo), and under it the page
             (hub › page from sm). One column that truncates inside its cell,
             so neither line can run under the switcher or the buttons. -->
        <div
          class="app-nav__centre col-start-2 row-start-1 justify-self-center"
          :class="{ 'app-nav__centre--title': showChromeTitle, 'app-nav__centre--two': showOrgBranding && pageLabel }"
          data-app-nav-centre
        >
        <NuxtLink
          :to="isOnOrgPage ? `/${route.params.slug}` : '/'"
          class="app-nav__brand flex min-w-0 max-w-full items-center justify-center hover:opacity-80 transition"
          data-app-nav-brand
        >
          <!-- Show org logo when on org page or logged in with org logo -->
          <template v-if="showOrgBranding && orgLogoUrl">
            <!-- object-contain + a height bound: square logos render at the
                 height, wide ones up to the width cap, without distortion.
                 Smaller with the page line under it. -->
            <img
              :src="orgLogoUrl"
              :alt="orgName || 'Organization logo'"
              class="w-auto max-w-full object-contain"
              :class="pageLabel ? 'h-6 sm:h-8 sm:max-w-[220px]' : 'h-9 sm:h-12 max-w-[9rem] sm:max-w-[280px]'"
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
        <!-- The page. Once the large title has scrolled under the bar it takes
             the ink and a tap returns to the top, as a status-bar tap does on
             iOS; before that it is a label, not a tab stop. -->
        <button
          v-if="showOrgBranding && pageLabel"
          type="button"
          class="app-nav__page text-xs"
          :class="{ 'app-nav__page--waiting': hasOutlet && !titleCollapsed }"
          :tabindex="showChromeTitle ? undefined : -1"
          :aria-label="showChromeTitle ? `${pageLabel}, back to top` : undefined"
          data-chrome-title
          @click="scrollToTop"
        >
          <span v-if="hubCrumb" class="app-nav__crumb hidden sm:inline">{{ hubCrumb }} › </span>{{ pageLabel }}
        </button>
        </div>

        <!-- Org switcher — the community's round mark, top-left, at every
             width (a phone has no other way to switch). Off a community page
             it shows on a phone only: the desktop's left cell carries the
             marketing links there. -->
        <div
          v-if="user"
          class="col-start-1 row-start-1 justify-self-start flex items-center gap-2"
          :class="{ 'md:hidden': isMainMarketingDomain }"
        >
          <OrgSelector />
        </div>

        <!-- Marketing Nav Links - Show on main marketing domain (even if logged in) -->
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

        <!-- User Menu (Authenticated): + New, Search, and the avatar, which
             carries notifications, messages and the assistant in one menu with
             one badge (plan §2.4, "One account menu"). -->
        <div v-if="user" class="col-start-3 row-start-1 justify-self-end flex items-center gap-0 sm:gap-2">
          <!-- "+ New": the create verbs this viewer may run here (useCreateVerbs).
               Renders nothing for members. -->
          <ClientOnly>
            <div v-if="isOnOrgPage" class="flex">
              <AppCreateMenu />
            </div>
          </ClientOnly>

          <!-- Spotlight (⌘K) — search records, jump anywhere in the workspace, or
               (for the assistant's audience) ask it a question. From 1024px
               it is Earnest's search: the glyph alone in a --chrome-btn box,
               the shortcut in its tooltip. Between sm and lg, a labelled
               field-like pill with the shortcut in it; a plain glyph on a phone. -->
          <TooltipProvider v-if="isOnOrgPage" :delay-duration="300">
            <Tooltip>
              <TooltipTrigger as-child>
                <button
                  type="button"
                  class="hidden sm:inline-flex items-center gap-2 header-pill header-pill--wide app-nav__search"
                  :aria-label="showAsk ? 'Search or ask the assistant' : 'Search'"
                  aria-keyshortcuts="Meta+K Control+K"
                  data-spotlight-trigger
                  @click="spotlight.open()"
                >
                  <Icon name="i-lucide-search" class="w-4 h-4 lg:w-5 lg:h-5 shrink-0" />
                  <span class="text-sm lg:hidden">{{ showAsk ? "Search or ask" : "Search" }}</span>
                  <kbd class="app-nav__kbd text-xs lg:hidden">{{ spotlightShortcut }}</kbd>
                </button>
              </TooltipTrigger>
              <AppTooltipContent side="bottom" :side-offset="6" class="app-nav__search-tip z-[70] max-lg:hidden">
                {{ showAsk ? "Search or ask" : "Search" }}
                <kbd class="app-nav__kbd app-nav__kbd--tip text-xs">{{ spotlightShortcut }}</kbd>
              </AppTooltipContent>
            </Tooltip>
          </TooltipProvider>
          <button
            v-if="isOnOrgPage"
            type="button"
            class="inline-grid place-items-center sm:hidden app-nav__icon-btn"
            :aria-label="showAsk ? 'Search or ask the assistant' : 'Search'"
            @click="spotlight.open()"
          >
            <Icon name="i-lucide-search" class="w-5 h-5" />
          </button>

          <!-- Messages below 1024px: its own door and its own badge (unread
               messages), between Search and the avatar (asked 2026-11-19,
               Session 18; option A). Opens the Channels slide-over. A round
               pill from sm, a 44px glyph on a phone. At 1024px and up Messages
               is a rail app with its own page (plan-earnest-shell-parity P3),
               so the door hides there. Client-only: the unread count and
               channel access are client state. -->
          <ClientOnly>
            <template v-if="showChat">
              <button
                type="button"
                class="hidden sm:inline-grid lg:hidden place-items-center header-pill app-nav__msg"
                :class="{ 'is-active': channelsPanel.isOpen.value }"
                :aria-label="messagesLabel"
                :aria-expanded="channelsPanel.isOpen.value"
                data-messages-trigger
                @click="channelsPanel.open()"
              >
                <Icon name="i-lucide-messages-square" class="w-4 h-4" />
                <span v-if="messagesBadge" class="app-nav__badge text-[0.625rem]" aria-hidden="true">{{ messagesBadge }}</span>
              </button>
              <button
                type="button"
                class="inline-grid place-items-center sm:hidden app-nav__icon-btn app-nav__msg"
                :aria-label="messagesLabel"
                :aria-expanded="channelsPanel.isOpen.value"
                @click="channelsPanel.open()"
              >
                <Icon name="i-lucide-messages-square" class="w-5 h-5" />
                <span v-if="messagesBadge" class="app-nav__badge text-[0.625rem]" aria-hidden="true">{{ messagesBadge }}</span>
              </button>
            </template>
          </ClientOnly>

          <ClientOnly>
            <AppAccountMenu
              :user="user"
              :avatar-url="userAvatarUrl"
              :status-badge="userStatusBadge"
              :is-on-org-page="isOnOrgPage"
              :is-custom-domain="isCustomDomain"
              :account-url="accountUrl"
              :can-open-ops="canOpenOps"
              :show-notifications="isOnOrgPage"
              :show-assistant="showAssistant"
              :assistant-pending="aiPendingCount"
              @logout="handleLogout"
            />
          </ClientOnly>
        </div>

        <!-- Public User Menu -->
        <div v-else class="col-start-3 row-start-1 justify-self-end flex items-center gap-4">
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
      <div v-if="isMainMarketingDomain" class="md:hidden flex gap-4 mt-4">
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
/* The bar runs edge to edge under the status bar and a side notch; its
   content keeps the 1rem / 1.5rem gutter inside the safe area.
   `--chrome-btn` / `--chrome-face` are Earnest's chrome contract: the org
   switcher, "+", search and the avatar share a 34px box with a 28px face
   inside it (OrgSelector, App/CreateMenu, App/AccountMenu read them, from
   1024px). */
.app-nav {
  --chrome-btn: 34px;
  --chrome-face: 28px;
  padding-top: var(--safe-top);
  padding-left: calc(1rem + var(--safe-left));
  padding-right: calc(1rem + var(--safe-right) + var(--inspector-pad, 0px));
}
@media (min-width: 640px) {
  .app-nav {
    padding-left: calc(1.5rem + var(--safe-left));
    padding-right: calc(1.5rem + var(--safe-right) + var(--inspector-pad, 0px));
  }
}
/* From 1024px, Earnest's chrome: a fixed 56px band under the status bar,
   whatever sits in it (useChromeHeight still measures it into --app-nav-h). */
@media (min-width: 1024px) {
  .app-nav {
    min-height: calc(56px + var(--safe-top));
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
}
/* A docked inspector (≥1280, App/SlideOverStack.vue) sets --inspector-pad on
   <html>; the bar keeps running edge to edge under it, its content steps in. */
@media (prefers-reduced-motion: no-preference) {
  .app-nav {
    transition: padding-right 400ms var(--spring);
  }
}

/* The earned rule: in the workspace the hairline appears only once content is
   scrolling under the bar. `border-b` stays on so the box never changes size —
   only the colour moves. */
.app-nav--earned {
  border-bottom-color: transparent;
  transition: border-bottom-color var(--motion-base, 240ms) ease;
}
.app-nav--earned.app-nav--ruled {
  border-bottom-color: var(--theme-border-primary);
}

/* The centre: the name over the page line, one column as wide as its cell
   allows and never wider, so long names and titles truncate inside it. */
.app-nav__centre {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  line-height: 1.25;
}
@media (min-width: 640px) {
  .app-nav__centre {
    max-width: min(36rem, 46vw);
  }
}
.app-nav__org {
  letter-spacing: 0.12em;
}
@media (min-width: 640px) {
  .app-nav__org {
    letter-spacing: 0.2em;
  }
}
.app-nav__page {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  line-height: 1.25rem;
  color: var(--theme-text-secondary);
  background: transparent;
  border: 0;
  padding: 0 0.25rem;
  border-radius: 0.375rem;
  cursor: default;
  transition:
    color var(--motion-base, 240ms) ease,
    opacity var(--motion-base, 240ms) ease,
    visibility var(--motion-base, 240ms);
}
.app-nav__crumb {
  color: var(--theme-text-tertiary);
}
/* Handed up: the large title is under the bar, so the line carries it. */
.app-nav__centre--title .app-nav__page {
  color: var(--theme-text-primary);
  cursor: pointer;
}
/* On a phone the bar shows no crumb, so before the large title has scrolled
   under it the label would only repeat that title, a few points above it. It
   fades in as the title collapses, as an iOS large title hands over. Desktop
   keeps it: there it carries the hub crumb ("Today › …") for wayfinding. */
@media (max-width: 639.98px) {
  .app-nav__page--waiting {
    opacity: 0;
    visibility: hidden;
  }
}
.app-nav__page:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: 1px;
}
@media (prefers-reduced-motion: reduce) {
  .app-nav__page {
    transition: none;
  }
}

/* Search: a field-like pill with the shortcut in it, from sm. */
.app-nav__search {
  min-width: 12rem;
  padding-inline: 0.75rem 0.375rem;
  justify-content: flex-start;
}
.app-nav__kbd {
  margin-left: auto;
  padding: 0.0625rem 0.375rem;
  border-radius: 0.375rem;
  background: var(--theme-bg-secondary);
  color: var(--theme-text-tertiary);
  font-family: inherit;
  font-weight: 600;
}
/* From 1024px search is Earnest's: no fill, no rim, just the glyph in the
   shared --chrome-btn box, so the utility stays quieter than the controls
   that carry state. The header pill's ::after keeps the --target-min hit area. */
@media (min-width: 1024px) {
  .header-pill.app-nav__search {
    width: var(--chrome-btn);
    height: var(--chrome-btn);
    min-width: 0;
    padding: 0;
    justify-content: center;
    background: transparent;
    box-shadow: none;
  }
  .header-pill.app-nav__search:hover,
  .header-pill.app-nav__search[data-state="delayed-open"],
  .header-pill.app-nav__search[data-state="instant-open"] {
    color: var(--theme-text-primary);
    background: transparent;
    box-shadow: none;
  }
  .header-pill.app-nav__search:focus-visible {
    box-shadow: 0 0 0 2px var(--theme-accent-primary);
  }
}
.app-nav__kbd--tip {
  margin-left: 0.5rem;
}
/* The phone's search glyph: a 44px target, no pill. */
/* (Display comes from the Tailwind classes, so `sm:hidden` keeps working.) */
.app-nav__icon-btn {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  color: var(--theme-text-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .app-nav__icon-btn:hover {
    color: var(--theme-text-primary);
  }
}
.app-nav__icon-btn:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -4px;
}

/* A finger at tablet width and up still gets 44px from the two pills. */
@media (pointer: coarse) {
  .app-nav__search,
  .app-nav__msg {
    min-height: 44px;
    min-width: 44px;
  }
  .app-nav__search {
    min-width: 12rem;
  }
}
@media (pointer: coarse) and (min-width: 1024px) {
  .header-pill.app-nav__search {
    min-width: 0;
    min-height: 0;
  }
}

/* Messages: the badge sits on the glyph's corner, like the avatar's. */
.app-nav__msg {
  position: relative;
}
.app-nav__badge {
  position: absolute;
  top: -0.25rem;
  right: -0.375rem;
  min-width: 1.125rem;
  height: 1.125rem;
  padding: 0 0.3125rem;
  border-radius: 999px;
  display: grid;
  place-items: center;
  background: var(--destructive);
  color: var(--destructive-foreground);
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 0 0 2px var(--theme-bg-elevated);
  pointer-events: none;
  animation: badge-pop var(--motion-base, 240ms) var(--spring) both;
}
/* On a phone the glyph is in a 44px target: tuck the badge onto the glyph. */
.app-nav__icon-btn .app-nav__badge {
  top: 0.25rem;
  right: 0.125rem;
}
@media (prefers-reduced-motion: reduce) {
  .app-nav__badge {
    animation: none;
  }
}
</style>
