<!--
  A community's public page in the landing's shell (docs/spec-pages.md, "Pages"
  › Viewer; Decided 6): the community's theme, mode and palette, the landing's
  own nav (with the site menu) and footer around the page's title, intro,
  cover and written blocks. Server-rendered; the route (app/pages/[slug]/p/[page].vue)
  sets its SEO. A signed-in member on a public page sees this shell too.
-->
<script setup lang="ts">
import { normalizeLandingConfig } from "#core/shared/utils/landing";
import type { ResolvedBlock } from "#core/app/composables/usePages";
import OrgLandingNav from "~/components/Org/Landing/LandingNav.vue";
import OrgLandingFooter from "~/components/Org/Landing/LandingFooter.vue";

const props = defineProps<{
  organization: any;
  slug: string;
  page: { title: string; intro: string | null; cover: { id: string } | null };
  blocks: readonly ResolvedBlock[];
  imageUrl: (id: string, width?: number) => string;
  /** The editor's address, when the caller edits pages. */
  editHref?: string | null;
}>();

const { user } = useDirectusAuth();

const cfg = computed(() => normalizeLandingConfig(props.organization?.settings?.landing));
const hasAmenities = computed(() => Array.isArray(props.organization?.amenities) && props.organization.amenities.length > 0);
const hasListings = computed(() => cfg.value.listings.length > 0);
const hasFaq = computed(() => cfg.value.faq.length > 0);
const pm = computed(() => (cfg.value.feature_pm === true ? props.organization?.property_manager || null : null));

// The community's landing style and mode, as /[slug] applies them: a property
// of the community, never the visitor's preference. SSR-safe (useHead).
const { forceThemeStyle } = useTheme();
const VALID_LANDING_STYLES = ["classic", "modern", "luxury"];
const mode = computed<"light" | "dark">(() => (props.organization?.settings?.landing?.mode === "dark" ? "dark" : "light"));
const paletteClass = computed(() => (props.organization?.settings?.landing?.palette === "gold" ? "landing-palette-gold" : ""));
useHead({ htmlAttrs: { class: paletteClass } });
watchEffect(() => {
  const style = props.organization?.settings?.theme;
  if (style && VALID_LANDING_STYLES.includes(style)) forceThemeStyle(style, mode.value);
});

const imageOf = (id: string) => props.imageUrl(id);
</script>

<template>
  <div id="top" class="t-bg t-text min-h-screen" data-testid="public-page">
    <OrgLandingNav
      :organization="organization"
      :slug="slug"
      :user="user"
      :has-amenities="hasAmenities"
      :has-listings="hasListings"
      :has-faq="hasFaq"
    />

    <header class="landing-section px-6 lg:px-16 pt-16 sm:pt-24 pb-10 sm:pb-14 t-bg">
      <div class="max-w-6xl mx-auto">
        <div class="flex flex-wrap items-center justify-between gap-3 mb-6">
          <NuxtLink :to="`/${slug}`" class="landing-eyebrow inline-flex items-center gap-2 hover:t-text-accent transition-colors">
            <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
            {{ organization?.name }}
          </NuxtLink>
          <NuxtLink v-if="editHref" :to="editHref" class="landing-btn-outline text-xs" data-testid="page-edit">
            <Icon name="lucide:pencil" class="size-3.5 mr-1.5" aria-hidden="true" />
            Edit page
          </NuxtLink>
        </div>
        <h1 class="landing-heading text-4xl sm:text-6xl t-text">{{ page.title }}</h1>
        <div class="landing-rule mt-8" />
        <p v-if="page.intro" class="landing-lede text-lg mt-8 max-w-2xl whitespace-pre-line">{{ page.intro }}</p>
        <img
          v-if="page.cover"
          :src="imageUrl(page.cover.id, 1600)"
          :alt="''"
          class="mt-10 w-full aspect-[21/9] object-cover rounded-xl"
          fetchpriority="high"
        />
      </div>
    </header>

    <PageBlocksBody :blocks="blocks" :image-url="imageOf" />

    <OrgLandingFooter :organization="organization" :pm="pm" />
  </div>
</template>
