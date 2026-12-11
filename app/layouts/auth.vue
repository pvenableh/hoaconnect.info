<script setup lang="ts">
import { floorGroups as groupsOfApp } from "#core/shared/nav/shell";
import { phoneTabFor, type NavAppId } from "#core/shared/nav/registry";

const { user } = useDirectusAuth();

// Always initialize useSelectedOrg - it handles the case when user is not logged in
// This ensures the org data is ready when the user logs in
const { currentOrg, isAdmin, isBoardMember, memberType, selectedOrgId } =
  await useSelectedOrg();

// ── The workspace theme ─────────────────────────────────────────────────────
// The workspace is ONE branded surface. It no longer takes its visual style from
// the organization — an org's classic/luxury/modern choice dresses its PUBLIC
// landing page, not the tool its board logs into. `theme-app` is pinned here and
// only light/dark varies, which is what useWorkspaceAppearance owns (including
// the pre-paint script that stops dark-mode users seeing a white flash).
useWorkspaceAppearance();

// Drag from the left edge to go back, matching the pop transition the route
// middleware already plays. No-ops in an installed PWA (iOS provides its own
// and they would double up) and under reduced motion.
useEdgeSwipeBack();

// Route captured ONCE at setup. Never call useRoute() inside a computed getter —
// on re-evaluation the getter runs outside a setup/Nuxt context and throws
// "composable that requires the Nuxt instance was called outside setup".
const route = useRoute();

// ── Immersive pages (Channels) ──────────────────────────────────────────────
// A page that owns the whole viewport and scrolls internally sets
// `definePageMeta({ immersive: true })`: the shell pins to h-dvh and the
// navigation STAYS — it used to take a separate `channels` layout
// that dropped the navigation. The page pads its foot for the tab bar, or for
// the rail pill from 1024px (Messages drops that while the rail is away).
const immersive = computed(() => !!route.meta.immersive);
// The page title lives in the shell (AppHeaderOutlet, below); this hands it to
// the Nav as it scrolls under the chrome, and earns the Nav its hairline.
useTitleCollapse();

// ── The shell ───────────────────────────────────────────────────────────────
// The rail and the open app's page strip at 1024px and up, a tab bar with the
// page list as a sheet below that. The tab bar's height is measured into --app-dock-h.
const shell = reactive(useCalmShell());
const { badges: shellBadges } = useShellBadges(toRef(shell, "enabled"));
const railItems = computed(() => shell.railItemsFor(shellBadges.value));
const floorGroups = computed(() => shell.floorGroupsFor(shellBadges.value));
// The strip is for moving between an app's pages: none on a page no app lists,
// or in an app of one page.
const hasStrip = computed(() => !!shell.current && floorGroups.value.reduce((n, g) => n + g.items.length, 0) > 1);

// The rail and strip are client-only (the server has no width). Until the window
// is read, a signed-in community page holds the strip's room at wide widths, so
// the page does not jump when it arrives. The rail floats, so it holds none.
const { measured } = useWidthClass();
const shellPending = computed(() => !measured.value && !!user.value && !!route.params.slug);

const main = ref<HTMLElement | null>(null);
const shellStyle = computed(() =>
  shell.active ? { "--app-dock-h": "0px" } : undefined
);

// Messages (1024px and up) is immersive with its own header, and the rail
// slides off by default; the roster's toggle brings it back (useChannelsRail).
// While it is away the page runs to the window's foot.
const inMessages = computed(() => shell.active && immersive.value && shell.activeApp === "messages");
const { railHidden } = useChannelsRail();
const railAway = computed(() => inMessages.value && railHidden.value);

// Below 1024px: four apps and More, from the same lists.
const tabItems = computed(() =>
  shell.phoneApps.slots.flatMap((id) => railItems.value.filter((i) => i.id === id))
);
const moreIds = computed(() => shell.phoneApps.more);
// The tab lit for the open app: Messages has none, so it lights Community.
const phoneTab = computed(() => phoneTabFor(shell.activeApp));
const moreBadge = computed(() =>
  railItems.value.reduce((n, i) => n + (moreIds.value.includes(i.id) ? (i.badge ?? 0) : 0), 0)
);
// A tab opens its app's list (one-page apps just go there); More lists the rest.
const listedApps = computed(() =>
  shell.appPages
    .filter((a) => a.ungrouped.length + a.groups.reduce((n, g) => n + g.entries.length, 0) > 1)
    .map((a) => a.app.id)
);
const pageSheet = ref<NavAppId | "more" | null>(null);
const sheetTitle = ref("");
const sheetLists = computed(() => {
  const lists =
    pageSheet.value === "more"
      ? shell.appPages.filter((a) => moreIds.value.includes(a.app.id))
      : shell.appPages.filter((a) => a.app.id === pageSheet.value);
  return lists.map((a) => ({
    id: a.app.id,
    title: a.app.label,
    groups: groupsOfApp(a, shell.toHref, shellBadges.value),
  }));
});
// The title is kept through the sheet's leave, when pageSheet is already null.
const openPageSheet = (which: NavAppId | "more" | undefined) => {
  if (!which) return;
  sheetTitle.value = which === "more" ? "More" : (shell.appPages.find((a) => a.app.id === which)?.app.label ?? "");
  pageSheet.value = which;
};
watch(
  () => [route.fullPath, shell.compact],
  () => (pageSheet.value = null)
);

// ── Persistent "view as member" preview (admins) ────────────────────────────
// `?as=member` is the entry point (OrgSelector menu, the view switcher); arriving
// with it flips the sticky cookie so the member preview survives navigation. A
// banner rides every workspace page while previewing, with an Exit that clears it.
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();
const { isPreviewingMember, setViewAs } = useViewAs();
watchEffect(() => {
  if (route.query.as === "member" && isAdminOfCurrentDomain.value) {
    setViewAs("member");
  }
});
const showMemberPreviewBanner = computed(
  () => isAdminOfCurrentDomain.value && isPreviewingMember.value
);
const exitMemberPreview = () => {
  setViewAs("admin");
  // Drop the `?as=member` query so the entry watcher doesn't re-enable it.
  const slug = route.params.slug as string | undefined;
  navigateTo(slug ? `/${slug}` : "/dashboard");
};

// Unified notification system
const { fetchNotifications, notifications } = useNotifications();

// Mirror the unread count onto the installed app's icon. Here rather than in a
// component: the service worker raises the badge blind when a push lands with
// no page open, and an open page is the only thing that knows the real number —
// so wherever a page IS open, it corrects the worker's guess. Once, high up, or
// several components would write the same number on every change.
useAppBadge().trackUnread();

// Build audience filter based on member type and role
const audienceFilter = computed(() => {
  const audiences: string[] = ["all"];

  if (memberType.value === "owner") {
    audiences.push("owners");
  } else if (memberType.value === "tenant") {
    audiences.push("tenants");
  }

  if (isBoardMember.value || isAdmin.value) {
    audiences.push("board members");
  }

  return audiences;
});

// Fetch notifications on mount and when org changes
const loadNotifications = async () => {
  if (!user.value || !selectedOrgId.value) return;

  try {
    await fetchNotifications(audienceFilter.value);
  } catch (error) {
    console.error("Failed to fetch notifications:", error);
  }
};

// Watch for org changes
watch(
  () => selectedOrgId.value,
  () => {
    loadNotifications();
  }
);

onMounted(() => {
  loadNotifications();
});
</script>

<template>
  <div
    class="ui-kit bg-background flex flex-col"
    :class="[
      immersive ? 'h-dvh overflow-hidden' : 'min-h-screen',
      shell.active && 'app-shell--rail',
      inMessages && 'app-shell--messages',
      railAway && 'app-shell--rail-away',
      shellPending && hasStrip && 'app-shell--pending-strip',
    ]"
    :style="shellStyle"
  >
    <!-- Past the rail, header and page strip for keyboard and screen reader users. -->
    <a href="#app-main" class="app-skip text-sm" @click.prevent="main?.focus()">Skip to content</a>
    <ClientOnly>
      <AppRail v-if="shell.active" :items="railItems" :active-id="shell.activeApp" :away="railAway" />
    </ClientOnly>
    <AppNav />

    <!-- Persistent "previewing member view" banner (admins only) — rides every
         workspace page while the sticky member preview is active. -->
    <div
      v-if="showMemberPreviewBanner"
      class="flex items-center justify-center gap-3 px-4 py-2 text-center text-sm font-medium text-white"
      style="background: var(--theme-accent-primary)"
    >
      <Icon name="i-lucide-eye" class="size-4 shrink-0" />
      Previewing the member view
      <span class="hidden font-normal opacity-90 sm:inline">
        Admin controls are hidden, but you keep admin access. Sign in as a member to test what they can reach.
      </span>
      <button
        type="button"
        class="underline underline-offset-2 hover:opacity-90"
        @click="exitMemberPreview"
      >
        Exit
      </button>
    </div>

    <!-- Breadcrumbs removed: the rail and page strip carry the "where am I"
         context, so a separate crumb row is redundant clutter. Detail pages keep
         their own headers. -->
    <!-- Subscription warning banner -->
    <SubscriptionBanner
      v-if="currentOrg?.organization"
      :subscription-status="currentOrg.organization.subscription_status"
      :trial-ends-at="currentOrg.organization.trial_ends_at"
      :organization-name="currentOrg.organization.name"
      :is-free-account="currentOrg.organization.is_free_account"
      :grace-ends-at="currentOrg.organization.grace_ends_at"
    />
    <!-- The member's own posting pause in this community (docs/spec-member-restrictions.md). -->
    <ClientOnly>
      <RestrictionsPostingPausedBanner :organization-name="currentOrg?.organization?.name" />
    </ClientOnly>
    <!-- The page's ONE title. Here — outside <slot />, so it survives every
         navigation and changes in place while the page slides — and pages
         register into it with <AppPageHeader> (composables/usePageTitle.ts). -->
    <!-- Messages registers no title (its roster and thread carry their own
         headers), so the outlet stays hidden there, as Earnest's page does. -->
    <AppHeaderOutlet
      class="app-inspector-pad"
      :title-menu="shell.compact && !!shell.current"
      @title-menu="openPageSheet(shell.shownList?.app.id)"
    />
    <!-- The open app's pages, stuck under the top bar once the title has gone. -->
    <ClientOnly>
      <AppFloorStrip
        v-if="shell.active && hasStrip"
        :key="shell.activeApp!"
        class="app-inspector-pad"
        :title="shell.shownList!.app.label"
        :groups="floorGroups"
        :active-id="shell.current?.entry"
      />
    </ClientOnly>

    <main
      id="app-main"
      ref="main"
      tabindex="-1"
      class="app-main flex-1"
      :class="[(shell.compact || shell.active) && 'app-main--dock-pad', immersive && 'min-h-0']"
    >
      <slot />
    </main>
    <!-- No footer: an in-app page ends at its content, above the tab bar (the
         rail pill from 1024px). The
         account menu carries Account, Your profile and Help & support. -->

    <ClientOnly>
      <template v-if="shell.compact">
        <AppTabBar
          :items="tabItems"
          :active-id="phoneTab"
          :has-more="moreIds.length > 0"
          :more-active="!!phoneTab && moreIds.includes(phoneTab)"
          :more-badge="moreBadge"
          :listed="listedApps"
          @open="openPageSheet"
          @more="openPageSheet('more')"
        />
        <AppPageListSheet
          :open="!!pageSheet"
          :title="sheetTitle"
          :lists="sheetLists"
          :active-id="shell.current?.entry"
          @update:open="pageSheet = null"
        />
      </template>
    </ClientOnly>

    <!-- Below 1024px, Messages is the header's button and this slide-over; at
         1024px and up it is a rail app with its own page (useChannelsPanel
         opens that page there instead). -->
    <ClientOnly>
      <AppChannelsPanel v-if="!shell.active" />
    </ClientOnly>

    <!-- Slide-over AI assistant panel (contextual chat as an overlay) -->
    <ClientOnly>
      <AiAssistantPanel />
    </ClientOnly>

    <!-- Spotlight (⌘K): one host per workspace layout; the Nav search pill,
         the shortcut and the mobile menu all drive it via useSpotlight(). -->
    <ClientOnly>
      <AppSpotlight />
    </ClientOnly>

    <!-- The app-wide keys (⌘K, ⌘N, ⌘, ⌘/) and the ⌘/ list: one listener,
         one registry (composables/useShortcuts.ts). -->
    <ClientOnly>
      <AppKeyboardShortcuts />
    </ClientOnly>

    <!-- Global slide-over detail-panel stack (?slide=type:id) — the single
         mount; pages open panels via useAppSlideOver(type).open(id). -->
    <ClientOnly>
      <AppSlideOverStack />
    </ClientOnly>

    <!-- Admin "view as" switcher (workspace · member · public landing) -->
    <ClientOnly>
      <OrgViewSwitcher />
    </ClientOnly>

    <!-- "New version available" prompt — detects a fresh deploy and offers refresh -->
    <ClientOnly>
      <AppUpdatePrompt />
    </ClientOnly>

    <!-- The other half of that handoff: once the refresh lands on a new release
         line, this shows what the refresh was for. Silent otherwise. -->
    <ClientOnly>
      <AppWhatsNew />
    </ClientOnly>

    <!-- Global Notification Components -->
    <ClientOnly>
      <NotificationSheet />
      <NotificationToast
        v-if="notifications.length > 0"
        :initial-delay="1500"
        :max-title-length="50"
      />
    </ClientOnly>
  </div>
</template>

<style scoped>
@media (min-width: 1024px) {
  /* The strip's box (App/FloorStrip.vue), under the header the page still draws itself. */
  .app-shell--pending-strip :deep(.page-header) {
    margin-bottom: calc(1.5rem + 4rem);
  }
}
.app-skip {
  position: fixed;
  z-index: 50;
  top: calc(0.5rem + var(--safe-top));
  left: calc(0.5rem + var(--safe-left));
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 1rem;
  border-radius: 0.5rem;
  background: var(--background);
  color: var(--foreground);
  font-weight: 600;
  box-shadow: 0 0 0 1px var(--border);
}
/* Off screen until the keyboard reaches it. */
.app-skip:not(:focus) {
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  white-space: nowrap;
}
/* The skip target takes focus without drawing a ring round the whole page. */
#app-main:focus {
  outline: none;
}
/* The rail floats at the bottom (App/Rail.vue: 0.75rem up, about 3.25rem
   tall): pages, and an immersive page's composer, end clear of it. */
.app-shell--rail .app-main--dock-pad {
  padding-bottom: calc(5rem + var(--safe-bottom));
}
/* Messages: with the rail slid away the page runs to the foot; the padding
   moves with the rail, on its curve, so the composer rises as the rail does. */
.app-shell--rail.app-shell--rail-away .app-main--dock-pad {
  padding-bottom: var(--safe-bottom);
}
/* Pages stop above the tab bar (its measured height, --app-dock-h), its 1rem
   offset and a 1rem breath; the rail shell above overrides this. */
.app-main--dock-pad {
  padding-bottom: calc(var(--app-dock-h, 4.5rem) + 2rem + var(--safe-bottom));
}
/* A phone on its side has a notch and rounded corners at left and right; the
   page's own gutter starts inside them. 0 upright, so nothing moves there. */
.app-main {
  padding-left: var(--safe-left);
  padding-right: calc(var(--safe-right) + var(--inspector-pad, 0px));
}
/* A docked inspector (≥1280px, App/SlideOverStack.vue) sets --inspector-pad on
   <html>: the column's width plus a 24px gap, 0 otherwise. The page, its title
   step in by it so the list stays readable and clickable beside
   the record; the Nav reads it itself. */
.app-inspector-pad {
  padding-right: var(--inspector-pad, 0px);
}
@media (prefers-reduced-motion: no-preference) {
  .app-main,
  .app-inspector-pad {
    transition: padding-right 400ms var(--spring);
  }
  .app-shell--messages .app-main {
    transition:
      padding-right 400ms var(--spring),
      padding-bottom 420ms var(--spring);
  }
}
</style>
