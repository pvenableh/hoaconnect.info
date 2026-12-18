<template>
  <div>
  <!-- One element root around <NuxtLayout>. NuxtPage's page transition hands
       its hooks down through each component root until it reaches an element;
       with <NuxtLayout> as the root it reached the <Suspense> NuxtLayout renders
       ("Component inside <Transition> renders non-element root node"). This
       div is what the page transition animates now, the whole shell, as before. -->
  <NuxtLayout :name="layoutName">
  <div class="min-h-screen">
    <!-- Loading State -->
    <div v-if="pending" class="flex items-center justify-center min-h-[400px]">
      <div class="text-center">
        <div
          class="inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-current border-r-transparent align-[-0.125em] motion-reduce:animate-[spin_1.5s_linear_infinite]"
          role="status"
        >
          <span
            class="!absolute !-m-px !h-px !w-px !overflow-hidden !whitespace-nowrap !border-0 !p-0 ![clip:rect(0,0,0,0)]"
          >
            Loading...
          </span>
        </div>
        <p class="mt-4 t-text-secondary">Loading organization...</p>
      </div>
    </div>

    <!-- Organization Not Found -->
    <div
      v-else-if="!organization"
      class="flex items-center justify-center min-h-[400px]"
    >
      <div class="text-center">
        <!-- allow-page-h1: a missing community has no shell to register a title with (layout: false) -->
        <h1 class="text-4xl font-bold t-text mb-4">
          Organization Not Found
        </h1>
        <p class="text-xl t-text-secondary mb-8">
          The organization you're looking for doesn't exist.
        </p>
        <a
          href="/"
          class="inline-block bg-blue-600 text-white px-8 py-3 rounded-lg text-lg font-semibold hover:bg-blue-700 transition"
        >
          Go Home
        </a>
      </div>
    </div>

    <!-- Loaded org -->
    <template v-else>
      <!-- The "previewing member view" banner now lives in the auth layout so it
           persists across every workspace page (see app/layouts/auth.vue). -->

      <!-- Admin of a community still setting up: the checklist is the home
           until Go live (docs/plan-operate-first-ux.md §3.1). -->
      <HomeSetupChecklist
        v-if="home === 'checklist'"
        :progress="setupState"
        :org-id="organization.id"
        :org-name="organization.name"
        @launched="onLaunched"
      />

      <!-- Admin workspace at the clean root (role-aware home) -->
      <PagesDashboardPage v-else-if="home === 'dashboard'" />

      <!-- Member workspace at the clean root (also the admin "view as member" preview) -->
      <PagesMemberDashboardPage v-else-if="home === 'member'" />

      <!-- Public landing — visitors, and any logged-in user via ?preview -->
      <OrgPublicLanding v-else :organization="organization" :slug="slug" />
    </template>
  </div>
  </NuxtLayout>
  </div>
</template>

<script setup>
import { landingPaletteClass } from "#core/shared/landing/palettes";
import { workspaceHome } from "#core/shared/home/setup-progress";
// The layout is data-dependent (workspace user → `auth`; visitor → `auth-blank`),
// and that decision needs awaited membership data. Calling `setPageLayout` after
// an await fell back to the `default` layout on cold SSR (no sidebar offset → the
// dashboard rendered under the sidebar). Instead we own the layout via
// `layout: false` + a reactive `<NuxtLayout :name>`, which resolves correctly on
// SSR once setup's awaits complete.
//
// No layout transition: the page transition (on the div in the template) moves
// the whole shell. Before that div existed, the page transition's hooks overwrote
// the layout transition's, so the layout fade never ran here; `false` keeps it so.
definePageMeta({ layout: false, layoutTransition: false });

const route = useRoute();
const { user } = useDirectusAuth();
const config = useRuntimeConfig();

// Get slug from route params
const slug = computed(() => route.params.slug);

// Ensure this user's memberships are loaded so the current-domain role checks
// below resolve (they read the shared "user-members" state).
if (user.value) await useSelectedOrg();

// Role within the org being VIEWED (the slug) — not the user's selected org.
const { isMemberOfCurrentDomain, isAdminOfCurrentDomain } =
  useCurrentDomainAccess();

// "?preview" lets any logged-in user view the public landing (the org's front
// door) even though their clean root normally renders their own workspace.
const forcePublic = computed(() => route.query.preview !== undefined);

// "View as member" lets an admin of this org see exactly what a logged-in resident
// sees (the member dashboard). It's a sticky mode (useViewAs) so it persists as the
// admin navigates — `?as=member` is just the entry point that flips it on.
const { isPreviewingMember } = useViewAs();
const previewAsMember = computed(
  () =>
    isAdminOfCurrentDomain.value &&
    (isPreviewingMember.value || route.query.as === "member")
);

// A logged-in member/admin of THIS org gets their workspace at the clean root —
// no "/dashboard" suffix, which keeps APEX custom-domain URLs pristine
// (605lincolnroad.com/ === your dashboard). Everyone else sees the landing.
const isWorkspaceUser = computed(
  () =>
    !!user.value &&
    !forcePublic.value &&
    (isMemberOfCurrentDomain.value || isAdminOfCurrentDomain.value)
);

// The Building feed left the home for its own page (docs/plan-home-hybrid.md
// step 16): an old `?tab=building` link goes there, replacing this entry.
if (isWorkspaceUser.value && route.query.tab === "building") {
  const { buildOrgPath } = useOrgNavigation();
  await navigateTo(buildOrgPath("/feed"), { replace: true });
}

// Workspace users get the full app shell (nav + dock + breadcrumbs + banner) via
// the `auth` layout. Visitors and the public-site preview get the self-contained,
// chromeless landing (its own nav drawer + CTAs). Driven reactively through
// `<NuxtLayout :name>` (see definePageMeta `layout: false` above) so the choice
// survives cold SSR instead of falling back to the default layout.
const layoutName = computed(() =>
  isWorkspaceUser.value ? "auth" : "auth-blank"
);

const heroTitle = ref(null);
use3DMouseRotation(heroTitle, {
  orbitalMode: true,
  intensity: 0.2,
  maxRotation: 6,
  ease: 0.12,
  perspective: 300,
  enableTranslation: true,
  orbitalDepth: 60,
  hoverScale: 1.05,
  resetOnLeave: true,
});

// Fetch organization by slug
const { data: organization, pending } = await useAsyncData(
  `organization-${slug.value}`,
  async () => {
    const response = await $fetch(`/api/hoa/find?slug=${slug.value}`);
    return response;
  }
);

// External landing mode: when the org hosts its public/marketing site elsewhere
// (settings → set external_url), HOA Connect's built-in landing is disabled and
// HOA Connect acts as the resident portal only. Public visitors go to the
// resident login; logged-in members fall through to their dashboard below.
if (
  organization.value?.external_url &&
  !isWorkspaceUser.value &&
  !forcePublic.value
) {
  // Built-in landing disabled for this org. Workspace users render their
  // dashboard inline (above); a logged-in non-member is sent to the slug-agnostic
  // `/dashboard` entry (resolves to THEIR org's clean root), visitors to login.
  // `?preview` opts out so an admin can still inspect the built-in landing.
  await navigateTo(user.value ? "/dashboard" : "/auth/login", { replace: true });
}

// Setting up or running (docs/spec-setup-progress.md). Only an admin's home
// depends on it, so only an admin reads it. Awaited, so the right home renders
// on the first paint (SSR and client navigation alike); not cached across
// visits, so coming back after finishing a step shows it done. A failed read
// leaves `null`, which keeps today's dashboard.
const adminHome = computed(
  () => isWorkspaceUser.value && isAdminOfCurrentDomain.value && !previewAsMember.value
);
const requestFetch = useRequestFetch();
const { data: setupState } = await useAsyncData(
  () => `setup-progress-${organization.value?.id ?? slug.value}`,
  async () => {
    const orgId = organization.value?.id;
    if (!adminHome.value || !orgId) return null;
    return requestFetch("/api/org/setup-progress", { query: { orgId } }).catch(() => null);
  },
  { watch: [adminHome], default: () => null }
);

// Go live: the home swaps to the dashboard in place, and the cached org learns
// it runs so the dock trades Setup's areas for the six hubs (useNavContext).
const { patchActiveHoa } = useActiveHoa();
function onLaunched(next) {
  setupState.value = next;
  patchActiveHoa({ id: organization.value?.id, launched_at: next.launchedAt ?? new Date().toISOString() });
}

const home = computed(() =>
  workspaceHome({
    workspaceUser: isWorkspaceUser.value,
    admin: isAdminOfCurrentDomain.value,
    previewingMember: previewAsMember.value,
    state: setupState.value?.state ?? null,
  })
);

// Apply the org's per-tenant landing style (classic | modern | luxury) and its
// light/dark MODE. Style is `settings.theme`, mode is `settings.landing.mode` —
// both community properties, neither one the visitor's preference.
// forceThemeStyle is SSR-safe (uses useHead) and persists nothing.
const { forceThemeStyle } = useTheme();
const VALID_LANDING_STYLES = ["classic", "modern", "luxury"];
const landingMode = computed<"light" | "dark">(() =>
  organization.value?.settings?.landing?.mode === "dark" ? "dark" : "light"
);
// The palette rides on `html` as its own class rather than through
// forceThemeStyle, because it is orthogonal to the style: any of the three can
// wear it. useHead merges the two class sources on the same element.
const sitePaletteClass = computed(() =>
  !isWorkspaceUser.value && organization.value
    ? landingPaletteClass(organization.value.settings?.theme, organization.value.settings?.landing?.palette)
    : ""
);
useHead({ htmlAttrs: { class: sitePaletteClass } });
watchEffect(() => {
  // Only force the theme for the PUBLIC LANDING. When a workspace user renders
  // here (the clean-root dashboard / member preview, in the `auth` layout), that
  // layout owns the <html> theme — forcing it here would register a second,
  // competing class and reset the light/dark mode to its default.
  if (isWorkspaceUser.value || !organization.value) return;
  // No look chosen yet is Classic, as on the apex landing and the public pages
  // (useCommunitySiteTheme): left without a look class, the page missed every
  // look's rules and drew the bare pill buttons.
  const style = organization.value.settings?.theme;
  forceThemeStyle(VALID_LANDING_STYLES.includes(style) ? style : "classic", landingMode.value);
});

// Check if account is expired (not free and subscription is expired/canceled)
const isAccountExpired = computed(() => {
  if (!organization.value) return false;
  // Free accounts never expire
  if (organization.value.is_free_account) return false;
  // Check subscription status
  const status = organization.value.subscription_status;
  return status === 'expired' || status === 'canceled';
});

useLandingSeo(organization, "Organization Not Found");

// Helper function to get Directus file URL
const getFileUrl = (file) => {
  if (!file) return "";
  const fileId = typeof file === "object" ? file.id : file;
  return `${config.public.directus.url}/assets/${fileId}`;
};
</script>
