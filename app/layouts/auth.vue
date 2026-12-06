<script setup lang="ts">
import { floorGroups as groupsOfApp } from "#core/shared/nav/shell";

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
// `definePageMeta({ immersive: true })`: the shell pins to h-dvh and the dock
// STAYS — it used to take a separate `channels` layout
// that dropped the dock, which left the surface people keep open longest with
// no way across to the rest of the app. The page pads its foot for the
// floating dock (at every width: below md it is the phone's dock, four apps
// and an Apps card).
const immersive = computed(() => !!route.meta.immersive);
// The page title lives in the shell (AppHeaderOutlet, below); this hands it to
// the Nav as it scrolls under the chrome, and earns the Nav its hairline.
useTitleCollapse();

// The dock is always at the bottom; its height (names on or off) is measured
// into --app-dock-h by App/Dock.vue.
const immersiveDockPad = computed(() => (immersive.value ? "app-main--dock-pad" : null));

// ── The calm shell (P4b) ────────────────────────────────────────────────────
// A person who turns on Sidebar navigation gets the rail and page list at
// 1024px and up, and a tab bar with the page list as a sheet below that; the
// dock and the section strip stand down while either shows.
const shell = reactive(useCalmShell());
const { badges: shellBadges } = useShellBadges(toRef(shell, "enabled"));
const railItems = computed(() => shell.railItemsFor(shellBadges.value));
const floorGroups = computed(() => shell.floorGroupsFor(shellBadges.value));
const showFloors = computed(() => shell.listOpen && !!shell.shownList);
const shellStyle = computed(() =>
  shell.active
    ? { "--app-shell-w": showFloors.value ? "17.5rem" : "4.5rem", "--app-dock-h": "0px" }
    : undefined
);

// Below 1024px: four apps and More, from the same lists.
const tabItems = computed(() =>
  shell.phoneApps.slots.flatMap((id) => railItems.value.filter((i) => i.id === id))
);
const moreIds = computed(() => shell.phoneApps.more);
const moreBadge = computed(() =>
  railItems.value.reduce((n, i) => n + (moreIds.value.includes(i.id) ? (i.badge ?? 0) : 0), 0)
);
const pageSheet = ref<"app" | "more" | null>(null);
const sheetTitle = ref("");
const sheetLists = computed(() => {
  const lists =
    pageSheet.value === "more"
      ? shell.appPages.filter((a) => moreIds.value.includes(a.app.id))
      : shell.shownList
        ? [shell.shownList]
        : [];
  return lists.map((a) => ({
    id: a.app.id,
    title: a.app.label,
    groups: groupsOfApp(a, shell.toHref, shellBadges.value),
  }));
});
// The title is kept through the sheet's leave, when pageSheet is already null.
const openPageSheet = (which: "app" | "more") => {
  sheetTitle.value = which === "more" ? "More" : (shell.shownList?.app.label ?? "");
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
    :class="[immersive ? 'h-dvh overflow-hidden' : 'min-h-screen', shell.active && 'app-shell--rail']"
    :style="shellStyle"
  >
    <ClientOnly>
      <div v-if="shell.active" class="app-shell__side" data-app-shell>
        <AppRail
          :items="railItems"
          :active-id="shell.activeApp"
          :collapsed="!showFloors"
          @select="shell.setListOpen(true)"
          @expand="shell.setListOpen(true)"
        />
        <AppFloorList
          v-if="showFloors"
          :title="shell.shownList!.app.label"
          :groups="floorGroups"
          :active-id="shell.current?.entry"
          collapsible
          @collapse="shell.setListOpen(false)"
        />
      </div>
    </ClientOnly>
    <AppNav />

    <!-- Secondary sub-nav: the section's child pages as pills. -->
    <ClientOnly>
      <AppSubNav v-if="!shell.active && !shell.compact" class="app-inspector-pad" />
    </ClientOnly>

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

    <!-- Breadcrumbs removed: the secondary sub-nav bar carries the "where am I"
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
    <AppHeaderOutlet
      class="app-inspector-pad"
      :title-menu="shell.compact && !!shell.current"
      @title-menu="openPageSheet('app')"
    />

    <main
      class="app-main flex-1"
      :class="immersive ? ['min-h-0', immersiveDockPad] : 'app-main--dock-pad'"
    >
      <slot />
    </main>
    <!-- No footer: an in-app page ends at its content, above the dock. The
         account menu carries Account, Your profile and Help & support. -->

    <!-- Floating app dock (macOS-style); additive alongside the top nav. -->
    <ClientOnly>
      <AppDock v-if="!shell.active && !shell.compact" />
      <template v-if="shell.compact">
        <AppTabBar
          :items="tabItems"
          :active-id="shell.activeApp"
          :has-more="moreIds.length > 0"
          :more-active="!!shell.activeApp && moreIds.includes(shell.activeApp)"
          :more-badge="moreBadge"
          @reselect="openPageSheet('app')"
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

    <!-- Slide-over Channels panel (chat as an overlay, not a full page) -->
    <ClientOnly>
      <AppChannelsPanel />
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
/* The rail and page list are fixed at the left; the whole column, header
   included, starts beside them. */
.app-shell--rail {
  padding-left: var(--app-shell-w);
}
.app-shell--rail .app-main--dock-pad {
  padding-bottom: calc(2rem + var(--safe-bottom));
}
/* An immersive page runs to the foot: there is no dock to clear. */
.app-shell--rail .app-main--dock-pad.min-h-0 {
  padding-bottom: var(--safe-bottom);
}
.app-shell__side {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: 40;
  display: flex;
  padding-left: var(--safe-left);
}
/* Immersive pages run to the foot of the viewport; the floating dock sits over
   that foot at every width, so the page stops above it: the pill's measured
   height (--app-dock-h, App/Dock.vue), its 1rem offset and a 1rem breath.
   The fallback is the tallest pill (names on). */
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
   and the sub-nav step in by it so the list stays readable and clickable beside
   the record; the Nav and the dock read it themselves. */
.app-inspector-pad {
  padding-right: var(--inspector-pad, 0px);
}
@media (prefers-reduced-motion: no-preference) {
  .app-main,
  .app-inspector-pad {
    transition: padding-right 400ms var(--spring);
  }
}
</style>
