<!-- The page's opening: type on the plain ground, the same in both looks. Sticky on desktop: the page slides up over it, and useMarketingMotion steps it back. -->
<template>
  <header class="mk-hero px-6 pt-28 pb-24 text-center t-bg">
    <div class="max-w-4xl mx-auto">
      <p
        class="text-xs uppercase tracking-[0.22em] t-text-tertiary"
        data-mk-hero-fade
      >
        {{ MARKETING_HERO.eyebrow }}
      </p>
      <h1
        data-mk-hero-title
        class="t-heading font-light tracking-tight leading-[1.05] mt-5 mb-6 text-[clamp(2.75rem,9vw,6.5rem)]"
      >
        {{ MARKETING_HERO.headline }}
      </h1>
      <p
        data-mk-hero-fade
        class="t-body t-text-secondary mx-auto mb-8 max-w-xl text-lg lg:text-xl leading-relaxed"
      >
        {{ MARKETING_HERO.line }}
      </p>
      <div class="flex flex-wrap justify-center gap-3" data-mk-hero-fade>
        <AppButton @click="scrollToId(MARKETING_HERO.primary.target)">
          {{ MARKETING_HERO.primary.label }}
        </AppButton>
        <AppButton
          variant="outline"
          @click="scrollToId(MARKETING_HERO.secondary.target)"
        >
          {{ MARKETING_HERO.secondary.label }}
        </AppButton>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { MARKETING_HERO } from "~/config/marketing-copy";

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}
</script>

<style scoped>
@media (min-width: 821px) {
  .mk-hero {
    position: sticky;
    top: 58px; /* the header's height */
    z-index: 0;
  }
}
</style>
