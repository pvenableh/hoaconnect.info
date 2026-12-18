<!--
  A community's page in its public site theme (docs/spec-page-themes.md §1),
  whatever its visibility: the community's theme, mode and palette, the
  landing's own nav (with the site menu) and footer around the page's title,
  intro, cover and blocks. The route (app/pages/[slug]/p/[page].vue) reads the
  page, gates it and sets its SEO.
-->
<script setup lang="ts">
import { normalizeLandingConfig } from "#core/shared/utils/landing";
import { PAGE_VISIBILITY_TEXT } from "#core/shared/pages/labels";
import type { ResolvedBlock } from "#core/app/composables/usePages";
import OrgLandingNav from "~/components/Org/Landing/LandingNav.vue";
import OrgLandingFooter from "~/components/Org/Landing/LandingFooter.vue";
import OrgLandingResidents from "~/components/Org/Landing/LandingResidents.vue";
import { residentsSectionDraws } from "#core/shared/landing/resident-features";

const props = defineProps<{
  organization: any;
  slug: string;
  page: { title: string; intro: string | null; cover: { id: string } | null; visibility?: string; status?: string };
  blocks: readonly ResolvedBlock[];
  imageUrl: (id: string, width?: number) => string;
  /** The editor's address, when the caller edits pages. */
  editHref?: string | null;
  /** A signed-in member of the community: gets a way back to their dashboard. */
  member?: boolean;
}>();

const { user } = useDirectusAuth();

const cfg = computed(() => normalizeLandingConfig(props.organization?.settings?.landing));
const hasAmenities = computed(() => Array.isArray(props.organization?.amenities) && props.organization.amenities.length > 0);
const hasListings = computed(() => cfg.value.listings.length > 0);
const hasFaq = computed(() => cfg.value.faq.length > 0);
// HOA Connect's residents section, on a public page only, and never for a member.
const residentsDraw = computed(
  () => (props.page.visibility ?? "public") === "public" && residentsSectionDraws(props.organization, { member: !!props.member })
);
const pm = computed(() => (cfg.value.feature_pm === true ? props.organization?.property_manager || null : null));

useCommunitySiteTheme(() => props.organization);

const audienceMark = computed(() => {
  const v = props.page.visibility;
  return v && v !== "public" ? PAGE_VISIBILITY_TEXT[v] ?? null : null;
});

// A banner draws the page's title over its cover, in place of the header below.
const banner = computed(() => props.blocks.find((b: any) => b.type === "banner" && b.enabled !== false) as { eyebrow?: string; tagline?: string } | undefined);

// Block images (content, option cards) at most 1600px wide: originals can be
// 4000px phone photos, and the asset routes resize on request.
const imageOf = (id: string) => props.imageUrl(id, 1600);

/** Under a banner, the strip below it draws only for these. */
const headerExtras = computed(() => !!props.editHref || !!audienceMark.value || !!props.member);
</script>

<template>
  <div id="top" class="landing-site t-bg t-text min-h-screen" data-testid="themed-page">
    <OrgLandingNav
      :organization="organization"
      :slug="slug"
      :user="user"
      :has-amenities="hasAmenities"
      :has-listings="hasListings"
      :has-faq="hasFaq"
    />

    <PageBlocksBanner
      v-if="banner"
      :title="page.title"
      :eyebrow="banner.eyebrow"
      :tagline="banner.tagline"
      :image="page.cover ? imageUrl(page.cover.id, 1600) : null"
      :intro="page.intro"
      :back="{ to: `/${slug}`, label: organization?.name || 'Home' }"
    />
    <!-- Under a banner, which carries the title, the intro and the way back,
         this strip draws only for what an editor or a member needs. -->
    <header
      v-if="!banner || headerExtras"
      class="landing-section px-6 lg:px-16 t-bg"
      :class="banner ? 'py-6 sm:py-8' : 'pt-16 sm:pt-24 pb-10 sm:pb-14'"
    >
      <div class="max-w-6xl mx-auto">
        <div class="flex flex-wrap items-center justify-between gap-3 text-left" :class="banner ? '' : 'mb-6'">
          <NuxtLink v-if="!banner" :to="`/${slug}`" class="landing-eyebrow inline-flex items-center gap-2 hover:t-text-accent transition-colors">
            <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
            {{ organization?.name }}
          </NuxtLink>
          <NuxtLink v-if="editHref" :to="editHref" class="landing-btn-outline text-xs" data-testid="page-edit">
            <Icon name="lucide:pencil" class="size-3.5 mr-1.5" aria-hidden="true" />
            Edit page
          </NuxtLink>
        </div>
        <p v-if="editHref && page.status === 'draft'" class="text-sm t-text-tertiary mb-4" data-testid="page-draft">
          Draft: only editors see this
        </p>
        <p v-if="audienceMark" class="landing-eyebrow mb-4" data-testid="page-audience">{{ audienceMark }}</p>
        <h1 v-if="!banner" class="landing-heading text-4xl sm:text-6xl t-text">{{ page.title }}</h1>
        <NuxtLink
          v-if="member"
          to="/dashboard"
          class="mt-4 inline-flex items-center gap-2 text-sm t-text-secondary hover:t-text-accent transition-colors"
          data-testid="page-dashboard-link"
        >
          <Icon name="lucide:layout-dashboard" class="size-4" aria-hidden="true" />
          Back to dashboard
        </NuxtLink>
        <div v-if="!banner" class="landing-rule mt-8" />
        <p v-if="page.intro && !banner" class="landing-lede text-lg mt-8 max-w-2xl whitespace-pre-line">{{ page.intro }}</p>
        <img
          v-if="page.cover && !banner"
          :src="imageUrl(page.cover.id, 1600)"
          :alt="''"
          class="mt-10 w-full aspect-[21/9] object-cover rounded-xl"
          fetchpriority="high"
        />
      </div>
    </header>

    <PageBlocksBody :blocks="blocks" :image-url="imageOf" />

    <OrgLandingResidents v-if="residentsDraw" :organization="organization" :slug="slug" :signed-in="!!user" />

    <OrgLandingFooter :organization="organization" :slug="slug" :user="user" :member="member" :pm="pm" :credit="!residentsDraw" />
  </div>
</template>
