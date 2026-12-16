<!--
  Marketing landing for the apex (hoaconnect.info). Ported from the standalone
  hoaconnect-marketing project (5d5d737), which is now archived.
  Rendered by app/pages/index.vue when the request Host is the marketing host;
  it is a component rather than a page because index.vue routes by Host.
-->
<template>
  <div class="sell-sheet t-bg min-h-screen">
    <div class="mk-progress t-bg-accent" aria-hidden="true" />
    <MarketingHeader />
    <MarketingHero />
    <!-- The page slides up over the sticky hero. -->
    <div class="mk-over t-bg">
    <MarketingPhoto
      :src="MARKETING_HERO_PHOTO.src"
      :width="MARKETING_HERO_PHOTO.width"
      :height="MARKETING_HERO_PHOTO.height"
      :alt="MARKETING_HERO_PHOTO.alt"
      :caption="MARKETING_HERO_PHOTO.caption"
      eager
    />

    <MarketingChapter
      :copy="MARKETING_CHAPTERS[0]"
      :photo="MARKETING_CHAPTER_PHOTOS.money"
    >
      <MarketingBillScreen />
    </MarketingChapter>
    <MarketingChapter
      :copy="MARKETING_CHAPTERS[1]"
      :photo="MARKETING_CHAPTER_PHOTOS.board"
      flip
    >
      <MarketingMinutesScreen />
    </MarketingChapter>
    <MarketingChapter
      :copy="MARKETING_CHAPTERS[2]"
      :photo="MARKETING_CHAPTER_PHOTOS.building"
    >
      <MarketingPhoneLineScreen />
    </MarketingChapter>

    <!-- Three photographs still to be taken; a src in marketing-copy.ts fills a slot. -->
    <div
      class="t-bg px-4 sm:px-6 pb-24 pt-2"
      aria-label="Photographs of the building"
    >
      <div class="mk-strip max-w-6xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <MarketingPhoto
          v-for="shot in MARKETING_PHOTO_STRIP"
          :key="shot.description"
          :src="shot.src"
          :width="shot.width"
          :height="shot.height"
          :alt="shot.alt"
          :caption="shot.caption"
          :description="shot.description"
          frame-height="clamp(240px, 40vh, 420px)"
        />
      </div>
    </div>

    <MarketingAssistantSection />
    <MarketingOwnersSection />
    <MarketingPricing />
    <MarketingClose />
    <MarketingFooter />
    </div>
  </div>
</template>

<script setup>
import {
  MARKETING_HERO_PHOTO,
  MARKETING_CHAPTERS,
  MARKETING_CHAPTER_PHOTOS,
  MARKETING_PHOTO_STRIP,
  MARKETING_SEO,
} from "~/config/marketing-copy";

// This component owns the marketing theme + shell rather than a layout, because
// index.vue routes by Host and a runtime layout swap would remount it.
// The page renders in a real look (Modern or Classic), chosen by the LookSwitch.
useMarketingLook();
// Scroll-linked motion; every ScrollTrigger lives in this composable.
useMarketingMotion();

// SEO: the strings live in marketing-copy.ts.
// titleTemplate "%s": the page title is the whole title, and index.vue's useLandingSeo
// leaves the platform template unresolved on this host.
useHead({ title: MARKETING_SEO.title, titleTemplate: "%s" });
useSeoMeta({
  description: MARKETING_SEO.description,
  ogTitle: MARKETING_SEO.title,
  ogDescription: MARKETING_SEO.description,
  ogImage: MARKETING_SEO.image,
  ogImageWidth: MARKETING_HERO_PHOTO.width,
  ogImageHeight: MARKETING_HERO_PHOTO.height,
  twitterCard: "summary_large_image",
  twitterTitle: MARKETING_SEO.title,
  twitterDescription: MARKETING_SEO.description,
  twitterImage: MARKETING_SEO.image,
});
</script>

<style scoped>
.sell-sheet {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* The hero is sticky (Hero.vue); everything after it slides up over it. */
.mk-over {
  position: relative;
  z-index: 1;
}

/* Two-pixel page progress line, scaled by useMarketingMotion. */
.mk-progress {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 60;
  width: 100%;
  height: 2px;
  transform: scaleX(0);
  transform-origin: 0 50%;
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .mk-progress {
    display: none;
  }
}

/* Smooth scroll behavior */
:deep(html) {
  scroll-behavior: smooth;
}
</style>

<style>
/* marketing-shell-styles — the page ground the marketing layout provides
 * for the standalone marketing pages. Unscoped so it reaches <body>, which the
 * app otherwise paints with its own theme background. */
html.marketing-page,
html.marketing-page body {
  background: var(--theme-bg-primary);
  color: var(--theme-text-primary);
  font-family: var(--theme-body-font);
}
</style>
